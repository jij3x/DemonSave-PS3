import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.{ts,tsx,mjs}'],
    coverage: {
      provider: 'v8',
      reportsDirectory: 'artifacts/coverage',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/desktop/main.tsx', 'src/web/**', 'src/backend/{interface,generated}.ts'],
      thresholds: { lines: 90, functions: 90, statements: 90, branches: 85 },
    },
  },
});
