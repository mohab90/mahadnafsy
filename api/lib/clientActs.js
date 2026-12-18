'use strict';

// Every act on a client goes in the client's history and the activity log (5 Dec 2026, the owner: «مهم جدا جدا يتسجل اي حركه بتحصل علي العميل في سجل النشاط وتتسجل في
// حساب العميل ولو عميل الدقي يتسجل انه أتسكن في روند»). The routes below changed a client without a word in either. One table, read after the answer: a refused or failed
// request writes nothing, and a failure to write the history never fails the act (it is logged). The acts that already write their own line (a payment recorded, a course
// moved, removed or upgraded, a price or a currency changed, a certificate, a complaint) are not here, so nothing is said twice.

const logger = require('./logger').child({ module: 'client-acts' });
const { pool } = require('./db');
const { logClientEvent, actorName } = require('./clientHistory');

const money = (amount, currency) => `${Number(amount || 0).toLocaleString('en-US')} ${currency || 'EGP'}`;
const roundCode = async (tenantId, id) => (await pool.query('SELECT code FROM daqqi_rounds WHERE id = ? AND tenant_id = ? LIMIT 1', [id, tenantId]))[0][0]?.code || id;
const paymentOf = async (tenantId, id) => (await pool.query(
  'SELECT subscriber_id, amount, currency, income_no, status, deleted_at FROM payments WHERE id = ? AND tenant_id = ? LIMIT 1', [id, tenantId]))[0][0] || null;
const paymentName = p => `${money(p.amount, p.currency)}${p.income_no ? ` (إيصال رقم ${p.income_no})` : ''}`;
const FIELDS = { name: 'الاسم', phone: 'الرقم', phone2: 'الرقم التاني', email: 'الإيميل', branch: 'الفرع', status: 'الحالة', clientStatus: 'المرحلة', assignedSalesId: 'السيلز', assignedCsId: 'مسئول التحصيل', notes: 'الملاحظات', nationality: 'الجنسية', nameEn: 'الاسم بالإنجليزي' };
// A client who leaves a round after sitting lectures: how many, and that their attendance stays on that round (lib/daqqiDeparture.js).
const sat = (body, which = '') => (Number(body?.attended) > 0 ? ` بعد ${Number(body.attended)} محاضرة — حضوره فاضل متسجل في الروند${which ? ` ${which}` : ''}` : '');
const CONTACT = { call: 'مكالمة', whatsapp: 'واتساب', email: 'إيميل', meeting: 'مقابلة', note: 'ملاحظة', payment_followup: 'متابعة دفع' };

// [method, path, (req, body, match) => { subscriberId, action, label } | null]
const ACTS = [
  ['POST', /^\/api\/admin\/daqqi-rounds\/([^/]+)\/attendees$/, async (req, body) => (body?.ok && !body.alreadyBooked
    ? { subscriberId: req.body?.subscriberId, action: 'dokki_seated', label: `اتسكّن في روند ${body.code || await roundCode(req.tenantId, body.roundId)}` } : null)],
  ['DELETE', /^\/api\/admin\/daqqi-rounds\/([^/]+)\/attendees\/([^/]+)$/, async (req, body, m) => (
    { subscriberId: decodeURIComponent(m[2]), action: 'dokki_unseated', label: `اتشال من روند ${await roundCode(req.tenantId, decodeURIComponent(m[1]))}${sat(body)}${body?.reason ? ` — ${String(body.reason).slice(0, 200)}` : ''}` })],
  ['POST', /^\/api\/admin\/daqqi-rounds\/transfer-attendee$/, async (req, body) => ({
    subscriberId: req.body?.subscriberId, action: 'dokki_moved',
    label: `اتنقل من روند ${await roundCode(req.tenantId, req.body?.fromRoundId)} لروند ${await roundCode(req.tenantId, req.body?.toRoundId)}${sat(body, 'القديم')}` })],
  ['PATCH', /^\/api\/admin\/payments\/([^/]+)$/, async (req, body, m) => {
    const p = await paymentOf(req.tenantId, m[1]);
    return p && { subscriberId: p.subscriber_id, action: 'payment_corrected', label: `تعديل دفعة: ${paymentName(p)}${body?.mode === 'void' ? ' — اتلغت' : ''}` };
  }],
  ['DELETE', /^\/api\/admin\/payments\/([^/]+)$/, async (req, _body, m) => {
    const p = await paymentOf(req.tenantId, m[1]);
    return p && { subscriberId: p.subscriber_id, action: 'payment_deleted', label: `مسح دفعة: ${paymentName(p)}` };
  }],
  ['PATCH', /^\/api\/admin\/payments\/([^/]+)\/status$/, async (req, _body, m) => {
    const p = await paymentOf(req.tenantId, m[1]);
    const word = { paid: 'اتعتمدت', rejected: 'اترفضت', failed: 'اترفضت', refunded: 'اتردت', pending: 'رجعت للمراجعة' }[String(req.body?.status || '').toLowerCase()] || `بقت ${req.body?.status}`;
    return p && { subscriberId: p.subscriber_id, action: 'payment_status', label: `دفعة ${paymentName(p)} ${word}` };
  }],
  ['PATCH', /^\/api\/admin\/payment-proofs\/([^/]+)$/, async (req, _body, m) => {
    const [[proof]] = await pool.query('SELECT subscriber_id, amount, currency, status FROM payment_proofs WHERE id = ? AND tenant_id = ? LIMIT 1', [m[1], req.tenantId]);
    return proof && { subscriberId: proof.subscriber_id, action: 'payment_proof', label: `إيصال تحويل ${money(proof.amount, proof.currency)}: ${String(proof.status).toUpperCase() === 'APPROVED' ? 'اتقبل' : String(proof.status).toUpperCase() === 'REJECTED' ? 'اترفض' : proof.status}` };
  }],
  ['POST', /^\/api\/admin\/orders\/([^/]+)\/confirm-payment$/, async (req, _body, m) => {
    const [[order]] = await pool.query('SELECT subscriber_id, item_title, amount, currency FROM orders WHERE id = ? AND tenant_id = ? LIMIT 1', [m[1], req.tenantId]);
    return order?.subscriber_id && { subscriberId: order.subscriber_id, action: 'order_confirmed', label: `اتأكد طلب الموقع «${order.item_title || ''}» ${money(order.amount, order.currency)}` };
  }],
  ['POST', /^\/api\/admin\/subscribers\/([^/]+)\/course-access$/, async (_req, _body, m) => ({ subscriberId: decodeURIComponent(m[1]), action: 'course_access', label: 'اتعدلت صلاحية الكورسات' })],
  ['PUT', /^\/api\/admin\/subscribers\/([^/]+)\/course-access\/([^/]+)$/, async (_req, _body, m) => ({ subscriberId: decodeURIComponent(m[1]), action: 'course_access', label: 'اتعدلت مدة أو صلاحية كورس' })],
  ['POST', /^\/api\/admin\/subscribers\/([^/]+)\/installment-plans$/, async (_req, _body, m) => ({ subscriberId: decodeURIComponent(m[1]), action: 'plan_created', label: 'اتعملت خطة أقساط' })],
  ['POST', /^\/api\/admin\/installment-plans\/([^/]+)\/entries\/(\d+)\/pay$/, async (req, _body, m) => {
    const [[plan]] = await pool.query('SELECT subscriber_id FROM installment_plans WHERE id = ? AND tenant_id = ? LIMIT 1', [m[1], req.tenantId]);
    return plan && { subscriberId: plan.subscriber_id, action: 'plan_paid', label: `اتدفع القسط رقم ${Number(m[2]) + 1}` };
  }],
  ['DELETE', /^\/api\/admin\/installment-plans\/([^/]+)(\/entries\/(\d+))?$/, async (req, _body, m) => {
    const [[plan]] = await pool.query('SELECT subscriber_id FROM installment_plans WHERE id = ? AND tenant_id = ? LIMIT 1', [m[1], req.tenantId]);
    return plan && { subscriberId: plan.subscriber_id, action: 'plan_deleted', label: m[3] ? `اتمسح القسط رقم ${Number(m[3]) + 1}` : 'اتمسحت خطة الأقساط' };
  }],
  ['POST', /^\/api\/admin\/subscribers$/, async req => {
    const sent = Array.isArray(req.body?.changedFields) ? req.body.changedFields : Object.keys(req.body || {});
    const fields = sent.filter(key => FIELDS[key]).map(key => FIELDS[key]);
    return req.body?.id && fields.length ? { subscriberId: req.body.id, action: 'client_saved', label: `حفظ بيانات العميل: ${fields.join('، ')}` } : null;
  }],
  ['POST', /^\/api\/staff\/subscribers\/([^/]+)\/communications$/, async (req, _body, m) => ({
    subscriberId: decodeURIComponent(m[1]), action: 'contact', label: `تواصل (${CONTACT[String(req.body?.type || '').toLowerCase()] || req.body?.type || 'تواصل'})${req.body?.notes ? `: ${String(req.body.notes).slice(0, 300)}` : ''}` })],
  ['PUT', /^\/api\/admin\/subscribers\/([^/]+)\/credentials$/, async (_req, _body, m) => ({ subscriberId: decodeURIComponent(m[1]), action: 'credentials', label: 'اتعدل إيميل أو باسورد دخول الموقع' })],
];

/** Express middleware: after a successful answer to one of ACTS, a line in the client's history with who did it. */
function recordClientActs(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  let match = null; let describe = null;
  for (const [method, pattern, fn] of ACTS) {
    if (method !== req.method) continue;
    match = pattern.exec(path);
    if (match) { describe = fn; break; }
  }
  if (!describe) return next();
  let body;
  const json = res.json.bind(res);
  res.json = value => { body = value; return json(value); };
  res.on('finish', () => {
    if (res.statusCode >= 400 || !req.tenantId) return;
    Promise.resolve(describe(req, body, match))
      .then(act => (act?.subscriberId ? logClientEvent(pool, { tenantId: req.tenantId, subscriberId: String(act.subscriberId), action: act.action, label: act.label, actor: actorName(req) }) : null))
      .catch(error => logger.warn('[client-acts] not recorded', { path, error: error.message }));
  });
  return next();
}

module.exports = { ACTS, recordClientActs };
