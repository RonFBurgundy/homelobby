export * from './types.js';
export { createQuotaRegistry, isQuotaSlug } from './registry.js';
export { resolveQuotaLimits, limitEnvName, daysEnvName, DEFAULT_QUOTA_DAYS } from './config.js';
export { createQuotaService, type CreateQuotaServiceOptions } from './service.js';
export { ledgerCounter, recordLocalRequest, type LocalLedgerEntry } from './ledger.js';
export { bookQuotaDefinitions, BOOKS_INTEGRATION } from './books.js';

export {
  createNativeQuotaContext,
  createNativeQuotaRegistry,
  createSeerrQuotaSource,
  createTrackseerrQuotaSource,
  loadNativeQuotaGroups,
  SEERR_QUOTA_KEY,
  TRACKSEERR_ACCOUNT_KEY,
  type NativeQuotaBucket,
  type NativeQuotaContext,
  type NativeQuotaRegistry,
  type NativeQuotaSource,
} from './native.js';

export {
  createQuotaSettings,
  QUOTA_OVERRIDES_KEY,
  UnknownQuotaError,
  type CreateQuotaSettingsOptions,
  type QuotaSettingsService,
} from './settings.js';
