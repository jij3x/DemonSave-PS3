import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4174';
export default defineConfig({
  testDir: '../../tests/e2e/web',
  outputDir: '../../artifacts/playwright/web',
  use: { baseURL },
  webServer: {
    cwd: resolve(import.meta.dirname, '../..'),
    command: 'npm run preview:web -- --port 4174',
    url: baseURL,
  },
});
