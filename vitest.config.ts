import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Full-corpus validation and CLI checks now load hundreds of canonical files.
    testTimeout: 15_000,
    maxWorkers: 2,
    // Synchronous tests otherwise run back to back without an event-loop turn; see the file.
    setupFiles: ['tests/support/yield-between-tests.ts'],
  },
});
