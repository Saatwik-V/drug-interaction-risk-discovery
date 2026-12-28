/**
 * RxGraph v2 browser tests. Pages, the proxy and the session are the real app; the v2 endpoints that older
 * servers lack (demo accounts, drug search, neighbourhood, system status) and the patient/assessment data are
 * served by tests/support/mock-api.ts, so these run without Neo4j and are deterministic.
 */
import { test, expect, type Page } from '@playwright/test';
import { installMockApi } from '../../support/mock-api';
import { statusFixture } from '../../fixtures/v2-kb';

const DOCTOR_PW = process.env.SEED_DOCTOR_PASSWORD;
const ADMIN_PW = process.env.SEED_ADMIN_PASSWORD;

// A first-time visitor is offered the tour; these tests are about the product, so they have "seen" it.
async function seen(page: Page) {
  await page.addInitScript(() => {
    window.localStorage.setItem('rx-tour-seen', '1');
    window.localStorage.setItem('rx-hints-used', JSON.stringify(['hops', 'mode', 'play']));
  });
}

async function enterAs(page: Page, username: string) {
  await page.goto('/login');
  await page.getByTestId(`enter-${username}`).click();
}

test.describe('v2: sign in and the patient panel', () => {
  test.skip(!DOCTOR_PW || !ADMIN_PW, 'SEED_DOCTOR_PASSWORD / SEED_ADMIN_PASSWORD are not set');

  test('login chooser lists four doctors and an admin, shows the shared password, signs in with one click', async ({ page }) => {
    await seen(page);
    await installMockApi(page, { password: DOCTOR_PW });
    await page.goto('/login');
    const cards = page.getByTestId('demo-accounts').getByRole('button');
    await expect(cards).toHaveCount(5);
    await expect(page.getByTestId('demo-password')).toContainText(DOCTOR_PW!);
    await expect(page.getByTestId('demo-restrictions')).toBeVisible();
    await expect(page.getByTestId('enter-admin')).toContainText('Admin');
    await page.getByTestId('enter-dr_sharma').click();
    await page.waitForURL('**/dashboard');
    await expect(page.getByTestId('patient-row').first()).toBeVisible();
    expect(await page.getByTestId('patient-row').count()).toBeGreaterThanOrEqual(30);
  });

  test('dashboard search and sort work on the 36-patient panel', async ({ page }) => {
    await seen(page);
    await installMockApi(page, { password: DOCTOR_PW });
    await enterAs(page, 'dr_sharma');
    await page.waitForURL('**/dashboard');
    await expect(page.getByTestId('patient-row').first()).toBeVisible();
    const total = await page.getByTestId('patient-row').count();
    await page.getByLabel('Search patients').fill('Vance');
    await expect.poll(() => page.getByTestId('patient-row').count()).toBeLessThan(total);
    await expect(page.getByTestId('patient-row').first()).toContainText('Vance');
  });
});

test.describe('v2: the hop graph', () => {
  test.skip(!DOCTOR_PW, 'SEED_DOCTOR_PASSWORD is not set');

  test.beforeEach(async ({ page }) => {
    await seen(page);
    await installMockApi(page, { password: DOCTOR_PW });
    await enterAs(page, 'dr_sharma');
    await page.waitForURL('**/dashboard');
    await page.goto('/patients/1');
    await expect(page.getByTestId('hop-stage')).toBeVisible();
  });

  const nodeCount = async (page: Page) => {
    const t = (await page.locator('#hopg-desc').textContent()) ?? '';
    const m = /(\d+) nodes and (\d+) links/.exec(t);
    return m ? { nodes: Number(m[1]), links: Number(m[2]) } : { nodes: -1, links: -1 };
  };

  test('the graph opens by itself, and the hop control adds bridge drugs', async ({ page }) => {
    // starts at one hop and grows on its own
    await expect(page.getByTestId('hop-1')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('hop-3')).toHaveAttribute('aria-pressed', 'true', { timeout: 8000 });
    // the visitor takes over: one hop shows only the prescribed drugs
    await page.getByTestId('hop-1').click();
    await expect(page.getByTestId('hop-1')).toHaveAttribute('aria-pressed', 'true');
    const one = await nodeCount(page);
    await page.getByTestId('hop-2').click();
    await expect.poll(async () => (await nodeCount(page)).nodes).toBeGreaterThan(one.nodes);
    const two = await nodeCount(page);
    await page.getByTestId('hop-3').click();
    await expect.poll(async () => (await nodeCount(page)).links).toBeGreaterThanOrEqual(two.links);
    // the plain-language counter
    await expect(page.getByTestId('pairwise-counter')).toContainText(/pairwise lookup finds \d+/i);
  });

  test('pairwise versus graph: the same patient, fewer findings without the graph', async ({ page }) => {
    await page.getByTestId('hop-3').click();
    await page.getByTestId('mode-graph').click();
    const graph = await nodeCount(page);
    await page.getByTestId('mode-pairwise').click();
    await expect(page.getByTestId('mode-pairwise')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await nodeCount(page)).nodes).toBeLessThanOrEqual(graph.nodes);
    const counter = (await page.getByTestId('pairwise-counter').textContent()) ?? '';
    const [, pw, gr] = /finds (\d+)\.\s*The graph finds (\d+)/i.exec(counter) ?? [];
    expect(Number(gr)).toBeGreaterThan(Number(pw));
  });

  test('every finding is also available as text, and the pathway can be played', async ({ page }) => {
    await page.getByTestId('hop-3').click();
    await expect(page.getByRole('tab', { name: /Findings/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /warfarin.*amiodarone.*simvastatin/ }).first()).toBeVisible();
    await page.getByTestId('play-pathway').click();
    await expect(page.getByTestId('playbar')).toBeVisible();
  });

  test('add a medicine: the diff banner names what it created, and removing it clears them', async ({ page }) => {
    const add = page.getByTestId('add-medication');
    await add.getByLabel('Add a medicine').fill('clarith');
    await page.getByRole('option', { name: /clarithromycin/i }).click();
    await page.getByTestId('add-submit').click();
    const banner = page.getByTestId('diff-banner');
    await expect(banner).toContainText(/Adding clarithromycin created \d+ new pathway/i, { timeout: 15000 });
    await expect(page.getByRole('button', { name: /remove clarithromycin/i })).toBeVisible();
    // remove it again
    await page.getByRole('button', { name: /remove clarithromycin/i }).click();
    const confirm = page.getByRole('button', { name: /^(remove|stop)/i }).last();
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    await expect(banner).toContainText(/Removing clarithromycin/i, { timeout: 15000 });
  });

  test('adding a drug that is already prescribed is explained in plain words, not with an alert()', async ({ page }) => {
    let dialog = false;
    page.on('dialog', (d) => {
      dialog = true;
      void d.dismiss();
    });
    const add = page.getByTestId('add-medication');
    await add.getByLabel('Add a medicine').fill('warf');
    // already prescribed options are listed but cannot be picked
    await expect(page.getByRole('option', { name: /warfarin/i })).toHaveAttribute('aria-disabled', 'true');
    expect(dialog).toBe(false);
  });
});

test.describe('v2: status, system and learn', () => {
  test('status page is public, shows each service and re-checks on demand', async ({ page }) => {
    await seen(page);
    await installMockApi(page);
    await page.goto('/status');
    await expect(page.getByTestId('overall-status')).toContainText(/healthy|operational/i);
    await expect(page.getByTestId('svc-postgresql')).toContainText('41 ms');
    await expect(page.getByTestId('svc-neo4j')).toContainText('96 ms');
    await page.getByTestId('check-again').click();
    await expect(page.getByTestId('overall-status')).toBeVisible();
  });

  test('a paused Neo4j is explained in plain language, not as a crash', async ({ page }) => {
    await seen(page);
    const base = statusFixture();
    await installMockApi(page, {
      status: {
        ...base,
        overall: 'degraded',
        services: base.services.map((s) => (s.name.startsWith('Neo4j') ? { ...s, state: 'paused' as never, latencyMs: undefined, detail: undefined } : s)),
      },
    });
    await page.goto('/status');
    await expect(page.getByTestId('overall-status')).toContainText(/problem|degraded/i);
    await expect(page.getByTestId('svc-neo4j')).toContainText(/pauses|paused/i);
    await expect(page.getByTestId('svc-neo4j')).toContainText(/wakes|try again/i);
  });

  test('the header dot is on every page and links to the status page', async ({ page }) => {
    await seen(page);
    await installMockApi(page);
    await page.goto('/learn');
    const chip = page.getByTestId('status-chip');
    await expect(chip).toContainText(/operational/i);
    await chip.click();
    await expect(page).toHaveURL(/\/status/);
  });

  test('system page: deployed line, live boxes, and a trace that uses real timings only when given', async ({ page }) => {
    test.skip(!DOCTOR_PW, 'SEED_DOCTOR_PASSWORD is not set');
    await seen(page);
    await installMockApi(page, { password: DOCTOR_PW, timings: true });
    await page.goto('/system');
    await expect(page.getByTestId('deployed-line')).toContainText(/Deployed: yes/i);
    await expect(page.getByTestId('deployed-line')).toContainText('128ff5d');
    await page.getByTestId('arch-neo').click();
    await expect(page.getByText(/Aura/).first()).toBeVisible();
    await expect(page.getByTestId('test-counts')).toBeVisible();
    await page.getByTestId('trace-run').click();
    const result = page.getByTestId('trace-result');
    await expect(result).toContainText('41', { timeout: 20000 });
    await expect(result).toContainText('12');
  });

  test('trace without timings says so instead of inventing numbers', async ({ page }) => {
    test.skip(!DOCTOR_PW, 'SEED_DOCTOR_PASSWORD is not set');
    await seen(page);
    await installMockApi(page, { password: DOCTOR_PW, timings: false });
    await page.goto('/system');
    await page.getByTestId('trace-run').click();
    await expect(page.getByTestId('trace-result')).toContainText(/not (report|provide|available)|no per-stage/i, { timeout: 20000 });
  });
});

test.describe('v2: admin console', () => {
  test.skip(!ADMIN_PW, 'SEED_ADMIN_PASSWORD is not set');

  test('the demo admin sees accounts and roles, and a restricted action shows the SQL instead of a dead button', async ({ page }) => {
    await seen(page);
    await installMockApi(page, { password: ADMIN_PW });
    await enterAs(page, 'admin');
    await page.waitForURL('**/admin');
    await expect(page.getByTestId('demo-admin-badge')).toBeVisible();
    await page.getByTestId('admin-tab-accounts').click();
    await expect(page.getByTestId('users-table')).toContainText('dr_sharma');

    await page.getByLabel('Username').fill('dr_mehta');
    await page.getByLabel('Full name').fill('Dr. Priya Mehta');
    await page.getByTestId('create-user-submit').click();
    const panel = page.getByTestId('demo-restricted');
    await expect(panel).toContainText('DEMO_RESTRICTED');
    await expect(panel).toContainText('CREATE USER dr_mehta');
    await expect(panel).toContainText('GRANT role_doctor TO dr_mehta');
    // nothing was created
    await page.getByTestId('admin-tab-accounts').click();
    await expect(page.getByTestId('users-table')).not.toContainText('dr_mehta');
  });

  test('roles tab reads the live engine roles and proves the least-privilege boundary', async ({ page }) => {
    await seen(page);
    await installMockApi(page, { password: ADMIN_PW });
    await enterAs(page, 'admin');
    await page.waitForURL('**/admin');
    await page.getByTestId('admin-tab-roles').click();
    await expect(page.getByTestId('engine-roles')).toContainText('role_doctor');
    await page.getByTestId('boundary-test').click();
    await expect(page.getByTestId('boundary-result')).toContainText('42501');
    await page.getByTestId('preview-revoke').click();
    await expect(page.getByTestId('demo-restricted')).toContainText('REVOKE role_doctor');
  });

  test('the studio tab links every rubric demo', async ({ page }) => {
    await seen(page);
    await installMockApi(page, { password: ADMIN_PW });
    await enterAs(page, 'admin');
    await page.waitForURL('**/admin');
    await page.getByTestId('admin-tab-studio').click();
    for (const k of ['constraints', 'triggers', 'procedures', 'queries', 'ddl', 'roles', 'graph']) {
      await expect(page.getByTestId(`studio-${k}`)).toBeVisible();
    }
  });
});

test.describe('v2: the guided tour', () => {
  test.skip(!DOCTOR_PW, 'SEED_DOCTOR_PASSWORD is not set');

  test('is offered once, walks the real UI in eight steps, and can be skipped or re-opened', async ({ page }) => {
    await installMockApi(page, { password: DOCTOR_PW });
    await page.goto('/');
    await expect(page.getByTestId('tour-offer')).toBeVisible({ timeout: 8000 });
    await page.getByTestId('tour-offer-start').click();
    await expect(page.getByTestId('tour-count')).toHaveText('1 of 8');
    await expect(page.getByRole('dialog', { name: /Pick a doctor/ })).toBeVisible();
    // Tab stays inside the card
    for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);

    await page.getByTestId('tour-next').click(); // signs in as a doctor
    await expect(page.getByTestId('tour-count')).toHaveText('2 of 8', { timeout: 15000 });
    await page.getByTestId('tour-next').click(); // opens the first patient
    await expect(page.getByTestId('tour-count')).toHaveText('3 of 8', { timeout: 15000 });
    await expect(page).toHaveURL(/\/patients\/\d+/);
    await page.getByTestId('tour-next').click();
    await page.getByTestId('tour-next').click();
    await expect(page.getByTestId('tour-count')).toHaveText('5 of 8');
    await page.getByTestId('tour-back').click();
    await expect(page.getByTestId('tour-count')).toHaveText('4 of 8');
    await page.getByTestId('tour-next').click();
    await page.getByTestId('tour-next').click(); // add a medicine: waits for the automation
    await expect(page.getByTestId('tour-count')).toHaveText('6 of 8');
    await expect(page.getByTestId('tour-next')).toBeEnabled({ timeout: 20000 });
    await expect(page.getByTestId('diff-banner')).toContainText(/created|Adding/i);
    await page.getByTestId('tour-next').click();
    await expect(page.getByTestId('tour-count')).toHaveText('7 of 8');
    await expect(page).toHaveURL(/\/system/, { timeout: 15000 });
    await page.keyboard.press('Escape'); // Esc skips
    await expect(page.getByTestId('tour')).toHaveCount(0);

    // not offered again, but the Guide button re-opens it
    await page.goto('/system');
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByTestId('guide-btn').click();
    await expect(page.getByTestId('tour')).toBeVisible();
    await page.getByTestId('tour-skip').click();
    await expect(page.getByTestId('tour')).toHaveCount(0);
  });
});
