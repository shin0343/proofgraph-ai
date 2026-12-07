import { defineConfig } from '@playwright/test';

const executablePath = process.env.PROOFGRAPH_CHROME;
const baseURL = 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './tests/ui',
  workers: 1,
  use: {
    baseURL,
    viewport: { width: 1440, height: 900 },
    launchOptions: executablePath ? { executablePath } : {},
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run dev',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
