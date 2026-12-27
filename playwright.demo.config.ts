import { defineConfig, devices } from '@playwright/test';

/**
 * Browser test for the PUBLIC DEMO (DEMO_MODE=true). It is started by `npm run test:demo`, which
 * launches its own demo server and passes TEST_BASE_URL and DEMO_DOCTOR_PASSWORD to this run.
 * It is a separate config so the normal `npm run test:e2e` is not affected.
 */
export default defineConfig({
  testDir: './tests/e2e-demo',
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: process.env.TEST_BASE_URL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
