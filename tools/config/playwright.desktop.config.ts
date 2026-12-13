import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:1420';
export default defineConfig({
  testDir: '../../tests/e2e/desktop',
  globalSetup: '../../tests/e2e/desktop/build-driver.ts',
  outputDir: '../../artifacts/playwright/desktop',
  use: { baseURL },
  webServer: {
    cwd: resolve(import.meta.dirname, '../..'),
    command: 'npm run dev -- --host 127.0.0.1',
    url: baseURL,
  },
});
