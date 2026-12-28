import { test, expect } from '@playwright/test';

const PASSWORD = process.env.SEED_DOCTOR_PASSWORD;

test.describe('RxGraph smoke test', () => {
  test.skip(!PASSWORD, 'SEED_DOCTOR_PASSWORD is not set (load .env.local first)');

  test('landing page shows the hero graph and is reachable without signing in', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('cannot see');
    await page.waitForTimeout(2000); // let the animation loop run
    expect(errors, 'the hero animation must not throw').toEqual([]);
    // v2: the hero is an interactive group (the canvas inside is focusable), no longer a static image
    await expect(page.getByRole('group', { name: /Animated interaction graph/ })).toBeVisible();
  });

  test('protected pages redirect an anonymous visitor to the login page', async ({ page }) => {
    await page.goto('/patients/1');
    await expect(page).toHaveURL(/\/login/);
  });

  test('wrong password is rejected with a visible error', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Username').fill('dr_sharma');
    await page.getByLabel('Password').fill('not-the-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('login -> patient -> risk analysis shows the hidden 2-hop pathway', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Username').fill('dr_sharma');
    await page.getByLabel('Password').fill(PASSWORD!);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/dashboard');

    await page.getByText('Robert Vance').first().click();
    await page.waitForURL(/\/patients\/\d+/);
    await expect(page.getByRole('heading', { name: 'Robert Vance' })).toBeVisible();

    await page.getByRole('button', { name: 'Run risk discovery' }).click();
    await expect(page.getByText('Candidate pathways (Neo4j)')).toBeVisible();

    // The 2-hop chain warfarin -> amiodarone -> simvastatin has no direct edge between its ends.
    const pathway = page.getByRole('button', { name: /warfarin.*amiodarone.*simvastatin/ });
    await expect(pathway).toBeVisible();
    await pathway.click();
    await expect(page.getByText('Candidate pathway', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('A pathway is a hypothesis')).toBeVisible();
  });
});
