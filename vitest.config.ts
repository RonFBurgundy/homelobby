import { defineConfig } from 'vitest/config';
// Reporters run in this process; see the module for why.
import './frontend/src/test/polyfills';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['shared/src/**/*.test.ts', 'server/src/**/*.test.ts', 'frontend/src/**/*.test.{ts,tsx}'],
    setupFiles: ['frontend/src/test/setupDom.ts'],
    passWithNoTests: false,
    coverage: {
      provider: 'v8',
      include: ['frontend/src/**/*.{ts,tsx}'],
      exclude: ['**/__tests__/**', '**/*.test.*', 'frontend/src/test/**'],
      reporter: ['text-summary', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
    },
  },
});
