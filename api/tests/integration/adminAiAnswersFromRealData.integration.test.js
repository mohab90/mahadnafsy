'use strict';
/**
 * «رودينا عملت ايه» (15 Nov 2026, the owner): the admin assistant answers about an employee or a client from the system's data, through functions the model calls — on a real MariaDB, with the
 * provider faked at fetch. An employee's bookings, collections, leaves, advances, bonuses, attendance and activity come back as numbers; a client is found by name, phone or code and read in
 * full; what the account may not read comes back as restricted; nothing is read from another institute; the route runs the whole loop and writes what was called into the audit.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-adminai-it';
const OTHER = 'tenant-adminai-other-it';
let pool; let tools; let router; let dates;
const realFetch = global.fetch;

const FULL = { isSuperAdmin: true, staffRecord: null };
const as = (role, permissions) => ({ isSuperAdmin: false, staffRecord: { id: `ai-${role}`, name: role, role, permissions_json: JSON.stringify(permissions) } });
const requestOf = who => ({ tenantId: T, query: {}, user: { uid: 'u', email: 'boss-ai@example.test' }, ip: '127.0.0.1', headers: {}, get: () => undefined, ...who });

async function clean() {
  for (const tenant of [T, OTHER]) {
    for (const table of ['activity_logs', 'attendance_logs', 'employee_bonuses', 'salary_advances', 'leaves', 'payments', 'subscribers', 'audit_logs', 'tenant_settings', 'staff']) {
      await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [tenant]).catch(() => {});
    }
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  dates = require('../../lib/dates');
  tools = require('../../lib/adminAiTools');
  router = require('../../routes/admin-ai-agent');
  await clean();
  for (const tenant of [T, OTHER]) await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [tenant, tenant]);
  await pool.query(
    `INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES
       ('ai-rod', ?, 'رودينا الاختبار', 'rod-ai@example.test', '1019600001', 'SALES', 1, '2025-01-01'),
       ('ai-other-rod', ?, 'رودينا بتاعة معهد تاني', 'rod2-ai@example.test', '1019600002', 'SALES', 1, '2025-01-01')`, [T, OTHER]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, email, client_code, branch, branch_id) VALUES ('ai-c1', ?, 'منى عميلة الاختبار', '1019601001', 'mona-ai@example.test', 'MAHADAI01', 'ONLINE_EGYPT', 'branch-online-egypt')", [T]);
  const today = dates.cairoToday();
  const pay = (id, amount, instalment, type = 'COURSE') => pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, is_installment, staff_id, staff_name, branch, branch_id, item_title)
     VALUES (?, ?, 'ai-c1', ?, ?, 'EGP', ?, 'كاش', 'paid', ?, ?, 'ai-rod', 'رودينا الاختبار', 'ONLINE_EGYPT', 'branch-online-egypt', 'كورس')`, [id, T, amount, amount, type, today, instalment]);
  await pay('ai-p1', 500, 0); await pay('ai-p2', 700, 0); await pay('ai-p3', 300, 1); await pay('ai-p4', 1500, 0, 'CERTIFICATE');
  await pool.query("INSERT INTO leaves (id, tenant_id, staff_id, type, start_date, end_date, total_days, status, reason) VALUES (UUID(), ?, 'ai-rod', 'ANNUAL', ?, ?, 1, 'PENDING', 'ظروف')", [T, today, today]);
  await pool.query("INSERT INTO salary_advances (id, tenant_id, staff_id, amount, currency, reason, status) VALUES (UUID(), ?, 'ai-rod', 2000, 'EGP', 'سلفة', 'PENDING')", [T]);
  await pool.query("INSERT INTO employee_bonuses (id, staff_id, type, amount, status, tenant_id, reason) VALUES (UUID(), 'ai-rod', 'bonus', 400, 'APPROVED', ?, 'حافز'), (UUID(), 'ai-rod', 'deduction', 100, 'APPROVED', ?, 'تأخير')", [T, T]);
  await pool.query("INSERT INTO attendance_logs (id, staff_id, date, status, late_minutes, tenant_id) VALUES (UUID(), 'ai-rod', ?, 'LATE', 25, ?)", [today, T]);
  await pool.query("INSERT INTO activity_logs (id, tenant_id, action, entity, entity_id, label, actor, actor_name) VALUES (UUID(), ?, 'payment_created', 'subscriber', 'ai-c1', 'سجلت دفعة 500', 'rod-ai@example.test', 'رودينا الاختبار')", [T]);
  // Another institute's employee with a similar name and money: never in this one's answers.
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone, branch, branch_id) VALUES ('ai-nobody', ?, 'عميل معهد تاني', '1019601999', 'ONLINE_EGYPT', 'branch-online-egypt')", [OTHER]);
  await pool.query(
    `INSERT INTO payments (id, tenant_id, subscriber_id, amount, amount_egp, currency, payment_type, payment_method, status, date, staff_id) VALUES ('ai-foreign', ?, 'ai-nobody', 9999, 9999, 'EGP', 'COURSE', 'كاش', 'paid', ?, 'ai-rod')`, [OTHER, today]);
});
after(async () => {
  global.fetch = realFetch;
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('an employee: bookings, collections, certificates apart, leaves, advances, bonuses and deductions, attendance and activity', { skip }, async () => {
  const { runTool } = tools.buildAdminTools(requestOf(FULL));
  const found = await runTool('find_employee', { query: 'رودينا' });
  assert.deepEqual(found.employees.map(row => row.staffId), ['ai-rod'], 'only this institute\'s Rodina');
  const result = await runTool('employee_activity', { staffId: 'ai-rod' });
  assert.deepEqual(result.sales.bookings, { count: 2, egp: 1200 });
  assert.deepEqual(result.sales.collections, { count: 1, egp: 300 });
  assert.deepEqual(result.sales.certificates, { count: 1, egp: 1500 }, 'certificate money is its own');
  assert.equal(result.hr.leaves.length, 1);
  assert.deepEqual([result.hr.leaves[0].status, result.hr.leaves[0].days], ['PENDING', 1]);
  assert.deepEqual([result.hr.advances[0].amount, result.hr.advances[0].status], [2000, 'PENDING']);
  assert.deepEqual(result.hr.bonusesAndDeductions.map(row => [row.kind, row.amount]).sort(), [['bonus', 400], ['deduction', 100]]);
  assert.deepEqual(result.hr.attendanceByStatus, { LATE: { days: 1, lateMinutes: 25 } });
  assert.equal(result.activity.byAction[0].action, 'payment_created');
  assert.match(result.activity.latest[0].what, /سجلت دفعة 500/);
});

test('what the account may not read is restricted, not guessed; an account with nothing is not offered the function', { skip }, async () => {
  const manager = tools.buildAdminTools(requestOf(as('online_manager', ['ask_ai', 'manage_sales_team'])));
  const result = await manager.runTool('employee_activity', { staffId: 'ai-rod' });
  assert.equal(result.sales.bookings.count, 2, 'the sales manager sees her bookings');
  assert.equal(result.hr.restricted, true, 'but not her leaves, advances or bonuses');
  assert.equal(result.activity.restricted, true);
  const modest = tools.buildAdminTools(requestOf(as('support', ['ask_ai', 'view_subscribers'])));
  assert.deepEqual(modest.tools.map(tool => tool.name).sort(), ['client_history', 'search_system']);
  assert.match((await modest.runTool('employee_activity', { staffId: 'ai-rod' })).error, /مش متاحة/);
  const nothing = tools.buildAdminTools(requestOf(as('support', ['ask_ai'])));
  assert.deepEqual(nothing.tools, []);
});

test('a client by name, phone or code, then the whole history', { skip }, async () => {
  const { runTool } = tools.buildAdminTools(requestOf(FULL));
  for (const query of ['منى عميلة', '01019601001', 'MAHADAI01']) {
    const found = await runTool('search_system', { query });
    assert.equal(found.clients[0]?.id, 'ai-c1', query);
  }
  const history = await runTool('client_history', { subscriberId: 'MAHADAI01' });
  assert.equal(history.client.name, 'منى عميلة الاختبار');
  assert.equal(history.payments.length, 4);
  assert.equal(history.payments.find(row => row.amount === 300).instalment, true);
  assert.equal(history.accountActivity[0].action, 'payment_created');
  const noMoney = tools.buildAdminTools(requestOf(as('support', ['ask_ai', 'view_subscribers'])));
  const limited = await noMoney.runTool('client_history', { subscriberId: 'ai-c1' });
  assert.equal(limited.payments.restricted, true, 'a client page without the money');
  assert.match((await runTool('client_history', { subscriberId: 'nobody' })).error, /مش موجود/);
  const foreign = tools.buildAdminTools({ ...requestOf(FULL), tenantId: OTHER });
  assert.match((await foreign.runTool('client_history', { subscriberId: 'ai-c1' })).error, /مش موجود/, 'another institute cannot read this client');
});

test('the business summary keeps certificate money apart', { skip }, async () => {
  const { runTool } = tools.buildAdminTools(requestOf(FULL));
  const summary = await runTool('business_summary', {});
  assert.deepEqual(summary.courseMoney, { payments: 3, egp: 1500 });
  assert.deepEqual(summary.certificateMoney, { payments: 1, egp: 1500 });
});

test('the route runs the whole loop: the model finds Rodina, reads her activity, and answers from the numbers; the calls are audited', { skip }, async () => {
  const { setTenantSetting } = require('../../lib/tenantSettings');
  await setTenantSetting('settings', { adminAiConfig: { provider: 'gemini', apiKey: 'AIzaTESTKEYTESTKEY1234567', model: 'gemini-2.5-flash', systemPrompt: '' } }, { tenantId: T, actorId: 'it' });
  const sent = [];
  global.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    sent.push(body);
    const last = body.contents.at(-1).parts[0];
    let parts;
    if (sent.length === 1) parts = [{ functionCall: { name: 'find_employee', args: { query: 'رودينا' } } }];
    else if (sent.length === 2) {
      const staffId = JSON.parse(last.functionResponse.response.result).employees[0].staffId;
      parts = [{ functionCall: { name: 'employee_activity', args: { staffId } } }];
    } else parts = [{ text: `حجزت ${JSON.parse(last.functionResponse.response.result).sales.bookings.count}` }];
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts } }] }) };
  };
  const layer = router.stack.find(item => item.route?.path === '/api/admin/ai/ask' && item.route.methods.post);
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } };
  const req = { ...requestOf(FULL), params: {}, body: { messages: [{ role: 'user', content: 'رودينا عملت ايه؟' }] } };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff', 'requirePermission', 'aiLimiter'].includes(fn.name) && fn.length <= 3)) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.text, 'حجزت 2');
  assert.deepEqual(res.body.toolsUsed, ['find_employee', 'employee_activity']);
  assert.match(sent[0].systemInstruction.parts[0].text, /مش «أسئلة شخصية»/, 'the assistant is told these are not personal questions');
  assert.equal(sent[0].tools[0].functionDeclarations.length, 8, 'the owner is offered every function (course_sales since 5 Dec 2026)');
  const [[audit]] = await pool.query("SELECT metadata_json FROM audit_logs WHERE tenant_id=? AND action='admin_ai.ask' ORDER BY created_at DESC LIMIT 1", [T]);
  assert.deepEqual((typeof audit.metadata_json === 'string' ? JSON.parse(audit.metadata_json) : audit.metadata_json).tools.map(call => call.name), ['find_employee', 'employee_activity']);
});

test('«أكتر كورس مبيعاً»: each course by name, most money first, the least at the bottom; a certificate is not a course sale (5 Dec 2026)', { skip }, async () => {
  for (const [id, title] of [['ai-co-a', 'دبلومة أ'], ['ai-co-b', 'دبلومة ب']]) {
    await pool.query("INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp) VALUES (?, ?, ?, '', '', '', '', 'GENERAL', 'RECORDED', 1000)", [id, T, title]);
  }
  for (const [id, course, amount, type] of [['ai-s1', 'ai-co-a', 400, 'COURSE'], ['ai-s2', 'ai-co-b', 900, 'COURSE'], ['ai-s3', 'ai-co-a', 5000, 'CERTIFICATE']]) {
    const today = dates.cairoToday();
    await pool.query(
      `INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, is_installment, branch)
       VALUES (?, ?, 'ai-c1', ?, ?, ?, 'EGP', ?, 'كاش', 'paid', ?, 0, 'DAQQI')`, [id, T, course, amount, amount, type, today]);
  }
  const { runTool } = tools.buildAdminTools(requestOf(FULL));
  const sales = await runTool('course_sales', {});
  assert.deepEqual(sales.top.map(item => [item.title, item.egp, item.bookings]), [['دبلومة ب', 900, 1], ['دبلومة أ', 400, 1]]);
  assert.equal(sales.bottom[0].title, 'دبلومة أ');
});
