import { defineConfig, devices } from '@playwright/test';

const WEB_PORT = Number(process.env.E2E_WEB_PORT || 4180);
const baseURL = process.env.E2E_BASE_URL || `http://127.0.0.1:${WEB_PORT}`;

/*
 * Browser journeys against a real API and MongoDB (see e2e/README section in
 * README.md). One worker: the journeys share one seeded database and change it.
 */
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  outputDir: 'test-results/e2e',
  reporter: process.env.CI
    ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    timezoneId: 'Asia/Kolkata',
    locale: 'en-IN',
    launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {},
  },
  projects: [
    // Every seeded account must replace its issued password; this journey does it for all of them.
    { name: 'first-sign-in', testMatch: /first-sign-in\.setup\.ts/, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'journeys',
      testMatch: /.*\.spec\.ts/,
      dependencies: ['first-sign-in'],
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
});
