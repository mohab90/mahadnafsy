'use strict';

// The assistant's daily report (the owner, 3 Dec 2026): «يبعتلي كل يوم تقرير بالاخطاء لو عميل مثلا حجز بسعر غير منطقي عميل غير مصري دخل بسعر مصري شهاده بردو مش بسعرها
// … ايضا يبعتلي تقرير المتاخرات فلوس العملاء سواء اونلاين او دقي».
//
// Read-only. Over the bookings of the last `days` days (yesterday and today by default):
//   - a course or a track booked far from its price: under half the catalogue's, or over twice it (lib/agreedPrice.js agreedPrices — the price every screen reads);
//   - an online client who is not Egyptian (their market, branch, or a phone with another country's code) booked in pounds at the Egyptian price;
//   - a certificate agreed under its price list's figure for its type, currency and nationality (lib/certificatePricing.js), or a non-Egyptian online client's
//     certificate in pounds.
// And what clients owe: the online clients who paid nothing for two months (lib/unpaidClients.js), the Dokki attendees late on their round (lib/dokkiLateCollection.js),
// and the late instalment plans (lib/installmentLate.js).

const { agreedPrices } = require('./agreedPrice');
const { resolveCatalogPrices } = require('./catalogPrice');
const { certificatePrices } = require('./itemMoney');
const { certificatePricing } = require('./certificatePayments');
const { basePriceForCurrency } = require('./certificatePricing');
const { isOnlineBranch } = require('./clientMarket');
const unpaid = require('./unpaidClients');
const { lateClients } = require('./dokkiLateCollection');
const { lateInstalmentSummary } = require('./installmentLate');
const { cairoToday, addDaysToDateOnly } = require('./dates');

const LOW_SHARE = 0.5;
const HIGH_MULTIPLE = 2;
const num = value => Number(value) || 0;
const EGYPT_MOBILE = /^1[0125]\d{8}$/;
const money = value => Math.round(num(value)).toLocaleString('en-US');
const sumEgp = rows => Math.round(rows.reduce((sum, row) => sum + num(row.outstanding), 0));

/** A phone kept in the one shape (lib/phoneNumber.js storedPhone) that is another country's: digits with a country code that is not Egypt's. */
function foreignPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 9 && !EGYPT_MOBILE.test(digits) && !digits.startsWith('20');
}
/** Why an online client reads as not Egyptian, or null. */
function notEgyptianWhy(client) {
  if (!isOnlineBranch(client.branch)) return null;
  if (client.market === 'saudi' || client.market === 'intl') return client.market === 'saudi' ? 'متسجل سعودي' : 'متسجل دولي';
  if (['ONLINE_SAUDI', 'ONLINE_ABROAD'].includes(String(client.branch || '').toUpperCase())) return client.branch === 'ONLINE_SAUDI' ? 'فرعه أونلاين السعودية' : 'فرعه أونلاين دولي';
  if (foreignPhone(client.phone)) return `رقمه مش مصري (+${String(client.phone).replace(/\D/g, '').slice(0, 3)})`;
  return null;
}

/** The bookings of the window that look wrong: [{ kind, clientId, name, code, branch, item, currency, price, catalogue?, listed?, why, staff, day }]. */
async function bookingProblems(db, { tenantId, from, to }) {
  const [rows] = await db.query(
    `SELECT p.id, p.subscriber_id, p.course_id, p.bundle_id, p.certificate_request_id, UPPER(COALESCE(p.payment_type, 'COURSE')) AS type, UPPER(COALESCE(p.currency, 'EGP')) AS currency,
            DATE_FORMAT(p.date, '%Y-%m-%d') AS day, COALESCE(st.name, NULLIF(p.staff_name, ''), '') AS staff,
            s.name, s.client_code, s.branch, s.market, s.phone,
            COALESCE(NULLIF(c.title_ar, ''), c.title, b.title) AS item
       FROM payments p
       JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id AND s.deleted_at IS NULL
       LEFT JOIN staff st ON st.id = p.staff_id AND st.tenant_id = p.tenant_id
       LEFT JOIN courses c ON c.id = p.course_id AND c.tenant_id = p.tenant_id
       LEFT JOIN bundles b ON b.id = p.bundle_id AND b.tenant_id = p.tenant_id
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND COALESCE(NULLIF(p.status, ''), 'paid') IN ('paid', 'pending') AND p.amount > 0
        AND p.date BETWEEN ? AND ?
      ORDER BY p.date, p.created_at`, [tenantId, from, to]);
  const problems = [];
  const seen = new Set();
  const once = (key, problem) => { if (!seen.has(key)) { seen.add(key); problems.push(problem); } };
  const base = row => ({ clientId: row.subscriber_id, name: row.name, code: row.client_code || null, branch: row.branch, currency: row.currency, staff: row.staff || null, day: row.day });

  // Courses and tracks.
  const courses = rows.filter(row => (row.course_id || row.bundle_id) && ['COURSE', 'BUNDLE', 'OTHER'].includes(row.type) && !row.certificate_request_id);
  if (courses.length) {
    const items = courses.map(row => ({ subscriberId: row.subscriber_id, courseId: row.course_id || null, bundleId: row.bundle_id || null, currency: row.currency }));
    const [agreed, catalogue] = await Promise.all([
      agreedPrices(db, { tenantId, items }),
      resolveCatalogPrices(db, { tenantId, entries: items.map(item => ({ type: item.bundleId ? 'bundle' : 'course', itemId: item.bundleId || item.courseId, currency: item.currency })) }),
    ]);
    courses.forEach((row, i) => {
      const key = `${row.subscriber_id}|${row.course_id || ''}|${row.bundle_id || ''}`;
      const price = num(agreed[i]);
      const listed = num(catalogue.get(`${row.bundle_id ? 'bundle' : 'course'}|${row.bundle_id || row.course_id}|${row.currency}`));
      const item = row.item || 'كورس';
      if (price > 0 && listed > 0 && price < listed * LOW_SHARE) {
        once(`low:${key}`, { kind: 'price_low', ...base(row), item, price, catalogue: listed, why: `اتحجز بـ ${money(price)} وسعره ${money(listed)} ${row.currency} (أقل من النص)` });
      } else if (price > 0 && listed > 0 && price > listed * HIGH_MULTIPLE) {
        once(`high:${key}`, { kind: 'price_high', ...base(row), item, price, catalogue: listed, why: `اتحجز بـ ${money(price)} وسعره ${money(listed)} ${row.currency} (أكتر من الضعف)` });
      }
      const foreign = row.currency === 'EGP' ? notEgyptianWhy(row) : null;
      if (foreign) once(`egp:${key}`, { kind: 'foreign_at_egyptian_price', ...base(row), item, price: price || null, why: `${foreign} واتحجز بالجنيه بالسعر المصري` });
    });
  }

  // Certificates.
  const certs = rows.filter(row => row.certificate_request_id || row.type === 'CERTIFICATE');
  const requestIds = [...new Set(certs.map(row => row.certificate_request_id).filter(Boolean).map(String))];
  if (requestIds.length) {
    const [requests] = await db.query(
      `SELECT id, subscriber_id, type, price, currency, nationality FROM certificate_requests WHERE tenant_id = ? AND id IN (?)`, [tenantId, requestIds]);
    const byId = new Map(requests.map(request => [String(request.id), request]));
    const own = await certificatePrices(db, { tenantId, subscriberIds: [...new Set(requests.map(request => request.subscriber_id))] });
    const pricing = await certificatePricing(db, tenantId);
    for (const row of certs) {
      const request = byId.get(String(row.certificate_request_id || ''));
      if (!request) continue;
      const currency = String(request.currency || row.currency || 'EGP').toUpperCase();
      const listed = basePriceForCurrency(pricing, request.type, currency, request.nationality);
      const agreed = num(own.get(String(request.id))) || num(request.price);
      const item = `شهادة ${request.type}`;
      if (listed > 0 && agreed > 0 && agreed < listed - 0.5) {
        once(`cert-low:${request.id}`, { kind: 'certificate_below_price', ...base(row), currency, item, price: agreed, listed, why: `الشهادة متسجلة بـ ${money(agreed)} وسعرها ${money(listed)} ${currency}` });
      }
      const foreign = currency === 'EGP' ? notEgyptianWhy(row) : null;
      if (foreign && String(request.nationality || '').toUpperCase() !== 'NON_EGYPTIAN_EGYPT') {
        once(`cert-egp:${request.id}`, { kind: 'foreign_certificate_in_pounds', ...base(row), currency, item, price: agreed || null, why: `${foreign} والشهادة بالجنيه بالسعر المصري` });
      }
    }
  }
  return problems;
}

/**
 * What clients owe and have not paid: { online: { count, egp, days, top, twoMonths: { count, egp } }, dokki: { count, egp, top }, instalments: { plans, clients, byCurrency } }.
 * Online is the management board's own «المتأخرين» (lib/unpaidClients.js lateClients, LATE_DAYS), with how many of them are past two months: the report said 2,196 /
 * 7.66M (60 days) beside the alert's 2,505 / 8.51M (28 days) with neither window named (17 Dec 2026 live test), so one looked wrong.
 */
async function overdueMoney(db, { tenantId, today }) {
  const [online, dokki, instalments] = await Promise.all([
    unpaid.lateClients(db, { tenantId, today }),
    lateClients(db, { tenantId, branch: 'DAQQI', today }).catch(() => []),
    lateInstalmentSummary(db, { tenantId, today }).catch(() => null),
  ]);
  return {
    online: {
      count: online.length, egp: sumEgp(online), days: unpaid.LATE_DAYS,
      twoMonths: (list => ({ count: list.length, egp: sumEgp(list) }))(online.filter(row => unpaid.silentFor(row, 60))),
      top: online.slice(0, 10).map(row => ({ id: row.id, name: row.name, code: row.code, outstanding: row.outstanding, sinceDays: row.sinceDays, officer: row.officerName })),
    },
    dokki: { count: dokki.length, egp: Math.round(dokki.reduce((sum, row) => sum + num(row.amountDue), 0)), top: dokki.slice(0, 10).map(row => ({ id: row.subscriberId, name: row.name, course: row.course, round: row.roundCode, amountDue: row.amountDue, lectures: row.lecturesSinceLastPayment })) },
    instalments: instalments ? { plans: instalments.count, clients: instalments.clients, byCurrency: instalments.byCurrency } : null,
  };
}

/** The whole report: { from, to, problems, overdue }. */
async function dailyChecks(db, { tenantId, today = cairoToday(), days = 1 } = {}) {
  const from = addDaysToDateOnly(today, -Math.max(0, Number(days) || 0));
  const [problems, overdue] = await Promise.all([bookingProblems(db, { tenantId, from, to: today }), overdueMoney(db, { tenantId, today })]);
  return { from, to: today, problems, overdue };
}

const KIND_TITLE = {
  price_low: 'سعر أقل من النص', price_high: 'سعر أكتر من الضعف', foreign_at_egyptian_price: 'غير مصري بالسعر المصري',
  certificate_below_price: 'شهادة بأقل من سعرها', foreign_certificate_in_pounds: 'شهادة غير مصري بالجنيه',
};

/** The report as one WhatsApp / notification text, in the owner's Egyptian Arabic. */
function composeDailyChecks(report, { link = '' } = {}) {
  const lines = [`🤖 *تقرير المساعد اليومي* — ${report.to}`, ''];
  if (!report.problems.length) lines.push('✅ مفيش حجوزات بأسعار غريبة امبارح والنهارده.');
  else {
    lines.push(`⚠️ *${report.problems.length} حجز محتاج مراجعة:*`);
    for (const problem of report.problems.slice(0, 15)) {
      lines.push(`• ${KIND_TITLE[problem.kind] || problem.kind}: ${problem.name}${problem.code ? ` (${problem.code})` : ''} — ${problem.item}: ${problem.why}${problem.staff ? ` · سجّله ${problem.staff}` : ''}`);
    }
    if (report.problems.length > 15) lines.push(`… و${report.problems.length - 15} كمان في السيستم`);
  }
  const { online, dokki, instalments } = report.overdue;
  lines.push('', '💰 *المتأخرات:*');
  lines.push(`• أونلاين متأخرين (مدفعوش من أكتر من ${online.days || 28} يوم): ${online.count} عميل — عليهم ${money(online.egp)} ج (نفس رقم «المتأخرين» في لوحة الإدارة)`);
  if (online.twoMonths) lines.push(`   منهم ${online.twoMonths.count} عميل بقالهم أكتر من شهرين — ${money(online.twoMonths.egp)} ج`);
  for (const row of online.top.slice(0, 5)) lines.push(`   - ${row.name}${row.code ? ` (${row.code})` : ''}: ${money(row.outstanding)} ج من ${row.sinceDays} يوم${row.officer ? ` · ${row.officer}` : ' · من غير مسئول'}`);
  lines.push(`• الدقي متأخرين على الراوند: ${dokki.count} عميل — عليهم ${money(dokki.egp)} ج`);
  for (const row of dokki.top.slice(0, 5)) lines.push(`   - ${row.name}: ${money(row.amountDue)} ج (${row.lectures} محاضرة من غير دفع · ${row.course})`);
  if (instalments) lines.push(`• أقساط متأخرة: ${instalments.plans} خطة لـ ${instalments.clients} عميل`);
  if (report.leavers?.length) lines.push(...require('./staffLeavers').composeLeavers(report.leavers));
  if (report.parity) lines.push(...require('./figureParity').composeParity(report.parity));
  if (link) lines.push('', link);
  return lines.join('\n');
}

module.exports = { dailyChecks, bookingProblems, overdueMoney, composeDailyChecks, notEgyptianWhy, foreignPhone, KIND_TITLE };
