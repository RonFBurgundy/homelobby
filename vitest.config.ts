import { defineConfig } from 'vitest/config';
// Reporters run in this process; see the module for why.
import './frontend/src/test/polyfills';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['shared/src/**/*.test.ts', 'server/src/**/*.test.ts', 'frontend/src/**/*.test.{ts,tsx}'],
    setupFiles: ['frontend/src/test/setupDom.ts'],
    passWithNoTests: false,
  },
});
