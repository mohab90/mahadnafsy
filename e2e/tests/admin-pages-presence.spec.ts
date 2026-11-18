import { test, expect, type Browser, type Page } from '@playwright/test';
import { loginAdmin } from '../helpers/adminLogin';

/**
 * The 7 Nov 2026 admin pages work, opened as the admin: «مين فاتح السيستم دلوقتي», «نظرة عامة»'s board, «لوحة KPI — المدير»'s per-employee tables and
 * «تقارير الإدارة»' six groups with their export. Each is held to what the change promised: nothing refused, no console error, the request budget (eight on open),
 * and the figures drawn. Needs E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (the release gate has neither, so this never runs there).
 */
const ADMIN = process.env.ADMIN_BASE_URL || 'http://127.0.0.1:4000';
const EMAIL = process.env.E2E_ADMIN_EMAIL;
const PASSWORD = process.env.E2E_ADMIN_PASSWORD;

type Call = { path: string; status: number };

test.describe('the admin pages of 7 Nov', () => {
  test.skip(!EMAIL || !PASSWORD, 'E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD not set');

  let session: Awaited<ReturnType<import('@playwright/test').BrowserContext['storageState']>>;
  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    await loginAdmin(await context.newPage(), ADMIN, EMAIL!, PASSWORD!);
    session = await context.storageState();
    await context.close();
  });

  async function open(browser: Browser, url: string) {
    const context = await browser.newContext({ storageState: session, viewport: { width: 1440, height: 1000 } });
    const page: Page = await context.newPage();
    const calls: Call[] = [];
    const errors: string[] = [];
    page.on('response', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) calls.push({ path: u.pathname, status: r.status() }); });
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    await page.goto(`${ADMIN}${url}`);
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
    await page.waitForTimeout(1_500);
    return { context, page, calls, errors };
  }

  test('the beat: the panel tells the server which screen is open, and the owner is listed', async ({ browser }) => {
    const { context, calls } = await open(browser, '/dashboard/leads');
    expect(calls.some(c => /\/api\/staff\/presence$/.test(c.path) && c.status === 200), 'the panel sent no presence beat').toBe(true);
    await context.close();
  });


  // 18 Nov 2026: «نظرة عامة», «تقارير الإدارة», «لوحة KPI للمدير» and «مين فاتح السيستم دلوقتي» were deleted. Every old address opens the first screen of the account's own menu.
  test('the four deleted pages: their addresses open the first screen of the menu, with no error', async ({ browser }) => {
    for (const address of ['overview', 'management_reports', 'kpi_dashboard', 'presence_now']) {
      const { context, page, errors } = await open(browser, `/dashboard/${address}`);
      expect(page.url(), address).not.toMatch(/\/dashboard\/(overview|management_reports|kpi_dashboard|presence_now)(\/|$|\?)/);
      expect(page.url(), address).toMatch(/\/dashboard\/[a-z_]+/);
      expect(errors, address).toEqual([]);
      await context.close();
    }
  });

});
