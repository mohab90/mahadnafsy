'use strict';
/**
 * 28 Nov 2026, the owner: «شهادات المخزن». The import tool reads the two sheets (here as CSV files), ties each certificate to a client record by the number, then the name, and
 * flags the rest; the tab's route shows them with the «دولي فقط / محلي فقط / الاتنين» toggle. Real MariaDB, over HTTP. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-warehouse-sheet-it';
const OTHER = 'tenant-warehouse-sheet-other';
const TOOL = path.join(__dirname, '..', '..', 'tools', 'import-warehouse-certificates.cjs');
let pool; let app; let desk; let sales; let dir;

const csvLine = cells => cells.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',');
const runTool = (...args) => promisify(execFile)(process.execPath, [TOOL, `--intl=${path.join(dir, 'intl.csv')}`, `--local=${path.join(dir, 'local.csv')}`, ...args], {
  cwd: dir, env: { ...process.env, DEFAULT_TENANT_ID: T },
});
const get = (query, session = desk) => app.call('GET', `/api/admin/warehouse-certificates?${new URLSearchParams(query)}`, { session });
const rowNamed = async name => (await pool.query('SELECT * FROM warehouse_sheet_certificates WHERE tenant_id = ? AND client_name = ?', [T, name]))[0][0];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  await ensureTenant(pool, OTHER);
  const client = (id, name, phone, extra = {}) => pool.query(
    'INSERT INTO subscribers (id, tenant_id, name, phone, phone_slot, branch, branch_id, lead_id, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, extra.tenant || T, name, phone, extra.slot || 0, 'ONLINE_EGYPT', 'branch-online-egypt', extra.leadId || null, extra.deleted ? new Date() : null]);
  await client('ws-nader', 'نادر إبراهيم السيد محمود', '01060880132');
  await client('ws-twin-1', 'أخت منة', '01004727630');
  await client('ws-twin-2', 'أم منة', '01004727630', { slot: 1 }); // a family on one number (phone_slot)
  await client('ws-huda-mom', 'والدة هدى', '01050550200');
  await client('ws-huda', 'هدى هشام محمد عبد الرحيم', '01050550200', { slot: 1 });
  await client('ws-rana', 'رانا ممدوح حسن علي', null);
  await client('ws-esraa', 'اسراء', '01999999999', { leadId: 'ws-lead-esraa' });
  await client('ws-sara', 'ساره عبدالقادر محمد عبدالقادر', '0533651632');
  await client('ws-gone', 'محذوف', '01212121212', { deleted: true });
  await client('ws-elsewhere', 'شخص مجهول الهوية تماما', '01313131313', { tenant: OTHER });
  const lead = (id, name, phone) => pool.query(
    "INSERT INTO leads (id, tenant_id, name, phone, source, status, hidden, created_at) VALUES (?, ?, ?, ?, 'form', 'new', 0, NOW())", [id, T, name, phone]);
  await lead('ws-lead-alaa', 'الاء عطا', '01097133728');
  await lead('ws-lead-esraa', 'اسراء هشام', '01151120654');

  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'warehouse-sheet-'));
  fs.writeFileSync(path.join(dir, 'intl.csv'), [
    csvLine(['الاسم', 'الكورس', 'نوع الشهاده', 'الرقم', 'العنوان', 'متابعه /ملاحظه']),
    csvLine(['ساره عبدالقادر محمد عبدالقادر', 'المعالج النفسي المحترف', 'خارجية 25', '966533651632', 'السعودية /الخبر', '']),
    csvLine(['شخص مجهول الهوية تماما', 'متكامل', 'بورد', '01313131313', '', 'بعت واتس']),
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'local.csv'), [
    csvLine(['التاريخ', 'الاسم', 'نوع الشهاده', 'اسم الكورس', 'ملاحظه', 'رقم', 'عنوان']),
    csvLine(['18/8/2026', 'نادر ابراهيم السيد محمود', 'خارجية', 'تربيه خاصه', 'بعت واتس', '1060880132', '']),
    csvLine(['18/8/2026', 'منه سعيد حماد', 'خارجية', 'تربيه خاصه', '', '1004727630', '']),
    csvLine(['10/9/2026', 'هدى هشام محمد عبدالرحيم', 'تضامن', 'سلوكى معرفى', '', '1050550200', '']),
    csvLine(['2026/11/24', 'رانا ممدوح حسن', 'بورد', 'معالج', '', '', '']),
    csvLine(['2026/10/07', 'الاء عطا الجوهرى', 'خارجيه', 'تربيه خاصه', '', '1097133728', '']),
    csvLine(['2026/10/07', 'اسراء هشام عاطف احمد', 'خارجيه', 'معالج', '', '1151120654', '']),
    csvLine(['2026/11/24', 'محذوف', 'بورد', 'معالج', '', '1212121212', '']),
  ].join('\n'));

  app = await startApp(pool);
  desk = await signInStaff(pool, app, { tenantId: T, id: 'st-ws-desk', role: 'OTHER', name: 'الشهادات', permissions: ['manage_certificates'] });
  sales = await signInStaff(pool, app, { tenantId: T, id: 'st-ws-sales', role: 'OTHER', name: 'سيلز', permissions: ['view_dashboard'] });
});
after(async () => {
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

test('the dry run counts and writes the review file, and saves nothing', { skip }, async () => {
  const { stdout } = await runTool();
  assert.match(stdout, /DRY RUN/);
  assert.match(stdout, /دولي 26: 2 rows — MATCHED 1, AMBIGUOUS 0, LEAD_ONLY 0, UNMATCHED 1/);
  assert.match(stdout, /محلي 26: 7 rows — MATCHED 4, AMBIGUOUS 1, LEAD_ONLY 1, UNMATCHED 1/);
  assert.match(stdout, /nothing written/);
  const [[n]] = await pool.query('SELECT COUNT(*) AS n FROM warehouse_sheet_certificates WHERE tenant_id = ?', [T]);
  assert.equal(Number(n.n), 0);
  const review = fs.readdirSync(dir).find(file => file.startsWith('warehouse-certificates-review-'));
  assert.ok(review, 'the review CSV');
  assert.match(fs.readFileSync(path.join(dir, review), 'utf8'), /منه سعيد حماد[\s\S]*أكتر من عميل/);
});

test('--apply ties each certificate to its client, or says why not', { skip }, async () => {
  const { stdout } = await runTool('--apply');
  assert.match(stdout, /saved: 9 rows/);
  const expect = {
    'نادر ابراهيم السيد محمود': ['MATCHED', 'PHONE_AND_NAME', 'ws-nader'], // the number stored without its zero, the name spelt with إ
    'هدى هشام محمد عبدالرحيم': ['MATCHED', 'PHONE_AND_NAME', 'ws-huda'], // two clients on the number, the name picks one
    'رانا ممدوح حسن': ['MATCHED', 'NAME', 'ws-rana'], // no number; three words that start the client's name
    'اسراء هشام عاطف احمد': ['MATCHED', 'PHONE', 'ws-esraa'], // the number is a lead's, and the lead's client record is the match
    'ساره عبدالقادر محمد عبدالقادر': ['MATCHED', 'PHONE_AND_NAME', 'ws-sara'], // 966… on the sheet, 05… on the client
    'منه سعيد حماد': ['AMBIGUOUS', 'PHONE', null],
    'الاء عطا الجوهرى': ['LEAD_ONLY', 'PHONE', null],
    'محذوف': ['UNMATCHED', null, null], // a deleted client record is nobody
    'شخص مجهول الهوية تماما': ['UNMATCHED', null, null], // another tenant's client is nobody here
  };
  for (const [name, [status, by, subscriber]] of Object.entries(expect)) {
    const row = await rowNamed(name);
    assert.deepEqual([row.match_status, row.match_by, row.subscriber_id], [status, by, subscriber], name);
  }
  assert.deepEqual(JSON.parse((await rowNamed('منه سعيد حماد')).candidate_ids).sort(), ['ws-twin-1', 'ws-twin-2']);
  assert.equal((await rowNamed('الاء عطا الجوهرى')).lead_id, 'ws-lead-alaa');
  assert.ok((await rowNamed('نادر ابراهيم السيد محمود')).entry_date, 'the day the local sheet gives');
  const backup = fs.readdirSync(dir).find(file => file.startsWith('warehouse-certificates-backup-'));
  assert.ok(backup, 'a backup is written before the rows are replaced');
});

test('run again, the sheets are replaced, not doubled', { skip }, async () => {
  await runTool('--apply');
  const [[n]] = await pool.query('SELECT COUNT(*) AS n FROM warehouse_sheet_certificates WHERE tenant_id = ?', [T]);
  assert.equal(Number(n.n), 9);
});

test('the tab: «الاتنين», «دولي فقط», «محلي فقط», the result chips, the search, and the client each row is tied to', { skip }, async () => {
  const both = await get({ sheet: 'all' });
  assert.equal(both.status, 200, both.text);
  assert.equal(both.body.total, 9);
  assert.deepEqual(both.body.sheets, { INTERNATIONAL: 2, LOCAL: 7 });
  assert.deepEqual(both.body.counts, { MATCHED: 5, AMBIGUOUS: 1, LEAD_ONLY: 1, UNMATCHED: 2 });
  assert.deepEqual(both.body.rows.slice(0, 2).map(row => row.sheet), ['INTERNATIONAL', 'INTERNATIONAL'], 'دولي first, in sheet order');

  const intl = await get({ sheet: 'INTERNATIONAL' });
  assert.deepEqual(intl.body.rows.map(row => row.clientName), ['ساره عبدالقادر محمد عبدالقادر', 'شخص مجهول الهوية تماما']);
  const local = await get({ sheet: 'LOCAL' });
  assert.equal(local.body.total, 7);
  assert.ok(local.body.rows.every(row => row.sheet === 'LOCAL'));

  const nader = local.body.rows.find(row => row.clientName === 'نادر ابراهيم السيد محمود');
  assert.deepEqual(nader.client, { id: 'ws-nader', name: 'نادر إبراهيم السيد محمود', clientCode: nader.client.clientCode, phone: '01060880132', branch: 'ONLINE_EGYPT' });
  assert.equal(nader.entryDate, '2026-08-18');

  const ambiguous = await get({ sheet: 'LOCAL', match: 'AMBIGUOUS' });
  assert.equal(ambiguous.body.total, 1);
  assert.deepEqual(ambiguous.body.rows[0].candidates.map(person => person.name).sort(), ['أخت منة', 'أم منة']);
  assert.deepEqual(ambiguous.body.counts, local.body.counts, 'the chips count the whole sheet, not the chosen result');
  const lead = (await get({ match: 'LEAD_ONLY' })).body.rows[0];
  assert.deepEqual(lead.lead, { id: 'ws-lead-alaa', name: 'الاء عطا' });

  const search = await get({ q: '1050550200' });
  assert.deepEqual(search.body.rows.map(row => row.clientName), ['هدى هشام محمد عبدالرحيم']);
  const all = await get({ all: '1' });
  assert.equal(all.body.rows.length, 9);
});

test('only the certificates desk opens it, and another tenant sees none of it', { skip }, async () => {
  assert.equal((await get({}, sales)).status, 403);
  const other = await signInStaff(pool, app, { tenantId: OTHER, id: 'st-ws-other', role: 'OTHER', name: 'تاني', permissions: ['manage_certificates'] });
  const res = await get({}, other);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.total, 0);
});
