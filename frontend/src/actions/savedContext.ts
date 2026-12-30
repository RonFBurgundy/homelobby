import { createContext } from 'react';
import type { SavedItemsApi } from './types';

/**
 * The `TitleActionsProvider` saved list, or null when no provider is mounted. Kept apart from the
 * provider so data hooks can read it without importing the adapter registry.
 */
export const SavedItemsContext = createContext<SavedItemsApi | null>(null);
