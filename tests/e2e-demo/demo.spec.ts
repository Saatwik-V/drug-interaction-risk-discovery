import { test, expect } from '@playwright/test';

const PASSWORD = process.env.DEMO_DOCTOR_PASSWORD;

test.describe('public demo', () => {
  test.skip(!PASSWORD || !process.env.TEST_BASE_URL, 'run through npm run test:demo');

  test('the login page shows the banner and a Try the demo box, and the fill button signs in', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByTestId('demo-banner')).toHaveText('Public demo with synthetic data. Not medical advice.');
    const box = page.getByTestId('demo-box');
    await expect(box).toBeVisible();
    // v2 login: the demo box is a chooser of one-click accounts under this heading (it was a single "Try the demo" box)
    await expect(page.getByRole('heading', { name: 'Choose who to sign in as' })).toBeVisible();
    await expect(box).toContainText('demo_doctor');
    await expect(box).toContainText(PASSWORD!);

    // The admin account is offered only when the server publishes a read-only demo admin in /api/demo/accounts (v2).
    // A server that does not publish one (the v1 demo) must never show it.
    const v2 = await page.request.get('/api/demo/accounts');
    const offersAdmin = v2.ok() && JSON.stringify(await v2.json()).includes('"ADMIN"');
    await expect(page.getByTestId('enter-demo_admin')).toHaveCount(offersAdmin ? 1 : 0);
    await expect(page.locator('body')).not.toContainText(/SEED_ADMIN/i);

    await page.getByTestId('demo-fill').click();
    await expect(page.getByLabel('Username')).toHaveValue('demo_doctor');
    await expect(page.getByLabel('Password')).toHaveValue(PASSWORD!);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/dashboard');
    await expect(page.getByTestId('demo-banner')).toBeVisible();
  });

  test('patients nobody has screened are screened on the first dashboard visit, so no card is left empty', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('demo-fill').click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/dashboard');
    // the progress line appears while the first screenings run (it may already be gone on a fast machine), then goes away
    await expect(page.getByTestId('auto-screen')).toHaveCount(0, { timeout: 120_000 });
    await expect(page.getByTestId('patient-row').first()).toBeVisible();
    await expect(page.getByText('Not screened yet')).toHaveCount(0);
    await expect(page.getByText('Screening now')).toHaveCount(0);
  });

  test('when the patient cap is reached the Add patient form shows the friendly demo message', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('demo-fill').click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/dashboard');

    await page.getByRole('button', { name: /Add synthetic patient/i }).click();
    await page.getByPlaceholder('e.g. Eleanor Vance').fill('Cap Test Patient');
    await page.locator('input[type="date"]').fill('1980-01-01');
    await page.getByRole('button', { name: 'Add patient' }).click();
    await expect(page.getByText(/Demo limit reached/)).toBeVisible();
    await expect(page.getByText(/at most \d+ patients/)).toBeVisible();
  });
});
