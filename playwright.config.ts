import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end smoke test. It does NOT start the app: start PostgreSQL, Neo4j (or the
 * test-only fake, `npm run fake:neo4j`) and the app first. See docs/03-build-run-test.md.
 * Credentials come from the environment (SEED_DOCTOR_PASSWORD), never from this file.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.TEST_BASE_URL || 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
