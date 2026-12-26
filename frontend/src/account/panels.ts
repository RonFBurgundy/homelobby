import type { ReactNode } from 'react';
import type { FeatureRequirement } from '../features/availability';
import { isFeatureMet } from '../features/availability';

export type AccountPanelPlacement = 'profile' | 'notifications' | 'discover';

/** What a panel tells the account page: shown as the green or red banner above the sections. */
export interface PanelNotice {
  readonly kind: 'success' | 'error';
  readonly message: string;
}

export interface AccountPanelProps {
  /** This integration's payload from `summary.integrations[integration]`; the panel parses it itself. */
  readonly data: unknown;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  /** Re-fetches the account summary. */
  readonly reload: () => void | Promise<void>;
  readonly notify: (notice: PanelNotice) => void;
  /**
   * Replaces this integration's payload in the page's state. Call it with the server's confirmed
   * value after a successful save (never after a failed one), so a remount or a second panel of
   * the same integration sees the saved data instead of the one loaded earlier.
   */
  readonly updateData: (next: unknown) => void;
}

/**
 * One integration's block on the account page. The page renders it when the integration sent data
 * and its feature requirement is met; the panel owns its own state, fetches and saves.
 */
export interface AccountPanelDef extends FeatureRequirement {
  /** Unique across all panels. */
  readonly id: string;
  /** Slug of the integration whose payload feeds the panel. */
  readonly integration: string;
  readonly placement: AccountPanelPlacement;
  /** Ascending sort key within a placement. */
  readonly order: number;
  /**
   * When true, the panel fetches its own data and renders even when `summary.integrations[integration]`
   * is absent (it receives `data: undefined` and hides itself when unavailable).
   */
  readonly standalone?: boolean;
  readonly render: (props: AccountPanelProps) => ReactNode;
}

export interface AccountPanelRegistry {
  /** Throws on a duplicate id. Returns an unregister function. */
  register(def: AccountPanelDef): () => void;
  /** Panels for a placement whose feature requirement is met, sorted by `order`. */
  list(placement: AccountPanelPlacement, available: ReadonlySet<string>): readonly AccountPanelDef[];
}

export function createAccountPanelRegistry(): AccountPanelRegistry {
  const defs: AccountPanelDef[] = [];
  return {
    register(def): () => void {
      if (defs.some((d) => d.id === def.id)) {
        throw new Error(`Account panel already registered: ${def.id}`);
      }
      defs.push(def);
      return () => {
        const at = defs.indexOf(def);
        if (at !== -1) defs.splice(at, 1);
      };
    },
    list: (placement, available) =>
      defs
        .filter((d) => d.placement === placement && isFeatureMet(d, available))
        .sort((a, b) => a.order - b.order),
  };
}

/** A panel with the payload its integration sent; panels whose integration sent nothing are dropped. */
export interface PanelEntry {
  readonly def: AccountPanelDef;
  readonly data: unknown;
}

export function panelsWithData(
  registry: AccountPanelRegistry,
  placement: AccountPanelPlacement,
  available: ReadonlySet<string>,
  integrations: Readonly<Record<string, unknown>>,
): readonly PanelEntry[] {
  return registry.list(placement, available).flatMap((def) => {
    const data = integrations[def.integration];
    return data === undefined && !def.standalone ? [] : [{ def, data }];
  });
}

/** The part of a Zod schema a panel needs; shared schemas satisfy it, so the frontend needs no Zod import. */
export interface PanelSchema<T> {
  safeParse(data: unknown):
    | { readonly success: true; readonly data: T }
    | {
        readonly success: false;
        readonly error: {
          readonly issues: ReadonlyArray<{ readonly path: ReadonlyArray<PropertyKey>; readonly code: string }>;
        };
      };
}

const warnedPanels = new Set<string>();

/**
 * Parses a panel's payload with the panel's own schema. A mismatch yields null (the panel renders
 * nothing) and is logged once per panel, not on every render.
 */
export function parsePanelData<T>(panelId: string, schema: PanelSchema<T>, data: unknown): T | null {
  const parsed = schema.safeParse(data);
  if (parsed.success) return parsed.data;
  if (!warnedPanels.has(panelId)) {
    warnedPanels.add(panelId);
    console.warn(
      `Account panel "${panelId}" ignored a payload it could not read`,
      parsed.error.issues.map((i) => `${i.path.map(String).join('.') || '(root)'}: ${i.code}`),
    );
  }
  return null;
}
