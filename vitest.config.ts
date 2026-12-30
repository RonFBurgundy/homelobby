import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['shared/src/**/*.test.ts', 'server/src/**/*.test.ts', 'frontend/src/**/*.test.{ts,tsx}'],
    setupFiles: ['frontend/src/test/setupDom.ts'],
    passWithNoTests: false,
  },
});
