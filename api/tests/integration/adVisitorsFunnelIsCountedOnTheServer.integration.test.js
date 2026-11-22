'use strict';
/**
 * «مسار زوار الإعلانات» (22 Nov 2026: 1000+ ad visitors, no registration, and Google Analytics the only witness). Over HTTP on the real app and a real MariaDB: the
 * public step route refuses junk, keeps a path without its secret keys and no name, phone or e-mail, joins a visit by its cookie, links the person only after a sign-up,
 * and is rate limited; the admin report counts distinct visits per step on the server, per campaign and per day, for the admin only; and the nightly retention
 * deletes what is older than 90 days. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-adfunnel-it';
const T_RATE = 'tenant-adfunnel-rate-it';
const FB = 'Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/450.0.0.38.108;]';
let pool; let app; let admin; let sales;

const step = (body, { tenantId = T, cookie, ua } = {}) => fetch(`${app.base}/api/public/funnel-step`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': tenantId, ...(cookie ? { Cookie: cookie } : {}), ...(ua ? { 'User-Agent': ua } : {}) },
  body: JSON.stringify(body),
});
const report = (query = '', session = admin) => app.call('GET', `/api/admin/ad-funnel${query}`, { session });
const AD = { utm_source: 'facebook', utm_medium: 'paid', utm_campaign: 'integrated-track', fbclid: 'ABC123' };

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await ensureTenant(pool, T_RATE);
  await pool.query('DELETE FROM ad_funnel_events WHERE tenant_id IN (?, ?)', [T, T_RATE]);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-adf-admin', role: 'ADMIN', name: 'المدير' });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-adf-sales', role: 'SALES', name: 'رنا' });
});
after(async () => {
  if (!ENABLED) return;
  await pool.query('DELETE FROM ad_funnel_events WHERE tenant_id IN (?, ?)', [T, T_RATE]).catch(() => {});
  await app?.close?.();
  await pool.end();
});

test('the route refuses junk: an unknown step, no body, a path that is not this site\'s', { skip }, async () => {
  assert.equal((await step({ step: 'drop table' })).status, 400);
  assert.equal((await step({})).status, 400);
  assert.equal((await step({ step: 'landed', path: 'https://evil.example/x' })).status, 200, 'a foreign path is stored as no path, not trusted');
  const [[row]] = await pool.query('SELECT page_path FROM ad_funnel_events WHERE tenant_id=? ORDER BY id DESC LIMIT 1', [T]);
  assert.equal(row.page_path, '');
  const [[{ n }]] = await pool.query("SELECT COUNT(*) n FROM ad_funnel_events WHERE tenant_id=? AND step NOT IN ('landed')", [T]);
  assert.equal(Number(n), 0, 'nothing else was written');
});

test('a step keeps the path without its secret keys, the campaign, the click id as yes/no and the in-app browser, and no one\'s details', { skip }, async () => {
  await pool.query('DELETE FROM ad_funnel_events WHERE tenant_id=?', [T]);
  const cookie = `mahad_attr=${encodeURIComponent(JSON.stringify(AD))}`;
  const res = await step({ step: 'checkout', path: '/checkout?type=bundle&id=b-1&token=SECRETKEY&paymentToken=P1&t=T1&utm_source=x', name: 'محمد', phone: '01012345678', email: 'a@b.co' }, { cookie, ua: FB });
  assert.equal(res.status, 200);
  const [[row]] = await pool.query('SELECT * FROM ad_funnel_events WHERE tenant_id=?', [T]);
  assert.equal(row.page_path, '/checkout?type=bundle&id=b-1');
  assert.deepEqual([row.utm_source, row.utm_medium, row.utm_campaign, row.has_fbclid, row.in_app], ['facebook', 'paid', 'integrated-track', 1, 'fb']);
  assert.equal(row.user_id, null, 'an anonymous visitor is linked to no one');
  assert.doesNotMatch(JSON.stringify(row), /محمد|01012345678|a@b\.co|SECRETKEY|ABC123/);
  assert.match(res.headers.get('set-cookie') || '', /^mahad_vid=[a-f0-9]{32}; .*HttpOnly.*SameSite=Lax/);
});

test('a visit is joined by its cookie, or by the id the page sent when cookies are refused; the person is linked only on the steps after a sign-up', { skip }, async () => {
  await pool.query('DELETE FROM ad_funnel_events WHERE tenant_id=?', [T]);
  const first = await step({ step: 'landed', path: '/bundle/b-1' });
  const { vid } = await first.json();
  assert.match(vid, /^[a-f0-9]{32}$/);
  await step({ step: 'buy_click', path: '/bundle/b-1' }, { cookie: `mahad_vid=${vid}` });
  await step({ step: 'login_wall', path: '/checkout?type=bundle&id=b-1', vid });
  const [rows] = await pool.query('SELECT DISTINCT visit_id FROM ad_funnel_events WHERE tenant_id=?', [T]);
  assert.deepEqual(rows.map(r => r.visit_id), [vid]);
  // A signed-in visitor: signup_done carries the person, landed does not.
  await step({ step: 'landed', path: '/' }, { cookie: `mahad_vid=${vid}; ${sales.cookie}` });
  await step({ step: 'signup_done', path: '/auth' }, { cookie: `mahad_vid=${vid}; ${sales.cookie}` });
  const [linked] = await pool.query('SELECT step, user_id FROM ad_funnel_events WHERE tenant_id=? AND user_id IS NOT NULL', [T]);
  assert.deepEqual(linked.map(r => r.step), ['signup_done']);
});

test('the report counts distinct visits per step, per campaign and per day, on the server, for the admin only', { skip }, async () => {
  await pool.query('DELETE FROM ad_funnel_events WHERE tenant_id=?', [T]);
  const visit = async (n, steps, campaign) => {
    const vid = n.toString(16).padStart(32, '0');
    const cookie = `mahad_vid=${vid}; mahad_attr=${encodeURIComponent(JSON.stringify(campaign ? { utm_campaign: campaign } : {}))}`;
    for (const name of steps) await step({ step: name, path: '/bundle/b-1' }, { cookie });
    if (steps.includes('landed')) await step({ step: 'landed', path: '/bundle/b-1' }, { cookie }); // a reload: still one visit
  };
  for (let i = 1; i <= 5; i += 1) await visit(i, ['landed', 'buy_click', 'login_wall'], 'integrated-track');
  await visit(6, ['landed', 'buy_click', 'login_wall', 'signup_start', 'signup_done', 'checkout'], 'integrated-track');
  await visit(7, ['landed'], 'other-ad');
  await visit(8, ['landed', 'lead']);
  const res = await report();
  assert.equal(res.status, 200);
  assert.equal(res.body.total.landed, 8);
  assert.equal(res.body.total.login_wall, 6);
  assert.equal(res.body.total.signup_done, 1);
  assert.equal(res.body.total.lead, 1);
  const track = res.body.byCampaign.find(c => c.campaign === 'integrated-track');
  assert.deepEqual([track.counts.landed, track.counts.buy_click, track.counts.signup_start, track.counts.checkout], [6, 6, 1, 1]);
  assert.equal(res.body.byCampaign.find(c => c.campaign === '').counts.lead, 1, 'a visit with no campaign is its own row');
  assert.equal(res.body.byDay.length, 1);
  assert.equal(res.body.byDay[0].counts.landed, 8);
  const one = await report('?campaign=other-ad');
  assert.equal(one.body.byDay[0].counts.landed, 1);
  assert.equal(res.body.byApp[0].inApp, 'none');
  assert.equal((await report('', sales)).status, 403, 'staff other than the admin are refused');
  assert.equal((await app.call('GET', '/api/admin/ad-funnel', { tenantId: T })).status, 401);
  assert.equal((await report('?from=2026-01-01&to=2026-12-31')).status, 400, 'a year at once is refused');
  assert.equal((await report('?from=nope')).status, 400);
});

test('the public route is rate limited per network', { skip }, async () => {
  let refused = 0;
  for (let i = 0; i < 130; i += 1) {
    if ((await step({ step: 'landed', path: '/' }, { tenantId: T_RATE })).status === 429) refused += 1;
  }
  assert.ok(refused >= 5, `the 121st step in a minute is refused (refused: ${refused})`);
});

test('the nightly retention deletes steps older than 90 days and keeps the rest', { skip }, async () => {
  await pool.query('DELETE FROM ad_funnel_events WHERE tenant_id=?', [T]);
  await pool.query(
    `INSERT INTO ad_funnel_events (tenant_id, visit_id, step, created_at) VALUES
     (?, REPEAT('a', 32), 'landed', UTC_TIMESTAMP() - INTERVAL 100 DAY), (?, REPEAT('b', 32), 'landed', UTC_TIMESTAMP() - INTERVAL 10 DAY)`, [T, T]);
  const { runDataRetention } = require('../../lib/dataRetention');
  const summary = await runDataRetention({ pool, tenantId: T, gapMs: 0 });
  assert.equal(summary.ad_funnel_events, 1);
  const [[{ n }]] = await pool.query('SELECT COUNT(*) n FROM ad_funnel_events WHERE tenant_id=?', [T]);
  assert.equal(Number(n), 1);
});
