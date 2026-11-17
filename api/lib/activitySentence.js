'use strict';

/**
 * «سجل النظام: محتاج شرح بالعربي الموظف عمل ايه ولو في تفاصيل اكتبها» (18 Nov 2026, the owner). Each log row becomes a plain Egyptian-Arabic sentence of what
 * the employee did — «ندى سجّلت دفعة 1,500 ج للعميل سارة على كورس الإرشاد» — and the details that came with it as «الحقل: القيمة» pairs in words: the client and the
 * course by NAME (not their ids), the branch and the payment method in Arabic, the amounts with their currency. No request line, no field name and no code is shown.
 *
 * `explainRows` reads the names the page needs in three batched lookups (clients, courses, and the payments a row points at by its path); `sentenceOf` / `factsOf`
 * are pure and take what was looked up.
 */
const { BRANCH_LABELS_AR } = require('../constants/branches');

// The noun a label opens with → what the employee did, said as a past-tense verb (feminine/masculine is not guessed: «سجّل» is read for either).
const VERBS = [
  ['تسجيل', 'سجّل'], ['إضافة', 'أضاف'], ['تعديل', 'عدّل'], ['حذف', 'حذف'], ['حفظ', 'حفظ'], ['نقل', 'نقل'], ['توزيع', 'وزّع'], ['تحويل', 'حوّل'],
  ['مراجعة', 'راجع'], ['تغيير', 'غيّر'], ['إعادة', 'أعاد'], ['اعتماد', 'اعتمد'], ['رفع', 'رفع'], ['تأكيد', 'أكّد'], ['استرجاع', 'استرجع'], ['أرشفة', 'أرشف'],
  ['إنشاء', 'أنشأ'], ['إصدار', 'أصدر'], ['قفل', 'قفل'], ['اختيار', 'اختار'], ['تشغيل', 'شغّل'], ['تعيين', 'عيّن'], ['رد على', 'ردّ على'], ['تواصل', 'تواصل'],
  ['طلب', 'طلب'], ['قرار في', 'اتخذ قرارًا في'], ['إعدادات', 'عدّل إعدادات'], ['رسالة', 'بعت رسالة'],
];

const FIELDS = {
  amount: 'المبلغ', price: 'السعر', name: 'الاسم', phone: 'التليفون', email: 'الإيميل', branch: 'الفرع', reason: 'السبب', note: 'ملاحظة', notes: 'ملاحظات',
  status: 'الحالة', paymentMethod: 'وسيلة الدفع', method: 'وسيلة الدفع', transactionId: 'رقم العملية', title: 'العنوان', source: 'المصدر', role: 'الوظيفة',
  jobTitle: 'المسمى الوظيفي', instructor: 'المحاضر', commissionRate: 'نسبة العمولة', discount: 'الخصم', currency: 'العملة', date: 'التاريخ', expiresAt: 'ينتهي في',
};
const METHODS = { CASH: 'كاش', VODAFONE_CASH: 'فودافون كاش', INSTAPAY: 'انستا باي', BANK_TRANSFER: 'تحويل بنكي', CARD: 'كارت', PAYMOB: 'بطاقة (باي موب)' };
const STATUSES = {
  new: 'جديد', contacted: 'اتكلم معاه', interested: 'مهتم', interested_followup: 'مهتم — محتاج متابعة', no_answer: 'لا يرد', no_answer_wa: 'لا يرد (واتساب)',
  no_answer_nowa: 'لا يرد ومفيش واتس', postpone_month: 'مؤجل شهر', lost: 'خسرناه', not_interested: 'مش مهتم', wrong_number: 'رقم غلط',
  paid: 'مدفوع', pending: 'منتظر', refunded: 'مسترد', failed: 'فشل', new: 'جديد', converted: 'اتحوّل لعميل', active: 'شغال', inactive: 'موقوف' };
const CURRENCY = { EGP: 'ج', SAR: 'ريال', USD: 'دولار' };
const ID_FIELDS = new Set(['subscriberId', 'subscriber_id', 'courseId', 'course_id', 'bundleId', 'id']);
const num = value => Number(value).toLocaleString('en-US');

/** `METHOD /path` first line and the «key: value · key: value» second line of the details the audit middleware wrote. */
function parseDetails(details) {
  const text = String(details || '');
  const lines = text.split('\n');
  const request = /^(GET|POST|PUT|PATCH|DELETE) (\S+)/.exec(lines[0] || '');
  const body = (request ? lines.slice(1) : lines).join(' ').trim();
  const pairs = {};
  if (body) for (const part of body.split(' · ')) {
    const at = part.indexOf(': ');
    if (at > 0) pairs[part.slice(0, at).trim()] = part.slice(at + 2).trim();
  }
  return { method: request?.[1] || null, path: request?.[2] || null, pairs, plain: request || Object.keys(pairs).length ? null : text };
}

/** The ids a path points at: /payments/:id, /subscribers/:id, … */
function pathIds(path) {
  const parts = String(path || '').replace(/^\/api\/(admin|staff)\//, '').split('?')[0].split('/');
  return { area: parts[0] || '', id: parts[1] || null };
}

/**
 * The details as readable pairs: [{ label, value }]. `names` = { subscribers: Map(id → name), courses: Map(id → title) }.
 * A field with no Arabic name is left out (it would show a code); an id is replaced by the name it stands for, or left out when unknown.
 */
function factsOf(parsed, names = {}) {
  const pairs = { ...parsed.pairs };
  const currency = CURRENCY[String(pairs.currency || '').toUpperCase()] || (pairs.currency ? '' : 'ج');
  const facts = [];
  const subscriber = pairs.subscriberId || pairs.subscriber_id;
  if (subscriber && names.subscribers?.get(subscriber)) facts.push({ label: 'العميل', value: names.subscribers.get(subscriber) });
  const course = pairs.courseId || pairs.course_id;
  if (course && names.courses?.get(course)) facts.push({ label: 'الكورس', value: names.courses.get(course) });
  for (const [key, raw] of Object.entries(pairs)) {
    if (ID_FIELDS.has(key) || key === 'currency' || !FIELDS[key] || raw === '' || /عنصر$/.test(raw)) continue;
    let value = raw;
    if (key === 'branch') value = BRANCH_LABELS_AR[raw.toUpperCase().replace(/[-\s]/g, '_')] || null;
    else if (key === 'paymentMethod' || key === 'method') value = METHODS[raw.toUpperCase().replace(/[-\s]/g, '_')] || raw;
    else if (key === 'status') value = STATUSES[raw.toLowerCase()] || raw;
    else if (['amount', 'price'].includes(key) && Number.isFinite(Number(raw))) value = `${num(raw)} ${currency || ''}`.trim();
    if (value === null || /^[A-Z0-9_]{3,}$/.test(String(value)) || /^[a-z]+(_[a-z]+)+$/.test(String(value))) continue; // a code is never shown
    facts.push({ label: FIELDS[key], value: String(value).slice(0, 120) });
  }
  return facts;
}

/** «ندى سجّل دفعة …»: who did what, with the client, the amount and the course when the row says them. */
function sentenceOf({ actorName, label, section }, facts) {
  const who = actorName || 'موظف';
  let text = String(label || '').trim();
  // «تعديل — crm/leads/…»: a label that only knew the request's path says the part of the system instead.
  const PATH_TAIL = /\s—\s[\w\-/.%]+$/;
  if (PATH_TAIL.test(text)) text = `${text.replace(PATH_TAIL, '')}${section && section !== 'عام' ? ` في ${section}` : ''}`;
  if (!text) return who;
  const hit = VERBS.find(([noun]) => text === noun || text.startsWith(`${noun} `));
  const body = hit ? `${hit[1]}${text.slice(hit[0].length)}` : null;
  const by = label => facts.find(fact => fact.label === label)?.value;
  const amount = by('المبلغ') || by('السعر');
  const extras = [
    amount && !text.includes(amount) ? `بمبلغ ${amount}` : null,
    by('العميل') ? `للعميل ${by('العميل')}` : null,
    by('الكورس') ? `على كورس ${by('الكورس')}` : null,
  ].filter(Boolean);
  return `${who} ${body || `— ${text}`}${extras.length ? ` ${extras.join(' ')}` : ''}`.trim();
}

/** Adds `sentence` and `facts` to the rows of one page of the log; `rows` carry { label, details, actorName, entity, action }. */
async function explainRows(db, tenantId, rows) {
  const parsed = rows.map(row => parseDetails(row.details));
  const paymentIds = new Set(); const subscriberIds = new Set(); const courseIds = new Set();
  parsed.forEach(info => {
    const at = pathIds(info.path);
    if (at.area === 'payments' && at.id) paymentIds.add(at.id);
    if (['subscribers', 'subscriber-payments'].includes(at.area) && at.id) subscriberIds.add(at.id);
    for (const key of ['subscriberId', 'subscriber_id']) if (info.pairs[key]) subscriberIds.add(info.pairs[key]);
    for (const key of ['courseId', 'course_id']) if (info.pairs[key]) courseIds.add(info.pairs[key]);
  });
  const paymentRows = paymentIds.size ? (await db.query('SELECT id, subscriber_id, amount, currency, course_id FROM payments WHERE tenant_id=? AND id IN (?)', [tenantId, [...paymentIds]]))[0] : [];
  const payments = new Map(paymentRows.map(row => [row.id, row]));
  paymentRows.forEach(row => { if (row.subscriber_id) subscriberIds.add(row.subscriber_id); if (row.course_id) courseIds.add(row.course_id); });
  const subscriberRows = subscriberIds.size ? (await db.query('SELECT id, name FROM subscribers WHERE tenant_id=? AND id IN (?)', [tenantId, [...subscriberIds]]))[0] : [];
  const courseRows = courseIds.size ? (await db.query("SELECT id, COALESCE(NULLIF(title_ar, ''), title) AS title FROM courses WHERE tenant_id=? AND id IN (?)", [tenantId, [...courseIds]]))[0] : [];
  const names = { subscribers: new Map(subscriberRows.map(row => [row.id, row.name])), courses: new Map(courseRows.map(row => [row.id, row.title])) };

  rows.forEach((row, index) => {
    const info = parsed[index];
    const at = pathIds(info.path);
    // A payment named only by its id in the path: its client, amount and course are read from the payment itself.
    const payment = at.area === 'payments' ? payments.get(at.id) : null;
    if (payment) {
      info.pairs = { subscriberId: payment.subscriber_id, courseId: payment.course_id, ...(info.pairs.amount ? {} : { amount: String(payment.amount) }), currency: payment.currency, ...info.pairs };
    } else if (['subscribers', 'subscriber-payments'].includes(at.area) && at.id && names.subscribers.get(at.id) && !info.pairs.subscriberId) {
      info.pairs = { subscriberId: at.id, ...info.pairs };
    }
    row.facts = factsOf(info, names);
    row.sentence = sentenceOf(row, row.facts);
  });
  return rows;
}

module.exports = { explainRows, factsOf, parseDetails, sentenceOf };
