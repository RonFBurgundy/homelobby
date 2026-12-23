import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  BOOK_ROUTING_AUTO,
  BookRoutingChoiceSchema,
  type AdminBookRoutingResponse,
  type BookRequestKind,
  type BookRoutingBackendOption,
  type BookRoutingKindRow,
  type UpdateBookRoutingRequest,
} from '@homelobby/shared';
import { deleteSetting, readSetting, writeSetting } from '../../db/appSettings.js';
import type { BookFulfilmentRegistry, BookFulfilmentRoutingConfig } from './types.js';

export const BOOK_FULFILMENT_ROUTING_KEY = 'book_fulfilment_routing';

const KIND_SPECS: readonly { readonly kind: BookRequestKind; readonly label: string }[] = [
  { kind: 'ebook', label: 'Ebooks' },
  { kind: 'audiobook', label: 'Audiobooks' },
];

const StoredBookRoutingSchema = z.object({
  ebook: BookRoutingChoiceSchema.optional(),
  audiobook: BookRoutingChoiceSchema.optional(),
  fallback: z.boolean().optional(),
});

const DEFAULT_STATE: BookFulfilmentRoutingConfig = {
  ebook: BOOK_ROUTING_AUTO,
  audiobook: BOOK_ROUTING_AUTO,
  fallback: true,
};

export interface BookRoutingSettingsLogger {
  warn(obj: object, msg: string): void;
}

/** Thrown when an admin selects a backend that is unconfigured or does not support that kind. */
export class InvalidBookRoutingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidBookRoutingError';
  }
}

export interface BookRoutingSettingsService {
  current(): BookFulfilmentRoutingConfig;
  adminView(registry: BookFulfilmentRegistry): AdminBookRoutingResponse;
  update(patch: UpdateBookRoutingRequest, registry: BookFulfilmentRegistry): void;
}

export interface CreateBookRoutingSettingsOptions {
  readonly db: Database.Database;
  readonly logger?: BookRoutingSettingsLogger;
}

export function createBookRoutingSettings(
  opts: CreateBookRoutingSettingsOptions,
): BookRoutingSettingsService {
  const { db, logger } = opts;

  const stored = readSetting(db, BOOK_FULFILMENT_ROUTING_KEY, StoredBookRoutingSchema, (err) => {
    logger?.warn(
      { key: BOOK_FULFILMENT_ROUTING_KEY, err: err.message },
      'Ignoring unreadable book fulfilment routing settings',
    );
  });
  let state: BookFulfilmentRoutingConfig = {
    ebook: stored?.ebook ?? DEFAULT_STATE.ebook,
    audiobook: stored?.audiobook ?? DEFAULT_STATE.audiobook,
    fallback: stored?.fallback ?? DEFAULT_STATE.fallback,
  };

  function validateChoice(
    kind: BookRequestKind,
    choice: string,
    registry: BookFulfilmentRegistry,
  ): void {
    if (choice === BOOK_ROUTING_AUTO) return;
    const configured = registry.listFor(kind);
    if (configured.some((backend) => backend.id === choice)) return;
    const registered = registry.get(choice);
    if (registered && registered.isConfigured() && !registered.kinds.includes(kind)) {
      throw new InvalidBookRoutingError(`${registered.label} does not support ${kind} requests`);
    }
    throw new InvalidBookRoutingError(`Backend "${choice}" is not configured for ${kind} requests`);
  }

  return {
    current: () => ({ ...state }),

    adminView(registry): AdminBookRoutingResponse {
      const kinds: BookRoutingKindRow[] = KIND_SPECS.map(({ kind, label }) => {
        const configured = registry.listFor(kind);
        const autoBackend = configured[0] ?? null;
        const stored = state[kind];
        const effective =
          stored !== BOOK_ROUTING_AUTO && configured.some((b) => b.id === stored)
            ? stored
            : BOOK_ROUTING_AUTO;
        return {
          kind,
          label,
          selected: effective,
          autoBackendId: autoBackend?.id ?? null,
          autoBackendLabel: autoBackend?.label ?? null,
          backends: configured.map((b) => ({ id: b.id, label: b.label })),
        };
      });

      const configuredBackends: BookRoutingBackendOption[] = [...registry.list()]
        .filter((b) => b.isConfigured())
        .sort((a, b) => a.priority - b.priority)
        .map((b) => ({ id: b.id, label: b.label }));

      const ebookRow = kinds.find((row) => row.kind === 'ebook');
      const audiobookRow = kinds.find((row) => row.kind === 'audiobook');

      return {
        ebook: ebookRow?.selected ?? BOOK_ROUTING_AUTO,
        audiobook: audiobookRow?.selected ?? BOOK_ROUTING_AUTO,
        fallback: state.fallback,
        kinds,
        configuredBackends,
        hasChoice: kinds.some((row) => row.backends.length >= 2),
      };
    },

    update(patch, registry): void {
      if (patch.ebook !== undefined) validateChoice('ebook', patch.ebook, registry);
      if (patch.audiobook !== undefined) validateChoice('audiobook', patch.audiobook, registry);

      const next: BookFulfilmentRoutingConfig = {
        ebook: patch.ebook ?? state.ebook,
        audiobook: patch.audiobook ?? state.audiobook,
        fallback: patch.fallback ?? state.fallback,
      };

      const isDefault =
        next.ebook === BOOK_ROUTING_AUTO &&
        next.audiobook === BOOK_ROUTING_AUTO &&
        next.fallback === true;

      // Database first, memory second: a failed write leaves live state untouched.
      if (isDefault) {
        deleteSetting(db, BOOK_FULFILMENT_ROUTING_KEY);
      } else {
        writeSetting(db, BOOK_FULFILMENT_ROUTING_KEY, next);
      }
      state = next;
    },
  };
}
