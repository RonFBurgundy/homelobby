import { ledgerCounter } from './ledger.js';
import type { LocalQuotaDefinition } from './types.js';

export const BOOKS_INTEGRATION = 'books';

/**
 * Counted from the request ledger (written on create), not from `book_requests`,
 * so deleting a request does not give the quota back.
 */
export const bookQuotaDefinitions: readonly LocalQuotaDefinition[] = [
  {
    integration: BOOKS_INTEGRATION,
    integrationLabel: 'Books',
    integrationIcon: 'book',
    kind: 'ebook',
    kindLabel: 'Ebooks',
    countUsed: ledgerCounter(BOOKS_INTEGRATION, 'ebook'),
  },
  {
    integration: BOOKS_INTEGRATION,
    integrationLabel: 'Books',
    integrationIcon: 'book',
    kind: 'audiobook',
    kindLabel: 'Audiobooks',
    countUsed: ledgerCounter(BOOKS_INTEGRATION, 'audiobook'),
  },
];
