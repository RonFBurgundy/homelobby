import type { ConnectionEnvVar, ConnectionItem, ConnectionTestResponse } from '@homelobby/shared';
import { ApiError } from '../services/api';
import { testConnection } from '../services/connectionsApi';
import type { StatusTone } from '../components/ui';
import { quoteCompose, quoteDotEnv } from './envSnippet';

export type SnippetFormat = 'env' | 'compose';

export type TestState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'running' }
  | { readonly phase: 'done'; readonly response: ConnectionTestResponse }
  | { readonly phase: 'error'; readonly message: string };

export const SECRET_MASK = '••••••••';

export const RESULT_TONE: Record<ConnectionTestResponse['result'], StatusTone> = {
  ok: 'success',
  reachable: 'neutral',
  auth_failed: 'attention',
  unexpected_response: 'attention',
  blocked: 'attention',
  incomplete: 'attention',
  unreachable: 'error',
};

export const RESULT_LABEL: Record<ConnectionTestResponse['result'], string> = {
  ok: 'Works',
  reachable: 'Answers',
  auth_failed: 'Key rejected',
  unexpected_response: 'Unexpected reply',
  blocked: 'Blocked',
  incomplete: 'Incomplete',
  unreachable: 'Not responding',
};

export type SetupValues = Readonly<Record<string, string>>;

/** Required variables first, then optional, keeping the server's order within each group. */
export function orderedEnv(item: ConnectionItem): readonly ConnectionEnvVar[] {
  return [...item.env.filter((v) => v.required), ...item.env.filter((v) => !v.required)];
}

/** Variables the admin actually typed a value for, in display order. */
export function filledEntries(
  item: ConnectionItem,
  values: SetupValues,
): readonly { readonly name: string; readonly value: string; readonly kind: ConnectionEnvVar['kind'] }[] {
  return orderedEnv(item)
    .map((v) => ({ name: v.name, kind: v.kind, value: (values[v.name] ?? '').trim() }))
    .filter((e) => e.value !== '');
}

export function requiredFilled(item: ConnectionItem, values: SetupValues): boolean {
  return item.env.filter((v) => v.required).every((v) => (values[v.name] ?? '').trim() !== '');
}

export function canRunTest(item: ConnectionItem, values: SetupValues, csrfToken: string | null): boolean {
  return item.testable && csrfToken !== null && requiredFilled(item, values);
}

/** Snippet text. With `reveal` false, secret values are replaced by a mask (the preview); the copy uses `true`. */
export function buildSnippet(
  item: ConnectionItem,
  values: SetupValues,
  format: SnippetFormat,
  reveal: boolean,
): string {
  const entries = filledEntries(item, values);
  const shown = (e: (typeof entries)[number], quote: (v: string) => string): string =>
    e.kind === 'secret' && !reveal ? SECRET_MASK : quote(e.value);
  if (format === 'env') {
    return entries.map((e) => `${e.name}=${shown(e, quoteDotEnv)}`).join('\n');
  }
  return ['environment:', ...entries.map((e) => `  ${e.name}: ${shown(e, quoteCompose)}`)].join('\n');
}

export async function runConnectionTest(
  item: ConnectionItem,
  values: SetupValues,
  csrfToken: string,
  testImpl: typeof testConnection = testConnection,
): Promise<TestState> {
  const typed: Record<string, string> = {};
  for (const e of filledEntries(item, values)) typed[e.name] = e.value;
  try {
    return { phase: 'done', response: await testImpl(item.slug, typed, csrfToken) };
  } catch (err: unknown) {
    console.error('Connection test failed', err instanceof ApiError ? err.status : 'unknown');
    return { phase: 'error', message: err instanceof Error ? err.message : 'The test could not be run.' };
  }
}
