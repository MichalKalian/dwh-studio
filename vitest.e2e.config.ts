import { defineConfig } from 'vitest/config';

// End-to-end tests drive the built dwh-studio.html in a real browser (see e2e/helpers.ts).
export default defineConfig({
  test: {
    include: ['e2e/**/*.e2e.ts'],
    testTimeout: 180_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
