import { createHash, randomBytes } from 'node:crypto';
import type { IdentitySignInPolicy, ProviderIdentityInput } from '../../db/index.js';

export const MFA_TICKET_TTL_MS = 5 * 60 * 1000;
export const MFA_TICKET_MAX_FAILURES = 5;
export const MFA_TICKET_MAX_ENTRIES = 1024;
export const MFA_TICKET_MAX_ENTRIES_PER_CLIENT = 20;
export const MFA_TICKET_COOKIE_MAX_AGE_SECONDS = 300;

/** A new identity link deferred until the second factor succeeds. */
export interface PendingIdentityLink {
  readonly identity: ProviderIdentityInput;
  readonly policy: IdentitySignInPolicy;
}

export interface MfaTicketIssueOptions {
  readonly clientKey?: string;
  readonly pendingLink?: PendingIdentityLink;
}

interface Ticket {
  readonly userId: number;
  readonly provider: string;
  readonly expiresAtMs: number;
  readonly clientKey: string | undefined;
  readonly pendingLink: PendingIdentityLink | undefined;
  failures: number;
}

export type TicketLookup =
  | {
      readonly status: 'ok';
      readonly userId: number;
      readonly provider: string;
      readonly pendingLink?: PendingIdentityLink;
    }
  | { readonly status: 'invalid' };

export interface MfaTicketStore {
  /** Issue a ticket bound to a user and provider; returns the raw value for the HttpOnly cookie. */
  issue(userId: number, provider: string, options?: MfaTicketIssueOptions): string;
  /** Look up without consuming. Expired or locked tickets are dropped and reported invalid. */
  peek(raw: string | undefined): TicketLookup;
  /** Count a wrong code; the ticket is destroyed once the limit is reached. Returns true when it was destroyed. */
  recordFailure(raw: string): boolean;
  /** Single use: returns false when the ticket was already consumed or is gone. */
  consume(raw: string): boolean;
}

const hashTicket = (raw: string): string => createHash('sha256').update(raw, 'utf8').digest('hex');

/**
 * Pending-second-factor tickets. The cookie value is 256 random bits and only its SHA-256 is
 * kept in memory, so the ticket cannot be forged and a memory dump does not yield usable cookies.
 */
export function createMfaTicketStore(
  options: {
    readonly ttlMs?: number;
    readonly maxFailures?: number;
    readonly maxEntries?: number;
    readonly maxEntriesPerClient?: number;
    readonly now?: () => number;
  } = {},
): MfaTicketStore {
  const ttlMs = options.ttlMs ?? MFA_TICKET_TTL_MS;
  const maxFailures = options.maxFailures ?? MFA_TICKET_MAX_FAILURES;
  const maxEntries = options.maxEntries ?? MFA_TICKET_MAX_ENTRIES;
  const maxEntriesPerClient = options.maxEntriesPerClient ?? MFA_TICKET_MAX_ENTRIES_PER_CLIENT;
  const now = options.now ?? ((): number => Date.now());
  const tickets = new Map<string, Ticket>();

  const prune = (nowMs: number, clientKey: string | undefined): void => {
    for (const [key, ticket] of tickets) {
      if (ticket.expiresAtMs <= nowMs) tickets.delete(key);
    }
    if (clientKey !== undefined) {
      const clientKeys: string[] = [];
      for (const [key, ticket] of tickets) {
        if (ticket.clientKey === clientKey) {
          clientKeys.push(key);
        }
      }
      let idx = 0;
      while (clientKeys.length - idx >= maxEntriesPerClient) {
        const oldest = clientKeys[idx];
        idx += 1;
        if (oldest !== undefined) tickets.delete(oldest);
      }
    }
    while (tickets.size >= maxEntries) {
      const oldest = tickets.keys().next();
      if (oldest.done) break;
      tickets.delete(oldest.value);
    }
  };

  return {
    issue(userId, provider, issueOptions) {
      const nowMs = now();
      const clientKey = issueOptions?.clientKey;
      prune(nowMs, clientKey);
      const raw = randomBytes(32).toString('base64url');
      tickets.set(hashTicket(raw), {
        userId,
        provider,
        expiresAtMs: nowMs + ttlMs,
        clientKey,
        pendingLink: issueOptions?.pendingLink,
        failures: 0,
      });
      return raw;
    },
    peek(raw) {
      if (!raw) return { status: 'invalid' };
      const key = hashTicket(raw);
      const ticket = tickets.get(key);
      if (!ticket) return { status: 'invalid' };
      if (ticket.expiresAtMs <= now()) {
        tickets.delete(key);
        return { status: 'invalid' };
      }
      return {
        status: 'ok',
        userId: ticket.userId,
        provider: ticket.provider,
        ...(ticket.pendingLink ? { pendingLink: ticket.pendingLink } : {}),
      };
    },
    recordFailure(raw) {
      const key = hashTicket(raw);
      const ticket = tickets.get(key);
      if (!ticket) return true;
      ticket.failures += 1;
      if (ticket.failures >= maxFailures) {
        tickets.delete(key);
        return true;
      }
      return false;
    },
    consume: (raw) => tickets.delete(hashTicket(raw)),
  };
}
