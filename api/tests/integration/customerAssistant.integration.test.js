'use strict';
/**
 * «مساعد خدمة العملاء» (15 Nov 2026, the owner), on a real MariaDB with the provider faked at fetch: anyone is answered from the catalogue at their own site version's price, the schedule, how to
 * book and the policies; a signed-in client gets their own account and nobody else's, whatever the model asks for; when the assistant cannot answer it hands the conversation to people (a lead
 * for a visitor with a number, a ticket for a client with a problem, the WhatsApp number when there is neither); the route is limited per address and every exchange is logged. Through real HTTP.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-custai-it';
let pool; let tools; let server; let base; let dates; let setTenantSetting;
const realFetch = global.fetch;

async function clean() {
  for (const table of ['activity_logs', 'ticket_replies', 'support_tickets', 'lead_timeline', 'leads', 'payments', 'enrollments', 'daqqi_rounds', 'courses', 'subscribers', 'users', 'tenant_settings']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  dates = require('../../lib/dates');
  tools = require('../../lib/customerAiTools');
  ({ setTenantSetting } = require('../../lib/tenantSettings'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query(
    `INSERT INTO courses (id, tenant_id, title, title_ar, description, short_description, instructor, thumbnail, category, type, price_egp, price_sar, price_usd, is_published, duration, level) VALUES
       ('ca-c1', ?, 'CBT', 'العلاج المعرفي السلوكي', 'دبلومة شاملة في العلاج المعرفي', 'دبلومة CBT', 'د. محاضر', '', 'GENERAL', 'LIVE', 3000, 600, 150, 1, '8 أسابيع', 'متوسط'),
       ('ca-c2', ?, 'Draft', 'كورس مش منشور', '', '', 'د. محاضر', '', 'GENERAL', 'RECORDED', 999, 99, 9, 0, '', '')`, [T, T]);
  await pool.query(
    `INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, instructor_name, reception_name, day_of_week, start_date, time_slot, status, branch)
     VALUES ('ca-r1', ?, 'CA-1', 'ca-c1', 'د. محاضر', 'استقبال', 'SATURDAY', ?, 'EVENING', 'NEW', 'DAQQI')`, [T, `${dates.addDaysToDateOnly(dates.cairoToday(), 10)} 10:00:00`]);
  await pool.query(
    `INSERT INTO subscribers (id, tenant_id, name, phone, email, branch, branch_id, firebase_uid) VALUES
       ('ca-s1', ?, 'منى الأولى', '1019700001', 'mona-ca@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 'ca-user-1'),
       ('ca-s2', ?, 'سلمى التانية', '1019700002', 'salma-ca@example.test', 'ONLINE_EGYPT', 'branch-online-egypt', 'ca-user-2')`, [T, T]);
  await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES (UUID(), ?, 'ca-s1', 'ca-c1', 'active', 'full', NOW()), (UUID(), ?, 'ca-s2', 'ca-c1', 'active', 'full', NOW())", [T, T]);
  const pay = (id, sub, amount, item) => pool.query(
    "INSERT INTO payments (id, tenant_id, subscriber_id, course_id, amount, amount_egp, currency, payment_type, payment_method, status, date, item_title) VALUES (?, ?, ?, 'ca-c1', ?, ?, 'EGP', 'COURSE', 'كاش', 'paid', CURDATE(), ?)", [id, T, sub, amount, amount, item]);
  await pay('ca-p1', 'ca-s1', 1000, 'دفعة منى'); await pay('ca-p2', 'ca-s2', 2222, 'دفعة سلمى السرية');
  await setTenantSetting('content', { 'footer.whatsapp': '201000000000', 'terms.s3.title': '3. سياسة الاسترجاع', 'terms.s3.item1': 'يمكن استرداد الرسوم خلال 14 يوم بشرط عدم مشاهدة أكثر من 20% من المحتوى.' }, { tenantId: T, actorId: 'it' });
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.tenantId = T; next(); });
  app.use('/api/customer-assistant', require('../../routes/customer-assistant'));
  app.use(require('../../routes/public-pricing'));
  app.use(require('../../routes/public'));
  app.use(require('../../routes/support'));
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise(resolve => server.close(resolve));
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

const as = (subscriber, currency = 'EGP') => tools.buildCustomerTools({ tenantId: T, currency, branch: 'ONLINE_EGYPT', subscriber, email: subscriber?.email || null });
const mona = { id: 'ca-s1', name: 'منى الأولى', email: 'mona-ca@example.test', phone: '1019700001' };

test('a visitor sees the published courses at their own price, the schedule and the policies — and is not offered an account', { skip }, async () => {
  const sar = as(null, 'SAR');
  assert.deepEqual(sar.tools.map(tool => tool.name), ['list_courses', 'course_details', 'upcoming_schedule', 'how_to_book_and_pay', 'policies', 'contact_human']);
  const courses = await sar.runTool('list_courses', {});
  assert.deepEqual(courses.courses.map(course => course.title), ['العلاج المعرفي السلوكي'], 'the unpublished one is not offered');
  assert.equal(courses.courses[0].price.amount, 600);
  assert.equal(courses.courses[0].price.currency, 'SAR');
  assert.equal((await as(null, 'USD').runTool('list_courses', { query: 'CBT' })).courses[0].price.amount, 150);
  const details = await sar.runTool('course_details', { courseId: 'ca-c1' });
  assert.equal(details.inPersonRounds[0].day, 'السبت');
  assert.match((await sar.runTool('course_details', { courseId: 'ca-c2' })).error, /مش موجود/);
  const schedule = await sar.runTool('upcoming_schedule', {});
  assert.equal(schedule.rounds[0].course, 'العلاج المعرفي السلوكي');
  const policy = await sar.runTool('policies', { topic: 'refund' });
  assert.match(policy.policyText, /14 يوم/);
  assert.equal((await sar.runTool('how_to_book_and_pay', {})).whatsapp, '201000000000');
  assert.match((await sar.runTool('my_account', {})).error, /مش مسجّل/);
});

test('a signed-in client reads their own account and nobody else\'s, whatever the model asks for', { skip }, async () => {
  const own = as(mona);
  assert.ok(own.tools.some(tool => tool.name === 'my_account'));
  const account = await own.runTool('my_account', { subscriberId: 'ca-s2', phone: '1019700002', email: 'salma-ca@example.test' });
  assert.equal(account.name, 'منى الأولى');
  assert.deepEqual(account.payments.map(row => row.item), ['دفعة منى']);
  assert.ok(!JSON.stringify(account).includes('سلمى') && !JSON.stringify(account).includes('2222'), 'nothing of the other client');
  assert.equal(account.courses[0].course, 'العلاج المعرفي السلوكي');
});

test('the price the assistant gives is the price the site shows, in each site version, with the marketing discount applied', { skip }, async () => {
  const { cacheInvalidate } = require('../../lib/db');
  await setTenantSetting('discounts', [{ id: 'd1', active: true, type: 'course', targetId: 'ca-c1', discountPercent: 10, label: 'خصم' }], { tenantId: T, actorId: 'it' });
  cacheInvalidate(`public-prices:${T}`);
  const shown = await (await realFetch(`${base}/api/public/prices`)).json();
  const listed = await (await realFetch(`${base}/api/courses`)).json();
  const course = (Array.isArray(listed) ? listed : listed.courses || listed.items || []).find(row => row.id === 'ca-c1');
  assert.ok(course, 'GET /api/courses lists the course');
  for (const currency of ['EGP', 'SAR', 'USD']) {
    const mine = (await as(null, currency).runTool('list_courses', {})).courses[0].price;
    const site = shown.items['course:ca-c1'][currency];
    assert.equal(mine.amount, site.price, `${currency}: what the site shows`);
    assert.ok(site.price < site.base, 'a discount is running');
    assert.equal(mine.before, site.base, `${currency}: the price before the discount`);
    assert.equal(Number(course.price?.[currency]), site.base, `${currency}: /api/courses carries the same base`);
    assert.equal((await as(null, currency).runTool('course_details', { courseId: 'ca-c1' })).price.amount, site.price);
  }
  assert.equal((await as(null, 'EGP').runTool('list_courses', {})).courses[0].price.amount, 2700);
  await setTenantSetting('discounts', [], { tenantId: T, actorId: 'it' });
  cacheInvalidate(`public-prices:${T}`);
});

test('hand-off: a visitor with a number becomes a lead, one without is asked for it, a client with a problem gets a ticket, and it happens twice at most', { skip }, async () => {
  const visitor = as(null);
  const noNumber = await visitor.runTool('contact_human', { topic: 'sales', summary: 'عايز أحجز' });
  assert.equal(noNumber.needsPhone, true);
  assert.equal(noNumber.whatsapp, '201000000000');
  assert.equal(Number((await pool.query("SELECT COUNT(*) n FROM leads WHERE tenant_id=? AND source='ai_assistant'", [T]))[0][0].n), 0);
  const lead = await visitor.runTool('contact_human', { topic: 'sales', summary: 'عايز أحجز دبلومة CBT', phone: '01019709999', name: 'زائر' });
  assert.equal(lead.done, true);
  assert.equal(lead.kind, 'lead');
  const [leads] = await pool.query("SELECT name, source FROM leads WHERE tenant_id=? AND source='ai_assistant'", [T]);
  assert.equal(leads.length, 1);

  const client = as(mona);
  const ticket = await client.runTool('contact_human', { topic: 'support', summary: 'الفيديو مش بيشتغل' });
  assert.equal(ticket.kind, 'ticket');
  const [[row]] = await pool.query('SELECT subscriber_id, channel FROM support_tickets WHERE tenant_id=? AND id=?', [T, ticket.ticketId]);
  assert.deepEqual([row.subscriber_id, row.channel], ['ca-s1', 'ai_assistant']);
  assert.equal((await client.runTool('contact_human', { topic: 'sales', summary: 'تاني', phone: '01019708888' })).kind, 'lead');
  assert.equal((await client.runTool('contact_human', { topic: 'sales', summary: 'تالت', phone: '01019707777' })).done, false, 'two hand-offs per conversation');
});

test('through HTTP: the model asks for the catalogue and answers from it; the exchange is logged; with no AI configured the visitor gets the WhatsApp number', { skip }, async () => {
  const post = (body, headers = {}) => realFetch(`${base}/api/customer-assistant/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const ask = { messages: [{ role: 'user', content: 'كام سعر دبلومة CBT؟' }] };

  const none = await post(ask);
  const noneBody = await none.json();
  assert.equal(none.status, 200);
  assert.equal(noneBody.source, 'fallback');
  assert.match(noneBody.reply, /wa\.me\/201000000000/);

  await setTenantSetting('settings', { aiAgentConfig: { enabled: true, provider: 'gemini', apiKey: 'AIzaTESTKEYTESTKEY1234567', model: 'gemini-2.5-flash', systemPrompt: '' } }, { tenantId: T, actorId: 'it' });
  const seen = [];
  global.fetch = async (url, options) => {
    if (String(url).startsWith(base)) return realFetch(url, options);
    const body = JSON.parse(options.body);
    seen.push(body);
    const last = body.contents.at(-1).parts[0];
    const parts = seen.length === 1
      ? [{ functionCall: { name: 'list_courses', args: { query: 'CBT' } } }]
      : [{ text: `السعر ${JSON.parse(last.functionResponse.response.result).courses[0].price.text}` }];
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts } }] }) };
  };
  const answered = await post(ask, { 'x-forwarded-for': '203.0.113.9' });
  const answeredBody = await answered.json();
  assert.equal(answered.status, 200, JSON.stringify(answeredBody));
  assert.equal(answeredBody.source, 'ai');
  assert.match(answeredBody.reply, /^السعر 3,000 جنيه$/);
  assert.match(seen[0].systemInstruction.parts[0].text, /ممنوع تمامًا/);
  assert.equal(seen[0].tools[0].functionDeclarations.some(tool => tool.name === 'my_account'), false, 'a visitor is not offered an account');
  await new Promise(resolve => setTimeout(resolve, 200));
  const [logs] = await pool.query("SELECT label, actor, details FROM activity_logs WHERE tenant_id=? AND action='customer_ai_chat' ORDER BY at DESC", [T]);
  assert.ok(logs.length >= 2);
  const parsed = logs.map(row => ({ ...row, details: typeof row.details === 'string' ? JSON.parse(row.details) : row.details }));
  const mine = parsed.find(row => row.details.source === 'ai');
  assert.deepEqual(mine.details.tools, ['list_courses']);
  assert.match(mine.actor, /^visitor:/);
  assert.ok(parsed.some(row => row.details.source === 'fallback'), 'the unanswered one is logged too');
});

test('through HTTP, signed in: the model is offered the account and reads only that client\'s', { skip }, async () => {
  const { signAccessToken } = require('../../lib/token');
  await pool.query("INSERT INTO users (id, tenant_id, email, phone, password_hash, name, role, is_active, session_version, active_session_id) VALUES ('ca-user-1', ?, 'mona-ca@example.test', NULL, 'x', 'منى', 'user', 1, 1, 'sid-ca')", [T]);
  const token = signAccessToken({ uid: 'ca-user-1', email: 'mona-ca@example.test', tenantId: T, sessionVersion: 1, sessionId: 'sid-ca', isStaff: false });
  const seen = [];
  global.fetch = async (url, options) => {
    if (String(url).startsWith(base)) return realFetch(url, options);
    const body = JSON.parse(options.body);
    seen.push(body);
    const last = body.contents.at(-1).parts[0];
    const parts = seen.length === 1
      ? [{ functionCall: { name: 'my_account', args: { subscriberId: 'ca-s2' } } }]
      : [{ text: last.functionResponse.response.result }];
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts } }] }) };
  };
  const response = await realFetch(`${base}/api/customer-assistant/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-forwarded-for': '203.0.113.50' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'ايه مدفوعاتي؟' }] }),
  });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.ok(seen[0].tools[0].functionDeclarations.some(tool => tool.name === 'my_account'), 'a signed-in client is offered their account');
  assert.match(body.reply, /دفعة منى/);
  assert.ok(!body.reply.includes('سلمى') && !body.reply.includes('2222'), 'the other client is not reachable even when the model names her');
  assert.match(seen[0].systemInstruction.parts[0].text, /العميل مسجّل دخول/);
});

test('through HTTP, after the «استفسر الآن» form: the assistant knows the visitor, answers the question he sent, and a forged token gives it nothing', { skip }, async () => {
  const sent = await realFetch(`${base}/api/public/enquiry`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.61' },
    body: JSON.stringify({ name: 'هبة الزائرة', phone: '01019705555', email: '', message: 'كام سعر دبلومة CBT وإمتى بتبدأ؟', department: 'sales' }),
  });
  const form = await sent.json();
  assert.equal(sent.status, 200, JSON.stringify(form));
  assert.ok(form.token, 'the form hands back the token of the enquiry');

  const seen = [];
  global.fetch = async (url, options) => {
    if (String(url).startsWith(base)) return realFetch(url, options);
    const body = JSON.parse(options.body);
    seen.push(body);
    const last = body.contents.at(-1).parts[0];
    const parts = seen.length === 1
      ? [{ functionCall: { name: 'list_courses', args: { query: 'CBT' } } }]
      : [{ text: `أهلًا يا هبة — ${JSON.parse(last.functionResponse.response.result).courses[0].price.text}` }];
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts } }] }) };
  };
  const chat = (body, ip) => realFetch(`${base}/api/customer-assistant/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) });
  const question = [{ role: 'user', content: 'كام سعر دبلومة CBT وإمتى بتبدأ؟' }];

  const answered = await chat({ messages: question, enquiryToken: form.token }, '203.0.113.62');
  const body = await answered.json();
  assert.equal(answered.status, 200, JSON.stringify(body));
  assert.equal(body.source, 'ai');
  assert.match(body.reply, /^أهلًا يا هبة — 3,000 جنيه$/);
  const system = seen[0].systemInstruction.parts[0].text;
  assert.match(system, /اسمه «هبة الزائرة»/, 'the assistant is told his name');
  assert.match(system, /كام سعر دبلومة CBT/, 'and the question he sent');
  assert.equal(seen[0].tools[0].functionDeclarations.some(tool => tool.name === 'my_account'), false, 'he is still a visitor: no account');

  // The number he wrote reaches a hand-off without asking him again.
  const known = tools.buildCustomerTools({ tenantId: T, currency: 'EGP', branch: 'ONLINE_EGYPT', subscriber: null, visitor: { name: 'هبة الزائرة', phone: '01019705555' } });
  assert.equal((await known.runTool('contact_human', { topic: 'sales', summary: 'عايزة تفاصيل أكتر' })).kind, 'lead');
  const [[handed]] = await pool.query("SELECT name FROM leads WHERE tenant_id=? AND source='ai_assistant' AND name=?", [T, 'هبة الزائرة']);
  assert.ok(handed, 'the lead carries the name from the form');

  seen.length = 0;
  const forged = await chat({ messages: question, enquiryToken: `${form.token.split('.')[0]}.${'0'.repeat(32)}` }, '203.0.113.63');
  assert.equal(forged.status, 200);
  assert.ok(!seen[0].systemInstruction.parts[0].text.includes('هبة الزائرة'), 'a token that is not ours tells the assistant nothing');
  const [logs] = await pool.query("SELECT details FROM activity_logs WHERE tenant_id=? AND action='customer_ai_chat' AND details LIKE '%enquiryTicket%'", [T]);
  assert.equal(logs.length, 1, 'only the exchange that came with a real token is tied to the enquiry');
});

test('the route is limited per address, and a message that is not a question is refused', { skip }, async () => {
  const post = body => realFetch(`${base}/api/customer-assistant/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.77' }, body: JSON.stringify(body) });
  assert.equal((await post({ messages: [] })).status, 400);
  assert.equal((await post({ messages: [{ role: 'assistant', content: 'أهلا' }] })).status, 400);
  const statuses = [];
  for (let i = 0; i < 10; i += 1) statuses.push((await post({ messages: [] })).status);
  assert.ok(statuses.includes(429), `a burst from one address is stopped: ${statuses.join(',')}`);
});

test('F11: «كورساتي» reads every course a client holds, not the first thirty', { skip }, async () => {
  for (let index = 0; index < 40; index += 1) {
    await pool.query(
      `INSERT INTO courses (id, tenant_id, title, title_ar, description, short_description, instructor, thumbnail, category, type, price_egp, is_published, duration, level)
       VALUES (?, ?, ?, ?, '', '', 'د. محاضر', '', 'GENERAL', 'RECORDED', 100, 1, '', '')`, [`ca-bulk-${index}`, T, `Bulk ${index}`, `كورس ${index}`]);
    await pool.query("INSERT INTO enrollments (id, tenant_id, subscriber_id, course_id, status, access_type, enrolled_at) VALUES (UUID(), ?, 'ca-s1', ?, 'active', 'full', NOW())", [T, `ca-bulk-${index}`]);
  }
  const account = await as(mona).runTool('my_account', {});
  assert.equal(account.courses.length, 41, 'the 40 and the one they had');
  assert.equal(account.coursesCount, 41);
});
