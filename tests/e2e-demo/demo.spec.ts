import { test, expect } from '@playwright/test';

const PASSWORD = process.env.DEMO_DOCTOR_PASSWORD;

test.describe('public demo', () => {
  test.skip(!PASSWORD || !process.env.TEST_BASE_URL, 'run through npm run test:demo');

  test('the login page shows the banner and a Try the demo box, and the fill button signs in', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByTestId('demo-banner')).toHaveText('Public demo with synthetic data. Not medical advice.');
    const box = page.getByTestId('demo-box');
    await expect(box).toBeVisible();
    await expect(box.getByText('Try the demo')).toBeVisible();
    await expect(box).toContainText('demo_doctor');
    await expect(box).toContainText(PASSWORD!);

    // The admin account is never offered.
    await expect(page.getByRole('button', { name: /admin/i })).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/SEED_ADMIN|admin account/i);

    await page.getByTestId('demo-fill').click();
    await expect(page.getByLabel('Username')).toHaveValue('demo_doctor');
    await expect(page.getByLabel('Password')).toHaveValue(PASSWORD!);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/dashboard');
    await expect(page.getByTestId('demo-banner')).toBeVisible();
  });

  test('when the patient cap is reached the Add patient form shows the friendly demo message', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('demo-fill').click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/dashboard');

    await page.getByRole('button', { name: /Add Synthetic Patient/ }).click();
    await page.getByPlaceholder('e.g. Eleanor Vance').fill('Cap Test Patient');
    await page.locator('input[type="date"]').fill('1980-01-01');
    await page.getByRole('button', { name: 'Create Patient' }).click();
    await expect(page.getByText(/Demo limit reached/)).toBeVisible();
    await expect(page.getByText(/at most \d+ patients/)).toBeVisible();
  });
});
