import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/*.mts'],
    exclude: ['**/node_modules/**', '**/fixture/**'],
    // Test files mutate process.argv and share Vite's SSR temp modules; running
    // them serially avoids races observed in parallel fork workers.
    fileParallelism: false,
    // Avoid concurrent Vitest processes sharing node_modules/.vite writes.
    cache: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src'],
      exclude: ['src/index.mts'],
      thresholds: {
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
    },
  },
});
