/**
 * Captures the screenshots used in README.md and docs/. Run against a REAL running
 * stack (npm run build && npm start, with PostgreSQL and Neo4j up and seeded):
 *
 *   set -a; . ./.env.local; set +a; npx tsx scripts/capture-screenshots.ts
 *
 * Only the app's own seeded data appears. Nothing is edited after capture.
 */
import { chromium, Page } from '@playwright/test';
import path from 'path';

const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';
const OUT = path.join(process.cwd(), 'docs', 'assets');
const doctorPw = process.env.SEED_DOCTOR_PASSWORD;
const adminPw = process.env.SEED_ADMIN_PASSWORD;
if (!doctorPw || !adminPw) throw new Error('SEED_DOCTOR_PASSWORD and SEED_ADMIN_PASSWORD must be set (source .env.local).');

async function login(page: Page, user: string, pw: string) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel('Username').fill(user);
  await page.getByLabel('Password').fill(pw);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/dashboard');
}

async function main() {
  const browser = await chromium.launch();
  const sizes = [
    { tag: 'desktop', width: 1440, height: 900, mobile: false },
    { tag: 'mobile', width: 390, height: 844, mobile: true },
  ];

  for (const s of sizes) {
    const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, isMobile: s.mobile, hasTouch: s.mobile, deviceScaleFactor: s.mobile ? 2 : 1 });
    const page = await ctx.newPage();
    const shot = (name: string, full = false) => page.screenshot({ path: path.join(OUT, `${name}-${s.tag}.png`), fullPage: full });

    await page.goto(`${BASE}/`);
    await page.waitForTimeout(3600); // let the hero chain travel
    await shot('landing');
    
    await page.goto(`${BASE}/login`);
    await page.waitForTimeout(500);
    await shot('login');

    await login(page, 'dr_sharma', doctorPw!);
    await page.waitForTimeout(1200);
    await shot('dashboard');

    await page.goto(`${BASE}/patients/1`);
    await page.getByRole('button', { name: 'Run risk discovery' }).waitFor();
    await page.waitForTimeout(600);
    await shot('patient-before');
    await page.getByRole('button', { name: 'Run risk discovery' }).click();
    await page.getByText('Candidate pathways (Neo4j)').waitFor();
    await page.getByRole('button', { name: /warfarin.*amiodarone.*simvastatin/ }).click();
    await page.waitForTimeout(5200); // let the toast go away
    // Viewport shots after scrolling (full-page shots would repeat the sticky header mid-page).
    await page.getByRole('heading', { name: 'Interaction graph' }).scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -90));
    await page.waitForTimeout(400);
    await shot('risk-analysis');
    await page.locator('.risk-graph-card').screenshot({ path: path.join(OUT, `risk-graph-${s.tag}.png`) });
    await page.getByRole('heading', { name: 'Findings' }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot('risk-findings');

    await page.goto(`${BASE}/alerts`);
    await page.waitForTimeout(1200);
    await shot('alerts');

    await page.goto(`${BASE}/dbms-studio`);
    await page.waitForTimeout(1500);
    await shot('dbms-studio');

    await page.goto(`${BASE}/architecture`);
    await page.waitForTimeout(800);
    await shot('architecture');
    await ctx.close();

    const adminCtx = await browser.newContext({ viewport: { width: s.width, height: s.height }, isMobile: s.mobile, hasTouch: s.mobile });
    const adminPage = await adminCtx.newPage();
    await login(adminPage, 'admin', adminPw!);
    await adminPage.goto(`${BASE}/admin`);
    await adminPage.waitForTimeout(1500);
    await adminPage.screenshot({ path: path.join(OUT, `admin-${s.tag}.png`) });
    await adminCtx.close();
  }
  await browser.close();
  console.log('Screenshots written to', OUT);
}

main().catch((e) => { console.error(e); process.exit(1); });
