'use strict';
const logger = require('../lib/logger');
const { isEnglish } = require('../lib/certificateEnglish');
const { hasPaidForBundle, hasPaidForCourse } = require('../lib/coursePaid');
const { recordIssuedInstituteCertificate } = require('../lib/instituteCertificates');
const express = require('express');
const router  = express.Router();

const { pool, cached } = require('../lib/db');
const { itemBalances } = require('../lib/agreedPrice');
const { resolveSubscriberRow } = require('../lib/subscriberIdentity');
const { parseLimit } = require('../lib/helpers');
const { publishRealtimeEvent } = require('../lib/realtime');
const { getTenantSetting } = require('../lib/tenantSettings');
const { basePriceForCurrency, certificateDue, certificateSource, certificateTypeCodes, resolveCertificatePrice } = require('../lib/certificatePricing');
const { certificatePrices } = require('../lib/itemMoney');
const { courseShareFor } = require('../lib/certificateCourseShare');
const { typeIsPriced, UNPRICED_TYPE_MESSAGE, certificateFeeCovered, certificateFeeLeft, certificateNameOf, certificatePrice, dokkiForeignPrice, freezeDokkiPrice, setCertificatePrice, setCertificatePriorPaid, syncCertificateRequest } = require('../lib/certificatePayments');
const { trackOfCourse, trackRequestOf } = require('../lib/trackCertificates');
const { withFreshCode } = require('../lib/certificateCodes');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { isString, isOneOf, validateBody } = require('../middleware/validate');
const { resolveClientContext } = require('../lib/clientContext');
const { assertBranchCurrency, isPoundsOnly } = require('../lib/branchCurrency');
const { ANOTHER_REPS, isCertificateDataRep, repMayWrite, requireCertificateDataWriter } = require('../lib/certificateDataAccess');
const { actorName, logClientEvent } = require('../lib/clientHistory');
const { sanitize } = require('../lib/helpers');
const { checkArabicName, checkEnglishName, checkNationalId } = require('../lib/bookingIdentity');
const { dateOnlyInTimeZone, cairoToday } = require('../lib/dates');
const { DATES_JOIN, ITEM_ID_SQL, ITEM_JOINS, ITEM_NAME_SQL, NEEDS_DATA, PENDING_SQL, PRIOR_PAID_SQL, datesOfItem, itemOfCertificate, itemOfRequest, missingCertificateData, setClientCertificateName, setClientNationalId, setItemDates } = require('../lib/certificateData');
const { setClientEnglishName } = require('../lib/clientEnglishName');
const { logFinancialAudit } = require('../lib/finance');
const { writeAuditEvent } = require('../lib/auditTrail');
const { checkCertificateRequestDetails } = require('../lib/certificateRequestDetails');
const { EGYPT_GOVERNORATES } = require('../lib/egyptGovernorates');
const { checkAddress, checkShipping } = require('../lib/certificateShipping');
const { shippingTypeLabel, SHEET_COLUMNS, sheetLines } = require('../lib/shipmentSheetRows');
const { fillAutoEnglishNamesSoon, nameSource } = require('../lib/englishNameAuto');
const { recordStatusChange, lastChanges, statusHistory, lastContacts } = require('../lib/certificateStatusChanges');
// A date the certificate states, as YYYY-MM-DD in Cairo, or null.
const dayOf = value => (value ? dateOnlyInTimeZone(new Date(value)) : null);

const CERT_STATUSES = ['PENDING','PRICED','PAID','IN_PROGRESS','NOT_SENT','ISSUED','IN_WAREHOUSE','SHIPPED','AT_BRANCH','DELIVERED','RETURNED'];
// The names the screen shows (8 Oct 2026), used in the client's history too.
const STATUS_AR = {
  PENDING: 'في انتظار تأكيد الدفعة', PRICED: 'في انتظار تأكيد الدفعة', PAID: 'تحت المراجعة', IN_PROGRESS: 'في الجهة المسئولة',
  NOT_SENT: 'تحت المراجعة', ISSUED: 'موجودة في الشركة', IN_WAREHOUSE: 'في المخزن', SHIPPED: 'في الشحن',
  AT_BRANCH: 'في الفرع', DELIVERED: 'العميل استلم', RETURNED: 'مرتجع',
};
// A request's type is any code «تسعير الشهادات» lists (certificateTypeCodes).
const loadPricing = async tenantId => {
  const content = await getTenantSetting('content', { tenantId, fallback: {} });
  try { return JSON.parse(content.extra_cert_pricing || '{}') || {}; } catch { return {}; }
};
const CERT_NATS  = ['EGYPTIAN','NON_EGYPTIAN_EGYPT','SAUDI_RESIDENT','INTERNATIONAL'];
// The statuses before the work starts, and the ones that start it (or come after): moving from the first to the second needs the course 90% paid.
const PRE_START_STATUSES = new Set(['PENDING', 'PRICED', 'PAID', 'NOT_SENT']);
const STARTS_THE_WORK = new Set(['IN_PROGRESS', 'ISSUED', 'IN_WAREHOUSE', 'SHIPPED', 'AT_BRANCH', 'DELIVERED', 'RETURNED']);
const POST_PAYMENT_STATUSES = new Set(['PAID','IN_PROGRESS','NOT_SENT','ISSUED','IN_WAREHOUSE','SHIPPED','AT_BRANCH','DELIVERED','RETURNED']);
// «الحالات هتكون كالاتي فقط: في انتظار تأكيد الدفعه، تحت المراجعه، في الجهه
// المسئوله، موجودة في الشركة، في الفرع، اتشحنت، العميل استلم، مرتجع … ويبقي للكل
// يقدر يعمل تغير حالة الشهاده» (8 Oct 2026). Unpaid (PENDING / PRICED) is «في
// انتظار تأكيد الدفعة» and leaves it only paid in full; once paid, the desk moves
// it freely between the seven. NOT_SENT is offered no more.
// 29 Nov 2026, the owner: «موجودة في الشركة» and «في الفرع» are gone («الغيهم اصلا») — the desk moves a paid certificate with five buttons: في الجهة، في المخزن، في الشحن،
// العميل استلم، مرتجع. A request still in one of the two (none on 29 Nov) can leave it, never go into it.
const PAID_STAGES = ['PAID', 'IN_PROGRESS', 'IN_WAREHOUSE', 'SHIPPED', 'DELIVERED', 'RETURNED'];
const { OLD_CERTIFICATES_BEFORE, RETIRED_STAGES, CERT_TABS, certificateTabCounts } = require('../lib/certificateTabs');
const CERT_TRANSITIONS = new Map([
  ['PENDING', new Set(['PRICED', ...PAID_STAGES])],
  ['PRICED', new Set(PAID_STAGES)],
  ['NOT_SENT', new Set(PAID_STAGES)],
  ...PAID_STAGES.map(stage => [stage, new Set(PAID_STAGES.filter(other => other !== stage))]),
  ...RETIRED_STAGES.map(stage => [stage, new Set(PAID_STAGES)]),
]);

// Deleting and editing a certificate are the managers' («عند المديرين اقدر امسح
// شهاده واقدر اعدل شهاده»); changing its status is the desk's.
const CERT_MANAGERS = new Set(['admin', 'manager', 'online_manager', 'daqqi_manager', 'tagamoa_manager', 'sales_collection_manager']);
// The price list's figure for a request's type in its currency (as the payment dialog reads it).
const systemPriceOfRow = (pricing, row) => basePriceForCurrency(pricing, row.type, row.currency || 'EGP', row.nationality) || 0;
// The two types a request may be opened for with no price on the list: «أخرى» (named on the request, priced on it) and the institute's own certificate.
const OPEN_UNPRICED_TYPES = new Set(['OTHER', 'INSTITUTE']);
const isCertManager = req => Boolean(req.isSuperAdmin || CERT_MANAGERS.has(String(req.staffRecord?.role || '').toLowerCase()));

// «عمود اسمه جهه التحصيل»: the box the money went into. Set on the request, or
// the linked payment's box, or — for the 646 requests imported from the Dokki
// sheet — read back from the note the import wrote («2026-09-17 — 400 — خزينة
// الدقي — مستند …»).
const NOTE_BOX = /\d{4}-\d{2}-\d{2} — [\d.,]+ — ([^—|]+?) — /g;
function collectionPartyOf(row) {
  if (row.collection_party) return row.collection_party;
  if (row.linked_method) return row.linked_method;
  const boxes = [...String(row.note || '').matchAll(NOTE_BOX)].map(match => match[1].trim()).filter(Boolean);
  return [...new Set(boxes)].join('، ') || null;
}

// Paid is paid whether the payment row is here or the money was taken before
// the system: 254 requests imported «مدفوعة» from the sheet have no payment row.
// And paid means the whole price the system asks for this certificate — «مينفعش
// تقول السعر اكتمل غير لما يطابق السعر عندك في السيستم» (8 Oct 2026). Any linked
// payment, a part of it included, used to count as paid in full.
const priceDue = (request, systemPrice, own = 0) => (Number(own) > 0 ? Number(own) : Number(systemPrice) > 0 ? Number(systemPrice) : Number(request.price) || 0);
const fullyPaid = (request, systemPrice, own = 0) => {
  // a currency rounding leftover of at most one unit does not hold a certificate back (lib/certificatePayments.js certificateFeeCovered)
  return certificateFeeCovered(Number(request.paid_amount) || 0, priceDue(request, systemPrice, own));
};

// ── The review of certificate prices and what was paid on them ───────────────
// «في بعض الشهادات مكتوب سعرها غلط في جدول عملاء الاونلاين محتاجة مراجعة دقيقة جدا» (15 Oct 2026).
// Two things made them wrong: a certificate payment that was voided or corrected never took its money
// off the request (paid_amount was only ever added to), and a request opened by a payment with no stated
// price took the payment as the price. This lists every request whose figures disagree with the payments
// still standing or with the price list, and fixes the ones the desk selects.
const AUDIT_PROBLEMS = Object.freeze({
  paid_mismatch: 'المدفوع المسجّل مش زي مجموع الدفعات الموجودة',
  overpaid: 'المدفوع أكتر من سعر الشهادة',
  price_differs: 'السعر المسجّل مختلف عن قايمة الأسعار',
  paid_without_price: 'عليها مدفوع من غير سعر',
  currency_mismatch: 'في دفعات بعملة غير عملة الشهادة',
  status_wrong: 'الحالة مش مظبوطة مع المدفوع',
});
async function auditRequests(tenantId) {
  const pricing = await loadPricing(tenantId);
  const agreedPrices = await certificatePrices(pool, { tenantId });
  // Every request, a page of 2,000 at a time (it checked the newest 5,000 and called that all — 18 Nov 2026).
  const rows = [];
  for (let offset = 0; ; offset += 2000) {
    const [page] = await pool.query(
      `SELECT cr.id, cr.type, cr.custom_name, cr.status, cr.price, cr.paid_amount, cr.currency, cr.nationality, cr.course_id, cr.requested_at, ${PRIOR_PAID_SQL} AS prior,
              s.name AS subscriber_name, s.client_code,
              (SELECT COUNT(*) FROM payments p WHERE p.certificate_request_id=cr.id AND p.tenant_id=cr.tenant_id) AS payment_rows,
              (SELECT COALESCE(SUM(p.amount),0) FROM payments p WHERE p.certificate_request_id=cr.id AND p.tenant_id=cr.tenant_id
                 AND p.status='paid' AND p.deleted_at IS NULL AND UPPER(p.currency)=UPPER(COALESCE(cr.currency,'EGP'))) AS linked_paid,
              (SELECT COUNT(*) FROM payments p WHERE p.certificate_request_id=cr.id AND p.tenant_id=cr.tenant_id
                 AND p.status='paid' AND p.deleted_at IS NULL AND UPPER(p.currency)<>UPPER(COALESCE(cr.currency,'EGP'))) AS other_currency
         FROM certificate_requests cr
         LEFT JOIN subscribers s ON s.id=cr.subscriber_id AND s.tenant_id=cr.tenant_id
        WHERE cr.tenant_id=? ORDER BY cr.requested_at DESC, cr.id DESC LIMIT 2000 OFFSET ?`, [tenantId, offset]);
    rows.push(...page);
    if (page.length < 2000) break;
  }
  const issues = [];
  for (const row of rows) {
    const currency = String(row.currency || 'EGP').toUpperCase();
    const listed = basePriceForCurrency(pricing, row.type, currency, row.nationality) || 0;
    const stored = Number(row.price) || 0;
    const agreed = agreedPrices.get(String(row.id)) || 0;
    const due = certificateDue(pricing, { type: row.type, currency, price: stored, nationality: row.nationality }, agreed);
    const paid = Number(row.paid_amount) || 0;
    const linkedPaid = (Number(row.linked_paid) || 0) + (Number(row.prior) || 0); // the standing payments, and what was paid before the system
    const problems = [];
    const fix = {};
    if (Number(row.payment_rows) > 0 && Math.abs(paid - linkedPaid) > 0.001) { problems.push('paid_mismatch'); fix.paid = linkedPaid; }
    if (due > 0 && paid > due + 0.001) problems.push('overpaid');
    // A price agreed for this client's certificate is not a copy gone stale: it is the price.
    if (!agreed && listed > 0 && stored > 0 && Math.abs(stored - listed) > 0.001) { problems.push('price_differs'); fix.price = listed; }
    if (paid > 0 && due <= 0) problems.push('paid_without_price');
    if (Number(row.other_currency) > 0) problems.push('currency_mismatch');
    const status = String(row.status || '');
    // The status is judged against what is really paid: the standing payments when there are any.
    const really = Number(row.payment_rows) > 0 ? linkedPaid : paid;
    if ((status === 'PAID' && due > 0 && really + 0.001 < due) || (status === 'PRICED' && due > 0 && really >= due)) problems.push('status_wrong');
    if (!problems.length) continue;
    issues.push({
      id: row.id, subscriberName: row.subscriber_name || '', clientCode: row.client_code || null,
      type: String(row.type || '').toLowerCase(), customName: row.custom_name || null, status, currency,
      price: stored || null, systemPrice: listed || null, paid, linkedPaid, paymentRows: Number(row.payment_rows) || 0,
      requestedAt: row.requested_at, problems, problemLabels: problems.map(key => AUDIT_PROBLEMS[key]), fix,
    });
  }
  return { checked: rows.length, issues };
}

// «شركة الشحن» (23 Nov 2026): the shipping company's sheet — every certificate sent to shipping (and the ones delivered or returned), with the client, the English name on the certificate,
// the course, the address, the governorate and the day it was sent. Filtered and counted here (by state, governorate and the day sent); `all=1` is the whole match for the export.
// 25 Nov 2026: the institute's own certificates (course_completions) sent through the shipping company are on the same sheet — `kind` says which desk a row is from,
// so «تم التسليم» goes back to that desk. An institute certificate is on the sheet only once it was sent through the company: it carries a governorate and
// the day it went (an address may be kept on it earlier, 29 Nov; a Dokki request's «sent to the branch» carries neither).
const SHIPPING_STATES = { shipped: ['SHIPPED'], delivered: ['DELIVERED'], returned: ['RETURNED'], all: ['SHIPPED', 'DELIVERED', 'RETURNED'] };
// 3 Dec 2026, the owner: «تجمع فيها كل شغل الشحن» — the rows brought from the old shipping sheet (imported_shipments, «شحن من خدمة العملاء» and «شحن دولي») are on the
// same sheet, as their own kind, with the client they were tied to (or none yet: «ربط بالعميل»). Every kind names its client and, for the international rows, the country.
const SHIPPING_SHEET_SQL = `
  SELECT 'request' AS kind, cr.id, cr.status, cr.shipping_address, cr.shipping_governorate, cr.shipped_at, cr.delivered_at, cr.requested_at AS opened_at,
         cr.name_en, cr.name_ar, s.name AS subscriber_name, s.phone AS subscriber_phone, s.name_en AS client_name_en,
         ${ITEM_NAME_SQL} AS course_title, s.id AS subscriber_id, s.client_code, NULL AS country, cr.type AS cert_type
    FROM certificate_requests cr LEFT JOIN subscribers s ON s.id=cr.subscriber_id AND s.tenant_id=cr.tenant_id
    ${ITEM_JOINS}
   WHERE cr.tenant_id=?
  UNION ALL
  SELECT 'institute' AS kind, cc.id, cc.delivery_status, cc.shipping_address, cc.shipping_governorate, cc.shipped_at, cc.delivered_at, cc.completed_at,
         cc.cert_name_en, NULL, s.name, s.phone, s.name_en,
         COALESCE(NULLIF(c.title_ar, ''), c.title, b.title, cc.item_title), s.id, s.client_code, NULL, NULL
    FROM course_completions cc JOIN subscribers s ON s.id=cc.subscriber_id AND s.tenant_id=cc.tenant_id
    LEFT JOIN courses c ON c.id=cc.course_id AND c.tenant_id=cc.tenant_id LEFT JOIN bundles b ON b.id=cc.course_id AND b.tenant_id=cc.tenant_id
   WHERE cc.tenant_id=? AND cc.status='active' AND cc.deleted_at IS NULL AND cc.shipping_governorate IS NOT NULL AND cc.shipped_at IS NOT NULL
  UNION ALL
  SELECT 'extra' AS kind, p.id, t.stage, t.shipping_address, t.shipping_governorate, t.shipped_at, t.delivered_at, p.created_at,
         NULL, NULL, s.name, s.phone, s.name_en, COALESCE(t.item_label, p.item_title, IF(p.payment_type='CARNEH', 'كارنيه', IF(p.payment_type='BOOK', 'كتاب', 'توثيق إضافي'))),
         s.id, s.client_code, NULL, NULL
    FROM extra_request_tracking t JOIN payments p ON p.id=t.payment_id AND p.tenant_id=t.tenant_id AND p.deleted_at IS NULL
    LEFT JOIN subscribers s ON s.id=p.subscriber_id AND s.tenant_id=p.tenant_id
   WHERE t.tenant_id=? AND t.shipped_at IS NOT NULL
  UNION ALL
  SELECT 'imported' AS kind, i.id, i.status, i.address, i.governorate, i.shipped_at, i.delivered_at, i.created_at,
         NULL, NULL, COALESCE(s.name, i.client_name), COALESCE(s.phone, i.phone), s.name_en, i.item, s.id, s.client_code, i.country, NULL
    FROM imported_shipments i LEFT JOIN subscribers s ON s.id=i.subscriber_id AND s.tenant_id=i.tenant_id AND s.deleted_at IS NULL
   WHERE i.tenant_id=?`;
const SHEET_FROM = `FROM (${SHIPPING_SHEET_SQL}) t
  LEFT JOIN shipment_batch_items bi ON bi.tenant_id=? AND bi.kind=t.kind AND bi.item_id=t.id
  LEFT JOIN shipment_batches sb ON sb.tenant_id=bi.tenant_id AND sb.id=bi.batch_id`;
const sheetScope = tenantId => [tenantId, tenantId, tenantId, tenantId, tenantId];
// One parcel: the client's own things, whatever desk each is from; an old sheet's row not tied to a client goes by its phone, or alone.
const PARCEL_SQL = `COALESCE(t.subscriber_id, NULLIF(t.subscriber_phone, ''), CONCAT(t.kind, ':', t.id))`;
const SHIPPING_KINDS = ['request', 'institute', 'extra', 'imported'];
const likeOf = text => `%${text.replace(/[\\%_]/g, ch => `\\${ch}`)}%`;

// The client's owner as the staff list names them today; the copy on the client only when the account is gone. The copies drifted («donia» and «donia hassan»,
// «habiba» and «habiba hamad»), so the owner filter listed one person twice and found half their certificates under each (6 Dec 2026, R7).
const OWNER_NAME_SQL = `COALESCE((SELECT ow.name FROM staff ow WHERE ow.id = COALESCE(NULLIF(s.assigned_cs_id, ''), s.assigned_sales_id) AND ow.tenant_id = s.tenant_id LIMIT 1), s.assigned_cs_name, s.assigned_sales_name)`;

router.get('/api/admin/certificate-requests/shipping', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const states = SHIPPING_STATES[String(req.query.state || 'shipped')] || SHIPPING_STATES.shipped;
    const where = [`t.status IN (${states.map(() => '?').join(',')})`];
    const params = [...states];
    const governorate = String(req.query.governorate || '').trim();
    if (governorate) { where.push('t.shipping_governorate = ?'); params.push(governorate); }
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (day.test(String(req.query.from || ''))) { where.push('t.shipped_at >= ?'); params.push(String(req.query.from)); }
    if (day.test(String(req.query.to || ''))) { where.push('t.shipped_at <= ?'); params.push(String(req.query.to)); }
    // What was shipped: one desk's kind, or «دولي» — the rows with a country.
    const kind = String(req.query.kind || '');
    if (kind === 'international') where.push('t.country IS NOT NULL');
    else if (SHIPPING_KINDS.includes(kind)) { where.push('t.kind = ?'); params.push(kind); }
    // Which run: one batch, or the ones in none yet; and the company that carried it.
    const batch = String(req.query.batch || '').trim();
    if (batch === 'none') where.push('bi.batch_id IS NULL');
    else if (batch) { where.push('bi.batch_id = ?'); params.push(batch); }
    const company = String(req.query.company || '').trim();
    if (company) { where.push('sb.company = ?'); params.push(company); }
    if (req.query.unlinked === '1') where.push('t.subscriber_id IS NULL');
    const q = String(req.query.q || '').trim();
    if (q) {
      const like = likeOf(q);
      where.push('(t.subscriber_name LIKE ? OR t.subscriber_phone LIKE ? OR t.name_en LIKE ? OR t.client_name_en LIKE ? OR t.shipping_address LIKE ? OR t.client_code LIKE ? OR t.course_title LIKE ?)');
      params.push(like, like, like, like, like, like, like);
    }
    // 7 Dec 2026, the owner: «العميل له شهادات معهد وشهادات خارجيه وكتب وكارنيه … كل دول بيتجمعوا مع بعض تحت اسم العميل في شيت الشحن ويا كلهم العميل بيستلمهم
    // يا بيرجعهم». The sheet pages by parcel — one client's things together — so a client is never split across two pages.
    const everything = req.query.all === '1';
    const limit = everything ? 5000 : 30;
    const scope = sheetScope(req.tenantId);
    const filter = where.join(' AND ');
    const [[total]] = await pool.query(`SELECT COUNT(*) AS n, COUNT(DISTINCT ${PARCEL_SQL}) AS parcels ${SHEET_FROM} WHERE ${filter}`, [...scope, ...params]);
    const pages = Math.max(1, Math.ceil(Number(total.parcels) / limit));
    const page = everything ? 1 : Math.min(Math.max(1, Number.parseInt(req.query.page, 10) || 1), pages);
    const [parcels] = await pool.query(
      `SELECT x.parcel FROM (SELECT ${PARCEL_SQL} AS parcel, t.shipped_at, t.opened_at ${SHEET_FROM} WHERE ${filter}) x
        GROUP BY x.parcel ORDER BY MAX(x.shipped_at) DESC, MAX(x.opened_at) DESC, x.parcel LIMIT ? OFFSET ?`, [...scope, ...params, limit, (page - 1) * limit]);
    const order = new Map(parcels.map((row, index) => [row.parcel, index]));
    const [found] = parcels.length ? await pool.query(
      `SELECT t.*, ${PARCEL_SQL} AS parcel, sb.id AS batch_id, sb.shipped_on AS batch_day, sb.company, sb.batch_no, sb.name AS batch_name, bi.waybill ${SHEET_FROM} WHERE ${filter} AND ${PARCEL_SQL} IN (?)
        ORDER BY t.shipped_at DESC, t.opened_at DESC, t.id`, [...scope, ...params, parcels.map(row => row.parcel)]) : [[]];
    const rows = [...found].sort((a, b) => order.get(a.parcel) - order.get(b.parcel));
    // By state, and within it by desk (9 Dec 2026): the certificates tab counts its own requests only, so «في الشحن» here (every desk) reads more — the split says why.
    const [byStateKind] = await pool.query(`SELECT t.status, t.kind, COUNT(*) AS n FROM (${SHIPPING_SHEET_SQL}) t WHERE t.status IN ('SHIPPED','DELIVERED','RETURNED') GROUP BY t.status, t.kind`, scope.slice(1));
    const byState = Object.values(byStateKind.reduce((all, row) => { const key = row.status; all[key] = all[key] || { status: key, n: 0 }; all[key].n += Number(row.n); return all; }, {}));
    const countsByKind = {};
    for (const row of byStateKind) (countsByKind[String(row.status).toLowerCase()] ||= {})[row.kind] = Number(row.n);
    const shaped = rows.map(row => ({
        id: row.id, kind: row.kind, state: String(row.status).toLowerCase(), clientName: row.subscriber_name || '', phone: row.subscriber_phone || '',
        englishName: (row.kind === 'institute' ? row.name_en || row.client_name_en : row.client_name_en || row.name_en) || '', arabicName: row.name_ar || '', course: row.course_title || '',
        address: row.shipping_address || '', governorate: row.shipping_governorate || '', shippedAt: dayOf(row.shipped_at), deliveredAt: row.delivered_at || null,
        subscriberId: row.subscriber_id || null, clientCode: row.client_code || '', country: row.country || '',
        batchId: row.batch_id || null, batchDay: dayOf(row.batch_day), batchNo: row.batch_no || null, batchName: row.batch_name || '', company: row.company || '', waybill: row.waybill || '', parcel: row.parcel,
        type: shippingTypeLabel({ kind: row.kind, certType: row.cert_type, course: row.course_title }),
      }));
    // sheet=1 (with all=1): the whole match as the shipping company's sheet — one line per thing, each client's things together (lib/shipmentSheetRows.js).
    if (req.query.sheet === '1') return res.json({ columns: SHEET_COLUMNS, lines: sheetLines(shaped), total: shaped.length });
    res.json({
      rows: shaped,
      total: Number(total.n), parcels: Number(total.parcels), page, pages, pageSize: limit, governorates: EGYPT_GOVERNORATES,
      counts: Object.fromEntries(byState.map(row => [String(row.status).toLowerCase(), Number(row.n)])), countsByKind,
    });
  } catch (e) { logger.error('[certificate-shipping]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// The shipping runs, newest first, each with how many things went in it and the companies used so far (for the form's list).
router.get('/api/admin/shipment-batches', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT sb.id, sb.shipped_on, sb.company, sb.name, sb.batch_no, sb.note, sb.created_by, COUNT(bi.item_id) AS items
         FROM shipment_batches sb LEFT JOIN shipment_batch_items bi ON bi.tenant_id=sb.tenant_id AND bi.batch_id=sb.id
        WHERE sb.tenant_id=? GROUP BY sb.id ORDER BY sb.shipped_on DESC, sb.created_at DESC LIMIT 500`, [req.tenantId]);
    res.json({
      batches: rows.map(row => ({ id: row.id, day: dayOf(row.shipped_on), company: row.company || '', name: row.name || '', number: row.batch_no || null, note: row.note || '', createdBy: row.created_by || '', items: Number(row.items) })),
      companies: [...new Set(rows.map(row => row.company).filter(Boolean))].sort(),
    });
  } catch (e) { logger.error('[shipment-batches]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

/** The day and company of a run, checked: a real day not after today, and a company named. */
function batchFields(body, today) {
  const day = String(body?.day || '').trim();
  const company = String(body?.company || '').trim().slice(0, 120);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) || day > today) return { error: 'اكتب يوم الشحن (مش بعد النهارده)', code: 'BATCH_DAY_INVALID' };
  if (!company) return { error: 'اكتب شركة الشحن اللي شحنت الدفعة', code: 'BATCH_COMPANY_REQUIRED' };
  return { day, company, name: String(body?.name || '').trim().slice(0, 120) || null, note: String(body?.note || '').trim().slice(0, 255) || null };
}

/** Puts these sheet rows in the batch (out of any other one); only rows on the sheet count. Returns how many went in. */
async function putInBatch(db, tenantId, batchId, items) {
  const wanted = (Array.isArray(items) ? items : []).slice(0, 2000)
    .map(item => ({ kind: String(item?.kind || ''), id: String(item?.id || '').slice(0, 100) })).filter(item => SHIPPING_KINDS.includes(item.kind) && item.id);
  if (!wanted.length) return 0;
  const [onSheet] = await db.query(`SELECT t.kind, t.id FROM (${SHIPPING_SHEET_SQL}) t WHERE (t.kind, t.id) IN (${wanted.map(() => '(?,?)').join(',')})`,
    [...sheetScope(tenantId).slice(1), ...wanted.flatMap(item => [item.kind, item.id])]);
  if (!onSheet.length) return 0;
  await db.query(`INSERT INTO shipment_batch_items (tenant_id, kind, item_id, batch_id) VALUES ${onSheet.map(() => '(?,?,?,?)').join(',')}
    ON DUPLICATE KEY UPDATE batch_id=VALUES(batch_id)`, onSheet.flatMap(row => [tenantId, row.kind, row.id, batchId]));
  return onSheet.length;
}

router.post('/api/admin/shipment-batches', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const fields = batchFields(req.body, dateOnlyInTimeZone());
    if (fields.error) return res.status(400).json(fields);
    const id = require('crypto').randomUUID();
    // The run's number: the next one of the institute (1, 2, 3…), taken in the insert itself. Two runs made in the same moment read the same
    // largest number; uq_shipment_batches_no (migration 482) refuses the second, which takes the next one.
    for (let attempt = 1; ; attempt++) {
      try {
        await pool.query(
          `INSERT INTO shipment_batches (id, tenant_id, shipped_on, company, name, batch_no, note, created_by)
           SELECT ?,?,?,?,?, COALESCE(MAX(batch_no), 0) + 1, ?,? FROM shipment_batches WHERE tenant_id=?`,
          [id, req.tenantId, fields.day, fields.company, fields.name, fields.note, actorName(req), req.tenantId]);
        break;
      } catch (e) {
        // Two inserts reading the same largest number may also lock each other out (a deadlock): the one refused goes again.
        if (!['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK'].includes(e.code) || attempt >= 5) throw e;
      }
    }
    const [[made]] = await pool.query('SELECT batch_no FROM shipment_batches WHERE id=? AND tenant_id=?', [id, req.tenantId]);
    const added = await putInBatch(pool, req.tenantId, id, req.body?.items);
    res.status(201).json({ id, number: Number(made.batch_no), added });
  } catch (e) { logger.error('[shipment-batches:create]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.patch('/api/admin/shipment-batches/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const fields = batchFields(req.body, dateOnlyInTimeZone());
    if (fields.error) return res.status(400).json(fields);
    const [done] = await pool.query('UPDATE shipment_batches SET shipped_on=?, company=?, name=?, note=? WHERE tenant_id=? AND id=?', [fields.day, fields.company, fields.name, fields.note, req.tenantId, req.params.id]);
    if (!done.affectedRows) return res.status(404).json({ error: 'الدفعة مش موجودة' });
    res.json({ ok: true });
  } catch (e) { logger.error('[shipment-batches:edit]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Add rows to a run, or (remove: true) take them out of whatever run holds them.
router.post('/api/admin/shipment-batches/:id/items', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    if (req.body?.remove) {
      const items = (Array.isArray(req.body.items) ? req.body.items : []).slice(0, 2000).filter(item => item?.kind && item?.id);
      if (!items.length) return res.json({ removed: 0 });
      const [done] = await pool.query(`DELETE FROM shipment_batch_items WHERE tenant_id=? AND batch_id=? AND (kind, item_id) IN (${items.map(() => '(?,?)').join(',')})`,
        [req.tenantId, req.params.id, ...items.flatMap(item => [String(item.kind), String(item.id)])]);
      return res.json({ removed: done.affectedRows });
    }
    const [[batch]] = await pool.query('SELECT id FROM shipment_batches WHERE tenant_id=? AND id=?', [req.tenantId, req.params.id]);
    if (!batch) return res.status(404).json({ error: 'الدفعة مش موجودة' });
    res.json({ added: await putInBatch(pool, req.tenantId, batch.id, req.body?.items) });
  } catch (e) { logger.error('[shipment-batches:items]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// The waybill of a parcel in a run (9 Dec 2026): kept on its things, and each client in it told once on WhatsApp when the owner has «الشحن» switched on
// (lib/shipmentWaybill.js). An empty number clears it and sends nothing.
router.post('/api/admin/shipment-batches/:id/waybill', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    res.json(await require('../lib/shipmentWaybill').setWaybill(pool, { tenantId: req.tenantId, batchId: req.params.id, items: req.body?.items, waybill: req.body?.waybill }));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    logger.error('[shipment-batches:waybill]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
});

// A row from the old shipping sheet: delivered / returned / back to shipping, and tied to its client («ربط بالعميل») — the client's history says so.
router.patch('/api/admin/imported-shipments/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const [[row]] = await pool.query('SELECT id, subscriber_id, item FROM imported_shipments WHERE tenant_id=? AND id=?', [req.tenantId, req.params.id]);
    if (!row) return res.status(404).json({ error: 'الشحنة مش موجودة' });
    if (req.body?.status !== undefined) {
      const status = String(req.body.status).toUpperCase();
      if (!['SHIPPED', 'DELIVERED', 'RETURNED'].includes(status)) return res.status(400).json({ error: 'حالة غير معروفة', code: 'STATUS_INVALID' });
      await pool.query('UPDATE imported_shipments SET status=?, delivered_at=IF(?=\'DELIVERED\', COALESCE(delivered_at, NOW()), NULL) WHERE tenant_id=? AND id=?', [status, status, req.tenantId, row.id]);
    }
    if (req.body?.subscriberId !== undefined) {
      const subscriberId = req.body.subscriberId ? String(req.body.subscriberId) : null;
      if (subscriberId) {
        const [[client]] = await pool.query('SELECT id FROM subscribers WHERE tenant_id=? AND id=? AND deleted_at IS NULL', [req.tenantId, subscriberId]);
        if (!client) return res.status(404).json({ error: 'العميل مش موجود', code: 'CLIENT_NOT_FOUND' });
      }
      await pool.query('UPDATE imported_shipments SET subscriber_id=? WHERE tenant_id=? AND id=?', [subscriberId, req.tenantId, row.id]);
      if (subscriberId) await logClientEvent(pool, { tenantId: req.tenantId, subscriberId, action: 'shipment_linked', label: `شحنة من شيت الشحن اتربطت بالعميل: ${row.item || ''}`.trim(), actor: actorName(req) });
    }
    res.json({ ok: true });
  } catch (e) { logger.error('[imported-shipments]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Who an old sheet's row is: the clients by name, phone (any spelling: the digits) or code.
router.get('/api/admin/imported-shipments/clients', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const term = String(req.query.q || '').trim().slice(0, 100);
    if (term.length < 2) return res.json([]);
    const digits = term.replace(/\D/g, '');
    const [rows] = await pool.query(
      `SELECT s.id, s.client_code, s.name, s.phone FROM subscribers s
        WHERE s.tenant_id=? AND s.deleted_at IS NULL AND (s.name LIKE ? OR s.client_code LIKE ?${digits.length >= 7 ? ' OR s.phone_digits LIKE ?' : ''})
        ORDER BY s.name, s.id LIMIT 20`,
      [req.tenantId, likeOf(term), likeOf(term), ...(digits.length >= 7 ? [`%${digits.slice(-9)}`] : [])]);
    res.json(rows.map(row => ({ id: row.id, clientCode: row.client_code || '', name: row.name || '', phone: row.phone || '' })));
  } catch (e) { logger.error('[imported-shipments:clients]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.get('/api/admin/certificate-requests/audit', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    if (!isCertManager(req)) return res.status(403).json({ error: 'مراجعة أسعار الشهادات للمديرين بس', code: 'MANAGER_ONLY' });
    res.json(await auditRequests(req.tenantId));
  } catch (e) { logger.error('[cert audit]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Corrects what the review proposed, for the requests the desk selected: the paid amount from the
// payments that stand, and the price from the price list — each only where the review found it wrong.
router.post('/api/admin/certificate-requests/audit/fix', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  let conn;
  try {
    if (!isCertManager(req)) return res.status(403).json({ error: 'تصحيح أسعار الشهادات للمديرين بس', code: 'MANAGER_ONLY' });
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(id => String(id)).slice(0, 500);
    if (!ids.length) return res.status(400).json({ error: 'اختار الشهادات اللي هتتصحح' });
    const { issues } = await auditRequests(req.tenantId);
    const chosen = issues.filter(issue => ids.includes(issue.id));
    conn = await pool.getConnection(); await conn.beginTransaction();
    let fixed = 0;
    const actor = actorName(req);
    for (const issue of chosen) {
      if (issue.fix.price) {
        await conn.query('UPDATE certificate_requests SET price=? WHERE id=? AND tenant_id=?', [issue.fix.price, issue.id, req.tenantId]);
      }
      if (issue.fix.paid !== undefined || issue.problems.includes('status_wrong')) await syncCertificateRequest(conn, req.tenantId, issue.id);
      if (issue.fix.price || issue.fix.paid !== undefined || issue.problems.includes('status_wrong')) {
        fixed += 1;
        logger.info('[cert audit] fixed', { id: issue.id, by: actor, was: { price: issue.price, paid: issue.paid }, fix: issue.fix });
      }
    }
    await conn.commit(); conn.release(); conn = null;
    res.json({ ok: true, fixed, requested: ids.length });
  } catch (e) {
    if (conn) { await conn.rollback().catch(() => {}); conn.release(); }
    logger.error('[cert audit fix]', e.message); res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Certificate Requests admin routes ─────────────────────────────────────────
// The certificates screen reads this, not the clients it happens to have
// loaded: that list is paged, so requests of clients past the first page never
// showed, and a desk without the whole client book saw none.
// «أقصى 50 شهادة» (18 Nov 2026): asked with ?page= the list is served a page of 50 — filtered, counted and cut by the database — and `era=old` is the requests made before
// 1 Oct 2026 («شهادات إضافية قديمة»), `era=new` the rest. Without ?page= it answers the whole list as before (the client's own page reads it).
const CERT_PAGE_SIZE = 50;
// 19 Nov 2026, «عدّاد الشهادات اللي لسه ما اتأكدتش غلط»: every request not yet paid in full read «في انتظار تأكيد الدفعة» — one whose part payment the accounts had
// confirmed (an instalment of the certificate), one whose payment they had rejected, and one nobody had paid for at all. Where its money stands, from its payments:
//   awaiting  a payment waits for the accounts' confirmation
//   partial   some of it is paid and confirmed, nothing waits
//   rejected  its payment was rejected, nothing paid or waiting
//   none      no payment at all
const PAY_STATE_SQL = `CASE WHEN cr.status NOT IN ('PENDING','PRICED') THEN NULL
  WHEN EXISTS (SELECT 1 FROM payments pp WHERE pp.tenant_id = cr.tenant_id AND pp.certificate_request_id = cr.id AND pp.deleted_at IS NULL AND pp.status = 'pending') THEN 'awaiting'
  WHEN cr.paid_amount > 0 OR EXISTS (SELECT 1 FROM payments pp WHERE pp.tenant_id = cr.tenant_id AND pp.certificate_request_id = cr.id AND pp.deleted_at IS NULL AND pp.status = 'paid') THEN 'partial'
  WHEN EXISTS (SELECT 1 FROM payments pp WHERE pp.tenant_id = cr.tenant_id AND pp.certificate_request_id = cr.id AND pp.deleted_at IS NULL AND pp.status = 'failed') THEN 'rejected'
  ELSE 'none' END`;
const PAY_STATES = ['awaiting', 'partial', 'rejected', 'none'];
function pagedCertificateFilters(query) {
  const where = []; const params = [];
  if (query.era === 'old') { where.push('cr.requested_at < ?'); params.push(OLD_CERTIFICATES_BEFORE); }
  else if (query.era === 'new') { where.push('cr.requested_at >= ?'); params.push(OLD_CERTIFICATES_BEFORE); }
  return { where, params };
}
function pagedCertificateSearch(query) {
  const where = []; const params = [];
  const q = String(query.q || '').trim().slice(0, 80);
  if (q) {
    const like = `%${q.replace(/[%_]/g, ch => `\\${ch}`)}%`;
    where.push("(s.name LIKE ? OR s.phone LIKE ? OR s.client_code LIKE ? OR cr.name_ar LIKE ? OR cr.name_en LIKE ? OR s.name_en LIKE ? OR COALESCE(NULLIF(c.title_ar, ''), c.title) LIKE ? OR b.title LIKE ?)");
    params.push(like, like, like, like, like, like, like, like);
  }
  // 25 Nov 2026, «لما اعمل فلتر كل انواع الشهادات اقدر اعمل اكتر من واحدة مع بعض»: `types=A,B` is any of them (`type` is the one-type form screens sent before).
  const types = [...new Set(String(query.types ?? query.type ?? '').toUpperCase().split(',').map(item => item.replace(/[^A-Z0-9_]/g, '')).filter(Boolean))].slice(0, 30);
  if (types.length) { where.push(`cr.type IN (${types.map(() => '?').join(',')})`); params.push(...types); }
  const statuses = String(query.statuses || '').toUpperCase().split(',').filter(item => CERT_STATUSES.includes(item));
  if (statuses.length) { where.push(`cr.status IN (${statuses.map(() => '?').join(',')})`); params.push(...statuses); }
  if (PAY_STATES.includes(String(query.payState || ''))) { where.push(`(${PAY_STATE_SQL}) = ?`); params.push(String(query.payState)); }
  const branch = String(query.branch || '').toUpperCase().replace(/[^A-Z_]/g, '');
  if (branch) { where.push('s.branch = ?'); params.push(branch); }
  if (query.owner) { where.push(`${OWNER_NAME_SQL} = ?`); params.push(String(query.owner).slice(0, 120)); }
  if (query.wanted === '1') where.push('cr.wanted_at IS NOT NULL');
  if (query.party) { where.push('(cr.collection_party LIKE ? OR cr.note LIKE ?)'); const like = `%${String(query.party).slice(0, 80)}%`; params.push(like, like); }
  return { where, params };
}

// 19 Nov 2026, «الشهادات الإضافية»: «خلص فلوس الشهادة» — the certificate's own fee is in (what was agreed for it, else its price) — and «خلص الشهادة والكورس»
// — that, and the whole of the course's (or track's) agreed price, measured as the clients' tables measure it (lib/certificateCourseShare.js). Over every request of
// the era, worked out here and kept a minute (a write drops it): the ids of each, for the filter and its count.
function finishedPaying(tenantId, scope, scopeParams) {
  // keyed by the era's clauses as well: «old» and «new» carry the same date and differ only in the comparison
  return cached(`figures:cert-finished:${tenantId}:${JSON.stringify(scope)}:${JSON.stringify(scopeParams)}`, 60_000, async () => {
    const [paidRows] = await pool.query(
      `SELECT cr.id, cr.subscriber_id, cr.type, cr.price, cr.paid_amount, cr.currency, cr.nationality, ${ITEM_ID_SQL} AS item_id
         FROM certificate_requests cr WHERE cr.tenant_id = ? ${scope.map(clause => `AND ${clause} `).join('')}AND cr.paid_amount > 0`, [tenantId, ...scopeParams]);
    // Priced as the row and every other screen price it (1 Dec 2026): it read the stored price before the list's, so a certificate «مكتمل» on the card was not in the filter.
    const [pricing, agreed] = await Promise.all([loadPricing(tenantId), certificatePrices(pool, { tenantId })]);
    const feeRows = paidRows.filter(row => {
      const due = certificateDue(pricing, row, agreed.get(String(row.id)) || 0);
      return due > 0 && Number(row.paid_amount) + 0.005 >= due;
    });
    const balances = new Map();
    const both = [];
    for (const row of feeRows) {
      if (!row.item_id || !row.subscriber_id) continue;
      if (!balances.has(row.subscriber_id)) balances.set(row.subscriber_id, await itemBalances(pool, { tenantId, subscriberId: row.subscriber_id }));
      const share = await courseShareFor(pool, { tenantId, subscriberId: row.subscriber_id, courseId: row.item_id, balances: balances.get(row.subscriber_id) });
      if (share.price && share.paid + 0.005 >= share.price) both.push(row.id);
    }
    return { fee: feeRows.map(row => row.id), both };
  });
}

// 29 Nov 2026, the owner: the external certificates' tabs — «طلبات جديدة»، «شهادات المخزن»، «الشحن»، «مُسلّمة»، «مرتجع»، «شهادات قديمة»، «الكل» — each a set of statuses
// (a certificate is in the tab of its status, and moves with the buttons), «جديدة» and «قديمة» split by the day the old system ended. The warehouse sheet's
// certificates (warehouse_sheet_certificates) are counted in the tab of theirs. The screen asks each tab with era + statuses; this answers every tab's count at once.
// The tabs and their counts are lib/certificateTabs.js: the management page and customer service read the same.
router.get('/api/admin/certificate-requests/tab-counts', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const { counts, sheetCounts, wanted } = await certificateTabCounts(pool, req.tenantId);
    res.json({ counts, sheetCounts, tabs: CERT_TABS, wanted });
  } catch (e) { logger.error('[certificate-tab-counts]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// «كل زر ادوس عليه يتحفظ تاريخ التغير ومين نفذه»: every move of one certificate (a request, or a sheet certificate), newest first.
router.get('/api/admin/certificate-status-history', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const kind = ['sheet', 'extra'].includes(req.query.kind) ? req.query.kind : 'request';
    const id = String(req.query.id || '').slice(0, 36);
    if (!id) return res.status(400).json({ error: 'id required' });
    res.json({ changes: await statusHistory(pool, { tenantId: req.tenantId, kind, id }) });
  } catch (e) { logger.error('[certificate-status-history]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.get('/api/admin/certificate-requests', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const paged = req.query.page !== undefined;
    const limit = paged ? CERT_PAGE_SIZE : parseLimit(req.query.limit, 3000, 5000);
    const era = pagedCertificateFilters(req.query); const search = pagedCertificateSearch(req.query);
    const finished = paged ? await finishedPaying(req.tenantId, era.where, era.params) : null;
    if (finished && (req.query.done === 'fee' || req.query.done === 'both')) {
      const ids = finished[req.query.done];
      search.where.push(ids.length ? 'cr.id IN (?)' : '1=0');
      if (ids.length) search.params.push(ids);
    }
    const extraWhere = paged ? [...era.where, ...search.where] : [];
    const extraParams = paged ? [...era.params, ...search.params] : [];
    let offset = 0; let paging = null;
    if (paged) {
      const joins = "FROM certificate_requests cr LEFT JOIN subscribers s ON s.id = cr.subscriber_id AND s.tenant_id=cr.tenant_id AND s.deleted_at IS NULL LEFT JOIN courses c ON c.id = cr.course_id AND c.tenant_id=cr.tenant_id LEFT JOIN bundles b ON b.id = cr.bundle_id AND b.tenant_id=cr.tenant_id";
      const scope = ['cr.tenant_id=?', ...era.where]; const scopeParams = [req.tenantId, ...era.params];
      const [[total]] = await pool.query(`SELECT COUNT(*) AS n ${joins} WHERE ${[...scope, ...search.where].join(' AND ')}`, [...scopeParams, ...search.params]);
      const [byStatus] = await pool.query(`SELECT cr.status, COUNT(*) AS n ${joins} WHERE ${scope.join(' AND ')} GROUP BY cr.status`, scopeParams);
      // How many of each type, over the era — what the type filter shows beside each one.
      const [byType] = await pool.query(`SELECT cr.type, COUNT(*) AS n FROM certificate_requests cr WHERE cr.tenant_id = ?${era.where.map(clause => ` AND ${clause}`).join('')} GROUP BY cr.type`, [req.tenantId, ...era.params]);
      const [byPayState] = await pool.query(
        `SELECT ${PAY_STATE_SQL} AS state, COUNT(*) AS n FROM certificate_requests cr WHERE cr.tenant_id = ? ${era.where.map(clause => `AND ${clause} `).join('')}AND cr.status IN ('PENDING','PRICED') GROUP BY state`, [req.tenantId, ...era.params]);
      const [owners] = await pool.query(`SELECT DISTINCT ${OWNER_NAME_SQL} AS owner ${joins} WHERE ${scope.join(' AND ')} LIMIT 200`, scopeParams);
      const [branches] = await pool.query(`SELECT DISTINCT s.branch AS branch ${joins} WHERE ${scope.join(' AND ')}`, scopeParams);
      const [otherEra] = req.query.era === 'old' || req.query.era === 'new'
        ? await pool.query(`SELECT COUNT(*) AS n FROM certificate_requests cr WHERE cr.tenant_id=? AND cr.requested_at ${req.query.era === 'old' ? '>=' : '<'} ?`, [req.tenantId, OLD_CERTIFICATES_BEFORE])
        : [[{ n: 0 }]];
      const pages = Math.max(1, Math.ceil(Number(total.n) / CERT_PAGE_SIZE));
      const page = Math.min(Math.max(1, Number.parseInt(req.query.page, 10) || 1), pages);
      offset = (page - 1) * CERT_PAGE_SIZE;
      paging = { total: Number(total.n), page, pages, pageSize: CERT_PAGE_SIZE, counts: Object.fromEntries([...byStatus.map(row => [String(row.status).toLowerCase(), Number(row.n)]), ...byPayState.map(row => [`pay_${row.state}`, Number(row.n)])]), owners: owners.map(row => row.owner).filter(Boolean).sort(), branches: branches.map(row => row.branch).filter(Boolean), otherEraCount: Number(otherEra[0].n), typeCounts: Object.fromEntries(byType.map(row => [String(row.type || '').toLowerCase(), Number(row.n)])), finished: { fee: finished.fee.length, both: finished.both.length } };
    }
    const [rows] = await pool.query(
      `SELECT cr.id, cr.subscriber_id, cr.course_id, cr.type, cr.custom_name, cr.name_ar, cr.name_en, cr.name_en_source, cr.nationality,
              cr.id_number, cr.status, cr.price, cr.paid_amount, cr.currency, cr.note, cr.admin_note,
              cr.collection_party, cr.requested_at, cr.issued_at, ccd.start_date AS course_start_date, ccd.end_date AS course_end_date, cr.wanted_at, cr.wanted_by,
              cr.warehouse_at, cr.shipping_address, cr.shipping_governorate, cr.shipped_at, cr.delivered_at,
              s.name AS subscriber_name, s.phone AS subscriber_phone, s.client_code, s.branch,
              s.name_en AS client_name_en, s.name_en_source AS client_name_en_source, s.name_en_auto AS client_name_en_auto, s.national_id AS client_national_id,
              s.personal_photo_url, s.id_photo_url, s.qualification_photo_url,
              -- The dates the certificate states, until the desk types them: the
              -- client's Dokki round, else their enrolment; the end, when it is recorded.
              COALESCE((SELECT MIN(dr.start_date) FROM daqqi_attendees da
                          JOIN daqqi_rounds dr ON dr.id=da.round_id AND dr.tenant_id=da.tenant_id
                         WHERE da.tenant_id=cr.tenant_id AND da.subscriber_id=cr.subscriber_id AND dr.course_id=cr.course_id),
                       (SELECT MIN(e.enrolled_at) FROM enrollments e
                         WHERE e.tenant_id=cr.tenant_id AND e.subscriber_id=cr.subscriber_id AND e.course_id=cr.course_id)) AS suggested_start,
              COALESCE((SELECT MAX(cc.completed_at) FROM course_completions cc
                         WHERE cc.tenant_id=cr.tenant_id AND cc.subscriber_id=cr.subscriber_id AND cc.course_id=cr.course_id),
                       (SELECT MAX(e.completed_at) FROM enrollments e
                         WHERE e.tenant_id=cr.tenant_id AND e.subscriber_id=cr.subscriber_id AND e.course_id=cr.course_id)) AS suggested_end,
              ${OWNER_NAME_SQL} AS owner_name,
              -- The course this certificate is for (lib/certificateData.js, the one reading of it).
              ${ITEM_NAME_SQL} AS course_title,
              ${ITEM_ID_SQL} AS item_id,
              ${PENDING_SQL} AS pending_amount,
              ${PRIOR_PAID_SQL} AS prior_amount,
              (SELECT MAX(p.payment_method) FROM payments p
                WHERE p.certificate_request_id=cr.id AND p.tenant_id=cr.tenant_id
                  AND p.status='paid' AND p.deleted_at IS NULL) AS linked_method,
              ${PAY_STATE_SQL} AS pay_state
         FROM certificate_requests cr
         LEFT JOIN subscribers s ON s.id = cr.subscriber_id AND s.tenant_id=cr.tenant_id AND s.deleted_at IS NULL
         ${ITEM_JOINS}
         ${DATES_JOIN}
        WHERE cr.tenant_id=?${req.query.subscriber_id ? ' AND cr.subscriber_id=?' : ''}${extraWhere.length ? ` AND ${extraWhere.join(' AND ')}` : ''}
        ORDER BY ${paged ? 'MAX(cr.requested_at) OVER (PARTITION BY COALESCE(cr.subscriber_id, cr.id)) DESC, COALESCE(cr.subscriber_id, cr.id), ' : ''}cr.requested_at DESC LIMIT ? OFFSET ?`, [req.tenantId, ...(req.query.subscriber_id ? [String(req.query.subscriber_id)] : []), ...extraParams, limit, offset]);
    const pricing = await loadPricing(req.tenantId);
    const agreedPrices = await certificatePrices(pool, { tenantId: req.tenantId, subscriberIds: req.query.subscriber_id ? [String(req.query.subscriber_id)] : (paged ? [...new Set(rows.map(row => row.subscriber_id).filter(Boolean))] : null) });
    // «الكورس اتدفع ✓/✗»: on the newest 300 requests (a figure each costs a few queries), measured the way the clients' tables measure the course.
    const shares = new Map();
    // One reading of a client's money for all their requests, a few clients at a time (30 Nov 2026: one after the other, each request its own, was up to 487 queries).
    const measured = rows.slice(0, 300).filter(row => row.item_id && row.subscriber_id);
    const balances = new Map();
    const holders = [...new Set(measured.map(row => row.subscriber_id))];
    for (let i = 0; i < holders.length; i += 4) {
      await Promise.all(holders.slice(i, i + 4).map(async subscriberId => balances.set(subscriberId, await itemBalances(pool, { tenantId: req.tenantId, subscriberId }))));
    }
    for (const row of measured) {
      shares.set(String(row.id), await courseShareFor(pool, { tenantId: req.tenantId, subscriberId: row.subscriber_id, courseId: row.item_id, balances: balances.get(row.subscriber_id) }));
    }
    const items = rows.map(row => {
      const price = row.price != null ? Number(row.price) : null;
      const paid = Number(row.paid_amount) || 0;
      const systemPrice = systemPriceOfRow(pricing, row);
      const agreed = agreedPrices.get(String(row.id)) || 0;
      const due = priceDue(row, systemPrice, agreed);
      return {
        id: row.id,
        subscriberId: row.subscriber_id,
        subscriberName: row.subscriber_name || '',
        subscriberPhone: row.subscriber_phone || '',
        clientCode: row.client_code || null,
        branch: row.branch || null,
        ownerName: row.owner_name || null,
        courseId: row.item_id || null,
        courseTitle: row.course_title || null,
        type: String(row.type || 'OTHER').toLowerCase(),
        customName: row.custom_name || null,
        nameAr: row.name_ar || null,
        nameEn: row.client_name_en || row.name_en || null,
        // «ترجمة تلقائية» / «إدخال موظف» / «طلب العميل» beside the name (lib/englishNameAuto.js); null = from before the source was kept.
        nameEnSource: nameSource({ nameEn: row.client_name_en, nameEnSource: row.client_name_en_source, nameEnAuto: row.client_name_en_auto, requestNameEn: row.name_en, requestNameEnSource: row.name_en_source }),
        nationality: row.nationality ? String(row.nationality).toLowerCase() : null,
        idNumber: row.client_national_id || row.id_number || null,
        missing: missingCertificateData({ nameEn: row.client_name_en || row.name_en, idNumber: row.client_national_id || row.id_number, nationality: row.nationality, start: row.course_start_date, end: row.course_end_date }),
        // «مطلوبة للشحن»: marked by the desk while it is in the warehouse.
        wanted: Boolean(row.wanted_at), wantedBy: row.wanted_by || null, wantedAt: row.wanted_at || null,
        // The Drive links of the pictures asked for with the certificate (api/lib/googleDrive.js).
        personalPhotoUrl: row.personal_photo_url || null,
        idPhotoUrl: row.id_photo_url || null,
        qualificationPhotoUrl: row.qualification_photo_url || null,
        courseStartDate: dayOf(row.course_start_date),
        courseEndDate: dayOf(row.course_end_date),
        suggestedStart: dayOf(row.suggested_start),
        suggestedEnd: dayOf(row.suggested_end),
        status: String(row.status || 'PENDING').toLowerCase(),
        payState: row.pay_state || null,
        price,
        systemPrice: systemPrice || null,
        // The price this certificate costs this client — the one the dialog and «المتبقي» use: the price agreed for it, else the list's, else its own.
        // The page shows this; systemPrice alone showed the list's figure next to a remaining worked out from the agreed one.
        due: due > 0 ? due : null,
        priceSource: certificateSource(pricing, { type: row.type, currency: row.currency, nationality: row.nationality, price }, agreed),
        paid,
        pending: Number(row.pending_amount) || 0,
        priorPaid: Number(row.prior_amount) || 0,
        remaining: due > 0 ? Math.max(0, certificateFeeLeft(paid, due)) : null,
        complete: certificateFeeCovered(paid, due),
        // The certificate's own fee, apart from the course: ✓ when the whole of it is in (a rounding leftover of one unit aside).
        feePaid: certificateFeeCovered(paid, due),
        // The course's share: { met, percent, paid, price } (null beyond the newest 300, or when the request has no course to measure).
        coursePaid: shares.has(String(row.id)) && shares.get(String(row.id)).known ? shares.get(String(row.id)) : null,
        // The name the certificate will carry when none was typed: the client's, if it is three names or more.
        nameSuggested: row.name_ar ? null : certificateNameOf(row.subscriber_name),
        currency: row.currency || 'EGP',
        collectionParty: collectionPartyOf(row),
        note: row.note || null,
        adminNote: row.admin_note || null,
        requestedAt: row.requested_at,
        issuedAt: row.issued_at,
        warehouseAt: row.warehouse_at || null,
        shippingAddress: row.shipping_address || null,
        governorate: row.shipping_governorate || null,
        shippedAt: dayOf(row.shipped_at),
        deliveredAt: row.delivered_at || null,
      };
    });
    // 29 Nov 2026: who moved each one last and when, and the last contact logged with its client (the page only: 50 rows, two queries).
    if (paging) {
      const changes = await lastChanges(pool, { tenantId: req.tenantId, kind: 'request', ids: items.map(item => item.id) });
      const contacts = await lastContacts(pool, { tenantId: req.tenantId, subscriberIds: items.map(item => item.subscriberId) });
      for (const item of items) {
        item.lastChange = changes.get(String(item.id)) || null;
        item.lastContact = item.subscriberId ? contacts.get(String(item.subscriberId)) || null : null;
      }
    }
    // A client on this page with no English name gets one made in the background (the list after shows it, marked «ترجمة تلقائية»).
    if (paging) {
      const unnamed = items.filter(item => !item.nameEn && item.subscriberId).map(item => item.subscriberId);
      if (unnamed.length) fillAutoEnglishNamesSoon(pool, { tenantId: req.tenantId, subscriberIds: unnamed });
    }
    res.json(paging ? { rows: items, ...paging } : items);
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// «تكملة البيانات» (8 Oct 2026): what the certificate states and the desk had no
// place to write — the English name, the national ID, the course's dates. Anyone
// on the certificates desk completes them (editing the request stays the
// managers'); the name and ID go back to the client's own record when it has none.
//
// «زر تعديل لبيانات شهادة العميل تظهر لكل مسئولين التحصيل او خدمه العملاء … يعدل
// اسم العميل علي الشهاده ويضيف الاسم بالانجليزي … والرقم القومي» (10 Oct 2026):
// the Arabic name printed on the certificate too, and the collection desk
// (manage_financial) as well as customer service (manage_certificates).
// «العنوان والمحافظة», kept on the request before it is shipped: «في الشحن» then asks for nothing (29 Nov 2026).
router.patch('/api/admin/certificate-requests/:id/address', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const checked = checkAddress(req.body, dateOnlyInTimeZone());
    if (!checked.ok) return res.status(400).json({ error: checked.error, code: checked.code });
    const [result] = await pool.query('UPDATE certificate_requests SET shipping_address=?, shipping_governorate=? WHERE id=? AND tenant_id=?', [checked.address, checked.governorate, req.params.id, req.tenantId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (error) { logger.error('[certificate-requests/address]', error.message); res.status(500).json({ error: 'Internal server error' }); }
});

// «مطلوبة للشحن» on and off: only a certificate that is in the warehouse.
router.patch('/api/admin/certificate-requests/:id/wanted', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  try {
    const on = req.body?.wanted === true;
    const [result] = await pool.query(
      `UPDATE certificate_requests SET wanted_at=${on ? 'NOW()' : 'NULL'}, wanted_by=? WHERE id=? AND tenant_id=?${on ? " AND status IN ('IN_WAREHOUSE','ISSUED','AT_BRANCH')" : ''}`,
      [on ? (actorName(req) || '').slice(0, 160) : null, req.params.id, req.tenantId]);
    if (!result.affectedRows) return res.status(409).json({ error: 'الشهادة دي مش في المخزن', code: 'NOT_IN_WAREHOUSE' });
    res.json({ ok: true, wanted: on });
  } catch (error) { logger.error('[certificate-requests/wanted]', error.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.put('/api/admin/certificate-requests/:id/client-data', requireAuth, requireAdminOrStaff, requireCertificateDataWriter, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const b = req.body || {};
    await conn.beginTransaction();
    const [[request]] = await conn.query(
      'SELECT * FROM certificate_requests WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE', [req.params.id, req.tenantId]);
    if (!request) { await conn.rollback(); return res.status(404).json({ error: 'Not found' }); }
    if (isCertificateDataRep(req)) {
      const [[client]] = await conn.query('SELECT assigned_sales_id, assigned_cs_id, lead_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [request.subscriber_id, req.tenantId]);
      if (!(await repMayWrite(conn, req, client))) { await conn.rollback(); return res.status(403).json({ error: ANOTHER_REPS }); }
    }
    const typedArabic = String(b.nameAr ?? '').trim();
    const arabic = typedArabic ? checkArabicName(typedArabic) : { ok: true, value: null };
    if (!arabic.ok) { await conn.rollback(); return res.status(400).json({ error: arabic.error.replace('اسم العميل بالعربي', 'الاسم على الشهادة') }); }
    const english = checkEnglishName(b.nameEn);
    if (!english.ok) { await conn.rollback(); return res.status(400).json({ error: english.error }); }
    // «مصري ولا لاء» (2 Dec 2026): the dialog asks; the answer is the client's and this request's. The request's price stays as it is (the desk
    // changes it from «تعديل»). Not sent: the request's own, as before.
    const sentNationality = String(b.nationality || '').trim().toUpperCase();
    if (sentNationality && !CERT_NATS.includes(sentNationality)) { await conn.rollback(); return res.status(400).json({ error: 'اختار جنسية العميل' }); }
    const nationalityNow = sentNationality || request.nationality;
    const egyptian = !nationalityNow || String(nationalityNow).toUpperCase() === 'EGYPTIAN';
    // The id the dialog was given and sent back unchanged is not judged again (routes/misc/clientCertificateData.js).
    const [[holder]] = request.subscriber_id ? await conn.query('SELECT national_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [request.subscriber_id, req.tenantId]) : [[null]];
    const plain = value => String(value ?? '').replace(/[\s-]/g, '');
    const unchangedId = plain(b.idNumber) === plain(holder?.national_id || request.id_number);
    const id = unchangedId ? { ok: true, value: null } : checkNationalId(b.idNumber, { egyptian });
    if (!id.ok) { await conn.rollback(); return res.status(400).json({ error: id.error }); }
    const date = value => (/^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : null);
    const start = date(b.courseStartDate);
    const end = date(b.courseEndDate);
    if (start && end && end < start) { await conn.rollback(); return res.status(400).json({ error: 'تاريخ النهاية قبل تاريخ البداية' }); }
    await conn.query(
      `UPDATE certificate_requests
          SET name_ar=COALESCE(?, name_ar), name_en=COALESCE(?, name_en), id_number=COALESCE(?, id_number)
        WHERE id=? AND tenant_id=?`,
      [arabic.value, english.value, id.value, request.id, req.tenantId]);
    // One end typed alone is judged against the one already kept.
    const kept = await datesOfItem(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, itemId: itemOfRequest(request) });
    if ((start || end) && (start || dayOf(kept.start) || '') && (end || dayOf(kept.end) || '') && (end || dayOf(kept.end)) < (start || dayOf(kept.start))) {
      await conn.rollback(); return res.status(400).json({ error: 'تاريخ النهاية قبل تاريخ البداية' });
    }
    await setItemDates(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, itemId: itemOfRequest(request), start, end, actor: actorName(req) });
    if (sentNationality && sentNationality !== String(request.nationality || '').toUpperCase()) {
      if (request.subscriber_id) await conn.query('UPDATE subscribers SET nationality=? WHERE id=? AND tenant_id=?', [sentNationality, request.subscriber_id, req.tenantId]);
      await conn.query('UPDATE certificate_requests SET nationality=? WHERE id=? AND tenant_id=?', [sentNationality, request.id, req.tenantId]);
    }
    if (request.subscriber_id && (arabic.value || english.value || id.value || start || end)) {
      // The id is the client's: it replaces theirs, and every request of theirs follows (lib/certificateData.js).
      await setClientNationalId(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, nationalId: id.value });
      // The English name is the client's: it replaces theirs and every certificate of theirs follows (lib/clientEnglishName.js).
      if (english.value) await setClientEnglishName(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, nameEn: english.value });
      // The Arabic name too: the client's, and their other certificates not printed yet follow (lib/certificateData.js setClientCertificateName).
      if (arabic.value) await setClientCertificateName(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, nameAr: arabic.value });
      await logClientEvent(conn, {
        tenantId: req.tenantId, subscriberId: request.subscriber_id, action: 'certificate_data', actor: actorName(req),
        label: `تعديل بيانات الشهادة${arabic.value && arabic.value !== request.name_ar ? ` · الاسم: ${arabic.value}` : ''}${english.value ? ` · ${english.value}` : ''}${id.value ? ' · الرقم القومي' : ''}${start ? ` · من ${start}` : ''}${end ? ` لـ ${end}` : ''}`,
      });
    }
    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (e?.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'الرقم القومي ده متسجل لعميل تاني' });
    if (e?.code === 'NATIONAL_ID_TAKEN') return res.status(409).json({ error: e.message, code: e.code });
    logger.error('[certificate-requests/client-data]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

// «زر تعديل للشهادات». What a request says — the name on it, its type, course,
// nationality, price, what was paid before the system, the box it was paid into
// and the desk's notes. The price stays fixed once a payment row is linked, as
// it always did; without one (the imported requests) it is the desk's to correct.
router.put('/api/admin/certificate-requests/:id/details', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  if (!isCertManager(req)) return res.status(403).json({ error: 'تعديل الشهادة للمديرين بس', code: 'MANAGERS_ONLY' });
  const conn = await pool.getConnection();
  try {
    const b = req.body || {};
    await conn.beginTransaction();
    const [[request]] = await conn.query(
      'SELECT * FROM certificate_requests WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE', [req.params.id, req.tenantId]);
    if (!request) { await conn.rollback(); return res.status(404).json({ error: 'Not found' }); }
    const [[linkedPayment]] = await conn.query(
      `SELECT p.id FROM payments p WHERE p.certificate_request_id=? AND p.tenant_id=? AND p.status='paid' AND p.deleted_at IS NULL LIMIT 1`,
      [request.id, req.tenantId]);
    const sets = [];
    const params = [];
    const changed = [];
    let repriceFor;
    let priceTyped;
    let priorTyped;
    let priceFromList = false;
    let movedTo = null;
    const pricingNow = await loadPricing(req.tenantId);
    const agreedNow = (await certificatePrices(conn, { tenantId: req.tenantId, subscriberIds: [request.subscriber_id] })).get(String(request.id)) || 0;
    const dueNow = certificateDue(pricingNow, request, agreedNow);
    const text = (key, column, label, max = 255) => {
      if (b[key] === undefined) return;
      const value = sanitize(String(b[key] ?? ''), max).trim() || null;
      if ((value || null) === (request[column] || null)) return;
      sets.push(`${column}=?`); params.push(value); changed.push(label);
    };
    text('nameAr', 'name_ar', 'الاسم بالعربي');
    // Typed and not a name the certificate can print: said, never kept on the request while every screen goes on showing the client's.
    if (String(b.nameEn ?? '').trim()) {
      const english = checkEnglishName(b.nameEn);
      if (!english.ok) { await conn.rollback(); return res.status(400).json({ error: english.error }); }
    }
    text('nameEn', 'name_en', 'الاسم بالإنجليزي');
    text('customName', 'custom_name', 'اسم الشهادة');
    const [[holderNow]] = request.subscriber_id ? await conn.query('SELECT name_en, national_id, branch FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [request.subscriber_id, req.tenantId]) : [[null]];
    const typedId = String(b.idNumber ?? '').replace(/[\s-]/g, '');
    const newId = typedId && typedId !== String(holderNow?.national_id || request.id_number || '').replace(/[\s-]/g, '');
    if (newId) {
      const id = checkNationalId(typedId, { egyptian: !(b.nationality ?? request.nationality) || String(b.nationality ?? request.nationality).toUpperCase() === 'EGYPTIAN' });
      if (!id.ok) { await conn.rollback(); return res.status(400).json({ error: id.error }); }
      text('idNumber', 'id_number', 'رقم البطاقة', 50);
      await setClientNationalId(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, nationalId: id.value });
    }
    text('collectionParty', 'collection_party', 'جهة التحصيل', 160);
    text('adminNote', 'admin_note', 'الملاحظات', 2000);
    if (b.type !== undefined) {
      const type = String(b.type || '').toUpperCase();
      if (!certificateTypeCodes(await loadPricing(req.tenantId)).has(type)) { await conn.rollback(); return res.status(400).json({ error: 'نوع شهادة غير معروف' }); }
      if (type !== String(request.type).toUpperCase()) { sets.push('type=?'); params.push(type); changed.push('نوع الشهادة'); }
    }
    if (b.nationality !== undefined) {
      const nationality = b.nationality ? String(b.nationality).toUpperCase() : null;
      if (nationality && !CERT_NATS.includes(nationality)) { await conn.rollback(); return res.status(400).json({ error: 'جنسية غير معروفة' }); }
      if (nationality !== (request.nationality || null)) {
        sets.push('nationality=?'); params.push(nationality); changed.push('الجنسية');
        // The group sets the price list that applies («لو كان دخلها غلط» — a client entered as Egyptian who is a non-Egyptian resident, or a Saudi):
        // with no price typed, the request is repriced from the list in its own currency, and a request that has not been paid yet moves to
        // the currency of the new group's list too. A price typed in the same save wins.
        repriceFor = nationality;
      }
    }
    if (b.courseId !== undefined) {
      // A course or a track («bundle:<id>», or its bare id as the lists answer it). What the request is already for — its own, or the one its payment names — is no change:
      // a track's id sent back was written into course_id, a foreign key to courses, and the save failed (1 Dec 2026).
      const typed = String(b.courseId || '').trim().replace(/^bundle:/, '') || null;
      if (typed !== (request.course_id || request.bundle_id || null) && typed !== (await itemOfCertificate(conn, { tenantId: req.tenantId, requestId: request.id })).id) {
        const [[track]] = typed ? await conn.query('SELECT id FROM bundles WHERE id=? AND tenant_id=? LIMIT 1', [typed, req.tenantId]) : [[null]];
        movedTo = track ? { courseId: null, bundleId: track.id } : { courseId: typed, bundleId: null };
        sets.push('course_id=?', 'bundle_id=?'); params.push(movedTo.courseId, movedTo.bundleId); changed.push('الكورس');
      }
    }
    for (const [key, column, label] of [['price', 'price', 'السعر'], ['paidAmount', 'paid_amount', 'المدفوع']]) {
      if (b[key] === undefined || b[key] === '') continue;
      const value = Number(b[key]);
      if (!Number.isFinite(value) || value < 0) { await conn.rollback(); return res.status(400).json({ error: `${label} لازم يكون رقم` }); }
      if (value === (column === 'price' ? dueNow : Number(request[column] || 0))) continue;
      // What was paid stays with the payment that carries it; the PRICE is the certificate's and is the managers' to correct even after it was paid
      // (its payments' expected price follows below).
      if (linkedPayment && column === 'paid_amount') { await conn.rollback(); return res.status(409).json({ error: `${label} مربوط بدفعة متسجلة — بيتعدل من الدفعة نفسها` }); }
      changed.push(label);
      if (column === 'price') priceTyped = value; // written below by the one price writer, which keeps the payments and the agreed price with it
      else priorTyped = value; // no payment is tied to it: it was paid before the system, and is written as that
    }
    if (repriceFor !== undefined && priceTyped === undefined) {
      const pricing = await loadPricing(req.tenantId);
      const type = String(b.type !== undefined ? b.type : request.type).toUpperCase();
      const atDokki = isPoundsOnly(holderNow?.branch);
      const pounds = await dokkiForeignPrice(conn, { tenantId: req.tenantId, branch: holderNow?.branch, type, nationality: repriceFor });
      if (pounds && (!linkedPayment || String(request.currency || 'EGP').toUpperCase() === 'EGP')) {
        changed.push('السعر'); // the client's own figure, so a later exchange rate leaves it
        if (String(request.currency || 'EGP').toUpperCase() !== 'EGP') { sets.push('currency=?'); params.push('EGP'); changed.push('العملة'); }
        priceTyped = pounds;
      } else if (!linkedPayment) {
        const resolved = atDokki
          ? { price: basePriceForCurrency(pricing, type, 'EGP', repriceFor) || null, currency: 'EGP' }
          : resolveCertificatePrice({ type, nationality: repriceFor, pricingConfig: pricing });
        if (resolved.price) {
          priceFromList = true; changed.push('السعر');
          if (resolved.currency && resolved.currency !== (request.currency || 'EGP')) { sets.push('currency=?'); params.push(resolved.currency); changed.push('العملة'); }
          priceTyped = resolved.price;
        }
      } else {
        const listed = basePriceForCurrency(pricing, type, request.currency || 'EGP', repriceFor) || 0;
        if (listed > 0 && listed !== dueNow) { priceFromList = true; changed.push('السعر'); priceTyped = listed; }
      }
    }
    if (!sets.length && priceTyped === undefined && priorTyped === undefined) { await conn.rollback(); return res.json({ ok: true, changed: [] }); }
    // The request moved to another course: the dates typed for it go with it, unless that course has its own.
    if (movedTo) {
      const was = await datesOfItem(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, itemId: itemOfRequest(request) });
      const itemId = movedTo.bundleId || movedTo.courseId || request.id;
      const now = await datesOfItem(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, itemId });
      await setItemDates(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, itemId, start: now.start || was.start, end: now.end || was.end, actor: actorName(req) });
    }
    if (sets.length) await conn.query(`UPDATE certificate_requests SET ${sets.join(', ')} WHERE id=? AND tenant_id=?`, [...params, request.id, req.tenantId]);
    if (priceTyped !== undefined) {
      if (priceTyped <= 0) { await conn.rollback(); return res.status(400).json({ error: 'السعر لازم يكون رقم أكبر من صفر' }); }
      await setCertificatePrice(conn, { tenantId: req.tenantId, requestId: request.id, price: priceTyped, own: !priceFromList, actor: actorName(req) });
    }
    if (priorTyped !== undefined) await setCertificatePriorPaid(conn, { tenantId: req.tenantId, requestId: request.id, amount: priorTyped, actor: actorName(req) });
    // «الاسم بالإنجليزي أنا مدخله قبل كده من صفحة الشهادات»: an English name typed on a request is the client's name, so it fills the blank on
    // their file too — the institute's certificate and every other one read it from there.
    const typedNameEn = b.nameEn === undefined ? '' : sanitize(String(b.nameEn ?? ''), 255).trim();
    if (request.subscriber_id && typedNameEn && typedNameEn !== (holderNow?.name_en || '')) {
      await setClientEnglishName(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, nameEn: typedNameEn });
    }
    if (request.subscriber_id) {
      await logClientEvent(conn, {
        tenantId: req.tenantId, subscriberId: request.subscriber_id, action: 'certificate_edited', actor: actorName(req),
        label: `تعديل شهادة: ${changed.join('، ')}`,
      });
    }
    await conn.commit();
    res.json({ ok: true, changed });
  } catch (e) {
    await conn.rollback().catch(() => {});
    if (e?.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'فيه طلب شهادة مفتوح بنفس النوع والكورس للعميل ده' });
    if (['NATIONAL_ID_TAKEN', 'CERTIFICATE_RATE_MISSING'].includes(e?.code)) return res.status(409).json({ error: e.message, code: e.code });
    logger.error('[certificate-details]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

router.post('/api/admin/certificate-requests', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  let conn;
  try {
    const b = req.body || {};
    const subscriberId = String(b.subscriberId || '').trim();
    const courseId = String(b.courseId || '').trim();
    const type = String(b.type || '').toUpperCase();
    const nationality = b.nationality ? String(b.nationality).toUpperCase() : null;
    if (!subscriberId || !courseId) return res.status(400).json({ error: 'subscriberId and courseId are required' });
    const pricingConfig = await loadPricing(req.tenantId);
    if (!certificateTypeCodes(pricingConfig).has(type)) return res.status(400).json({ error: 'Invalid certificate type' });
    // A type the price list prices nowhere (18 Dec 2026: the embassy attestations had no price and could be sold at any figure) is not asked for until it is priced;
    // «أخرى» and the institute's own certificate stay open, priced by a manager on the request before any money is taken (lib/certificatePayments.js decideCertificatePrice).
    if (!OPEN_UNPRICED_TYPES.has(type) && !(Number(b.price) > 0) && !typeIsPriced(pricingConfig, type)) return res.status(409).json({ error: UNPRICED_TYPE_MESSAGE, code: 'CERTIFICATE_TYPE_UNPRICED' });
    if (nationality && !CERT_NATS.includes(nationality)) return res.status(400).json({ error: 'Invalid nationality' });
    // A request an employee opens (a sales rep, a collection officer, the Dokki desk) carries the client's name in English and the course's start and end dates (23 Nov 2026):
    // the English name typed here, else the one already on the client's file.
    const [[holder]] = await pool.query('SELECT name_en, name_en_source, branch, national_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [subscriberId, req.tenantId]);
    const details = checkCertificateRequestDetails({ nameEn: b.nameEn || holder?.name_en, startDate: b.courseStartDate, endDate: b.courseEndDate });
    if (!details.ok) return res.status(400).json({ error: details.error, code: details.code });
    // The id typed here is the client's too (17 Dec 2026): it was kept on the request alone, unchecked, and the client's file and their next certificate never had it.
    const typedId = checkNationalId(b.idNumber, { egyptian: !nationality || nationality === 'EGYPTIAN' });
    if (!typedId.ok) return res.status(400).json({ error: typedId.error, code: 'INVALID_NATIONAL_ID' });

    conn = await pool.getConnection();
    await conn.beginTransaction();
    // 19 Nov 2026: a course held through a track is asked for as the track — once, whatever course of it; its completion is the track's.
    const track = await trackOfCourse(conn, { tenantId: req.tenantId, subscriberId, courseId });
    const [[eligible]] = await conn.query(
      `SELECT s.id
         FROM subscribers s
         JOIN enrollments e ON e.subscriber_id=s.id AND e.course_id=? AND e.tenant_id=s.tenant_id
          AND e.status='active' AND e.access_type='full'
         JOIN courses c ON c.id=e.course_id AND c.tenant_id=e.tenant_id AND c.deleted_at IS NULL
         JOIN course_completions cc ON cc.subscriber_id=s.id AND cc.course_id IN (e.course_id, ?)
          AND cc.tenant_id=s.tenant_id AND cc.status='active'
        WHERE s.id=? AND s.tenant_id=? AND s.deleted_at IS NULL
        LIMIT 1 FOR UPDATE`,
      [courseId, track || courseId, subscriberId, req.tenantId]
    );
    if (!eligible) {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(409).json({ error: 'Subscriber must have full enrollment and an active course completion' });
    }
    const trackRequest = track ? await trackRequestOf(conn, { tenantId: req.tenantId, subscriberId, bundleId: track, type }) : null;
    const [[duplicate]] = track
      ? [[trackRequest ? { id: trackRequest } : null]]
      : await conn.query(
        `SELECT id FROM certificate_requests
          WHERE tenant_id=? AND subscriber_id=? AND course_id=? AND type=?
            AND status <> 'DELIVERED'
          LIMIT 1 FOR UPDATE`,
        [req.tenantId, subscriberId, courseId, type]
      );
    if (duplicate) {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(409).json({ error: 'An active certificate request already exists', id: duplicate.id });
    }

    const suppliedPrice = b.price === undefined || b.price === null || b.price === '' ? null : Number(b.price);
    if (suppliedPrice !== null && (!Number.isFinite(suppliedPrice) || suppliedPrice < 0)) {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(400).json({ error: 'price must be a non-negative number' });
    }
    const atDokki = isPoundsOnly(holder?.branch);
    const inPounds = await dokkiForeignPrice(conn, { tenantId: req.tenantId, branch: holder?.branch, type, nationality });
    if (b.currency) assertBranchCurrency(holder?.branch, b.currency);
    const resolved = atDokki
      ? { price: inPounds || basePriceForCurrency(pricingConfig, type, 'EGP', nationality) || null, currency: 'EGP' }
      : resolveCertificatePrice({ type, nationality, pricingConfig });
    const finalPrice = suppliedPrice === null ? resolved.price : suppliedPrice;
    const finalCurrency = String(b.currency || resolved.currency || 'EGP').toUpperCase();
    if (!/^[A-Z]{3}$/.test(finalCurrency)) {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(400).json({ error: 'currency must be a 3-letter ISO code' });
    }
    const initialStatus = Number(finalPrice) > 0 ? 'PRICED' : 'PENDING';
    const requestId = require('crypto').randomUUID();
    // The name the client's certificates carry (subscribers.name_ar), else one made from their name.
    const [[named]] = await conn.query('SELECT name, name_ar FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [subscriberId, req.tenantId]);
    const nameForRequest = b.nameAr || named?.name_ar || certificateNameOf(named?.name);
    await withFreshCode(code => conn.query(
      `INSERT INTO certificate_requests
         (id, certificate_code, subscriber_id, course_id, bundle_id, type, custom_name, name_ar, name_en, name_en_source, nationality,
          id_number, status, price, paid_amount, currency, note, tenant_id, requested_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NOW())`,
      [requestId, code, subscriberId, track ? null : courseId, track, type, b.customName || null,
        nameForRequest,
        details.nameEn, b.nameEn ? 'staff' : holder?.name_en_source || null,
       nationality, typedId.value || holder?.national_id || null, initialStatus, finalPrice, finalCurrency, b.note || null, req.tenantId]
    ));
    if (inPounds && finalPrice > 0) await freezeDokkiPrice(conn, { tenantId: req.tenantId, subscriberId, requestId, price: finalPrice });
    // What the employee typed here is the client's (30 Nov 2026: a second spelling kept on the request alone was read by nobody, so it looked unsaved) — in one place only
    // (13 Dec 2026, the owner: «خليه مكان واحد فقط»): under the track, else the course, else the request itself, as every list reads it (ITEM_OF_REQUEST_SQL).
    await setItemDates(conn, { tenantId: req.tenantId, subscriberId, itemId: track || courseId || requestId, start: details.startDate, end: details.endDate, actor: actorName(req) });
    if (b.nameEn && details.nameEn !== holder?.name_en) await setClientEnglishName(conn, { tenantId: req.tenantId, subscriberId, nameEn: details.nameEn });
    if (typedId.value && typedId.value !== String(holder?.national_id || '').replace(/[\s-]/g, '')) await setClientNationalId(conn, { tenantId: req.tenantId, subscriberId, nationalId: typedId.value });
    await conn.commit();
    conn.release();
    conn = null;
    res.status(201).json({
      ok: true,
      id: requestId,
      status: initialStatus.toLowerCase(),
      price: finalPrice,
      paidAmount: 0,
      currency: finalCurrency,
    });
  } catch (e) {
    if (conn) {
      try { await conn.rollback(); } catch {}
      conn.release();
    }
    if (['CERTIFICATE_RATE_MISSING', 'DOKKI_POUNDS_ONLY', 'NATIONAL_ID_TAKEN'].includes(e?.code)) return res.status(e.statusCode || 409).json({ error: e.message, code: e.code });
    logger.error('[certificate-create]', e.message);
    if (e?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'An active certificate request already exists' });
    }
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.patch('/api/admin/certificate-requests/:id',
  requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'),
  validateBody({
    status: v => (isString(v, 30) && isOneOf((v || '').toUpperCase(), CERT_STATUSES)) || `status must be one of: ${CERT_STATUSES.join(', ')}`,
  }),
  async (req, res) => {
  let conn;
  try {
    const { status, notes, price, currency, issued_at } = req.body;
    const shipping = req.body.shipping && typeof req.body.shipping === 'object' ? req.body.shipping : {};
    if (!status) return res.status(400).json({ error: 'status required' });
    const normalizedStatus = status.toUpperCase();
    const normalizedPrice = price === undefined ? undefined : Number(price);
    if (normalizedPrice !== undefined && (!Number.isFinite(normalizedPrice) || normalizedPrice < 0)) {
      return res.status(400).json({ error: 'price must be a non-negative number' });
    }
    const normalizedCurrency = currency ? String(currency).toUpperCase() : undefined;
    if (normalizedCurrency && !/^[A-Z]{3}$/.test(normalizedCurrency)) {
      return res.status(400).json({ error: 'currency must be a 3-letter ISO code' });
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[request]] = await conn.query(
      'SELECT * FROM certificate_requests WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]
    );
    if (!request) {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(404).json({ error: 'Not found' });
    }
    const currentStatus = String(request.status).toUpperCase();
    if (currentStatus !== normalizedStatus && RETIRED_STAGES.includes(normalizedStatus)) {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(400).json({ error: 'الحالة دي اتلغت — استخدم زراير في الجهة، في المخزن، في الشحن، العميل استلم، مرتجع.', code: 'STATUS_RETIRED' });
    }
    if (currentStatus !== normalizedStatus && !CERT_TRANSITIONS.get(currentStatus)?.has(normalizedStatus)) {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(409).json({ error: `Invalid certificate status transition: ${currentStatus} -> ${normalizedStatus}` });
    }
    const [[linkedPayment]] = await conn.query(
      `SELECT id FROM payments
        WHERE certificate_request_id=? AND subscriber_id=? AND tenant_id=?
          AND status='paid' AND deleted_at IS NULL
        LIMIT 1`,
      [request.id, request.subscriber_id, req.tenantId]
    );
    const systemPrice = await certificatePrice(conn, req.tenantId, { nationality: request.nationality, type: String(request.type || '').toUpperCase(), currency: String(request.currency || 'EGP').toUpperCase() });
    const agreedPrice = (await certificatePrices(conn, { tenantId: req.tenantId, subscriberIds: [request.subscriber_id] })).get(String(request.id)) || 0;
    // A certificate already past payment that holds the whole of its own price
    // was paid in full when it got there: a later rise in the price list must
    // not lock its delivery steps — or a note saved on it.
    const paidAtItsPrice = POST_PAYMENT_STATUSES.has(currentStatus)
      && certificateFeeCovered(Number(request.paid_amount) || 0, Number(request.price) || 0);
    if (POST_PAYMENT_STATUSES.has(normalizedStatus) && !paidAtItsPrice && !fullyPaid(request, systemPrice, agreedPrice)) {
        await conn.rollback();
        conn.release();
        conn = null;
        const due = priceDue(request, systemPrice, agreedPrice);
        const paidSoFar = Number(request.paid_amount || 0);
        // Nothing paid at all is said as that (14 Nov 2026, «شهادات مرفوعة ومش مدفوع منها أي جزء»); the amounts travel with the refusal for the screen to show.
        return res.status(409).json({
          error: due > 0
            ? (paidSoFar > 0
              ? `الشهادة لسه مش مدفوعة كاملة — اتدفع ${paidSoFar.toLocaleString('en-US')} من ${due.toLocaleString('en-US')}. سجّل الباقي الأول («دفع»).`
              : `الشهادة ماتدفعش منها أي مبلغ (المطلوب ${due.toLocaleString('en-US')}) — مينفعش تتطلع قبل السداد. سجّل الدفعة الأول («دفع»).`)
            : 'الشهادة ملهاش سعر في السيستم — حدد سعرها الأول',
          code: 'CERTIFICATE_NOT_PAID',
          nothingPaid: due > 0 && paidSoFar <= 0,
          paid: paidSoFar, due, remaining: Math.max(0, due - paidSoFar),
        });
    }
    // «مش هتتحرك وتتنفذ وتروح الجهه قبل ما يبدا» (13 Dec 2026, the owner): a certificate asked for before its course starts waits for the start.
    if (PRE_START_STATUSES.has(currentStatus) && STARTS_THE_WORK.has(normalizedStatus)) {
      const kept = await datesOfItem(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, itemId: itemOfRequest(request) });
      const starts = String(kept.start || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(starts) && starts > cairoToday()) {
        await conn.rollback();
        conn.release();
        conn = null;
        return res.status(409).json({
          error: `الكورس لسه مبدأش (بيبدأ ${starts}) — الشهادة متتحركش للجهة قبل بداية الكورس.`,
          code: 'COURSE_NOT_STARTED', startsOn: starts,
        });
      }
    }
    // The work starts only when the client has paid 90% of the COURSE (the agreed price; the certificate's fee is separate).
    if (PRE_START_STATUSES.has(currentStatus) && STARTS_THE_WORK.has(normalizedStatus)) {
      const share = await courseShareFor(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, courseId: (await itemOfCertificate(conn, { tenantId: req.tenantId, requestId: request.id })).id });
      if (!share.known || !share.met) {
        await conn.rollback();
        conn.release();
        conn = null;
        const money = value => Number(value).toLocaleString('en-US');
        return res.status(409).json({
          error: !share.known
            ? 'الشهادة دي مش مربوطة بكورس — حدد الكورس بتاعها الأول («تعديل») عشان نقدر نتأكد إن العميل دفع 90% من الكورس.'
            : share.price
              ? `العميل دفع ${share.percent}% بس من سعر الكورس (${money(share.paid)} من ${money(share.price)}) — لازم يدفع 90% على الأقل قبل ما نبدأ شغل الشهادة.`
              : 'العميل مدفعش أي مبلغ من الكورس — لازم يدفع 90% على الأقل قبل ما نبدأ شغل الشهادة.',
          code: 'COURSE_NOT_PAID_ENOUGH',
          coursePaid: share.paid, coursePrice: share.price, percent: share.percent,
        });
      }
    }
    // «لما يكون ناقص بيانات لازم تبقي كامله الاول» (30 Nov 2026): judged here, so no screen and no bulk move passes it.
    if (currentStatus !== normalizedStatus && (NEEDS_DATA.has(normalizedStatus) || (PRE_START_STATUSES.has(currentStatus) && STARTS_THE_WORK.has(normalizedStatus)))) {
      const [[holder]] = request.subscriber_id ? await conn.query('SELECT name, name_en, national_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [request.subscriber_id, req.tenantId]) : [[null]];
      const dates = await datesOfItem(conn, { tenantId: req.tenantId, subscriberId: request.subscriber_id, itemId: itemOfRequest(request) });
      const missing = missingCertificateData({ nameEn: holder?.name_en || request.name_en, idNumber: holder?.national_id || request.id_number, nationality: request.nationality, ...dates });
      if (missing.length) {
        await conn.rollback();
        conn.release();
        conn = null;
        const name = holder?.name || request.name_ar || '';
        return res.status(409).json({ error: `العميل «${name}» ناقص بيانات: ${missing.join('، ')} — كمّلها الأول («تكملة البيانات»).`, code: 'CERTIFICATE_DATA_MISSING', missing });
      }
    }
    if ((linkedPayment || POST_PAYMENT_STATUSES.has(currentStatus))
      && ((normalizedPrice !== undefined && Number(normalizedPrice) !== Number(request.price))
        || (normalizedCurrency && normalizedCurrency !== String(request.currency || '').toUpperCase()))) {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(409).json({ error: 'Certificate price and currency are immutable after payment' });
    }

    const sets = ['status=?'];
    const params = [normalizedStatus];
    // «في الشحن» (23 Nov 2026): the client's detailed address, the governorate (one of Egypt's 27) and the day it was sent — taken here, kept on the request, and the client is on the shipping
    // company's sheet from then. The rule is lib/certificateShipping.js, shared with the institute certificates' desk.
    let refused = null;
    if (normalizedStatus === 'SHIPPED') {
      const checked = checkShipping(shipping, { address: request.shipping_address, governorate: request.shipping_governorate, day: dayOf(request.shipped_at) }, dateOnlyInTimeZone());
      if (!checked.ok) refused = { status: 400, body: { error: checked.error, code: checked.code } };
      else { sets.push('shipping_address=?', 'shipping_governorate=?', 'shipped_at=?'); params.push(checked.address, checked.governorate, checked.sentOn); }
    }
    if (refused) {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(refused.status).json(refused.body);
    }
    if (normalizedStatus === 'IN_WAREHOUSE' && currentStatus !== 'IN_WAREHOUSE') sets.push('warehouse_at=NOW()');
    if (normalizedStatus === 'DELIVERED' && currentStatus !== 'DELIVERED') sets.push('delivered_at=NOW()');
    // Moved on: no longer wanted from the warehouse.
    if (normalizedStatus !== currentStatus) sets.push('wanted_at=NULL', 'wanted_by=NULL');
    if (notes !== undefined) { sets.push('admin_note=?'); params.push(notes); }
    if (normalizedCurrency) { sets.push('currency=?'); params.push(normalizedCurrency); }
    if (issued_at) { sets.push('issued_at=?'); params.push(issued_at); }
    params.push(req.params.id, req.tenantId);

    // Issued only while the course still stands. A refund revokes the
    // enrolment and the completion, and that still stops a certificate. What
    // no longer stops one is a completion that was never recorded: a Dokki
    // client attends in the branch, and a request imported from the sheet was
    // for a course finished before the system — 254 of them sat «مدفوعة».
    if (['ISSUED', 'IN_WAREHOUSE', 'SHIPPED', 'AT_BRANCH', 'DELIVERED', 'RETURNED'].includes(normalizedStatus) && request.course_id) {
      const [[standing]] = await conn.query(
        `SELECT
           EXISTS(SELECT 1 FROM enrollments e WHERE e.subscriber_id=? AND e.course_id=? AND e.tenant_id=? AND e.status<>'active')
             AND NOT EXISTS(SELECT 1 FROM enrollments e WHERE e.subscriber_id=? AND e.course_id=? AND e.tenant_id=? AND e.status='active') AS course_taken,
           EXISTS(SELECT 1 FROM course_completions cc WHERE cc.subscriber_id=? AND cc.course_id=? AND cc.tenant_id=? AND cc.status<>'active')
             AND NOT EXISTS(SELECT 1 FROM course_completions cc WHERE cc.subscriber_id=? AND cc.course_id=? AND cc.tenant_id=? AND cc.status='active') AS completion_revoked`,
        [request.subscriber_id, request.course_id, req.tenantId, request.subscriber_id, request.course_id, req.tenantId,
          request.subscriber_id, request.course_id, req.tenantId, request.subscriber_id, request.course_id, req.tenantId]
      );
      if (Number(standing?.course_taken) || Number(standing?.completion_revoked)) {
        await conn.rollback();
        conn.release();
        conn = null;
        return res.status(409).json({ error: 'الكورس اتشال من العميل أو اكتماله اتلغى (استرداد مثلاً) — مينفعش تطلع شهادة عليه' });
      }
    }
    await conn.query(`UPDATE certificate_requests SET ${sets.join(',')} WHERE id=? AND tenant_id=?`, params);
    // The price is the client's own to agree: the one writer keeps the request, its payments and the agreed price together (lib/certificatePayments.js).
    if (normalizedPrice > 0 && normalizedPrice !== (Number(request.price) || 0)) {
      await setCertificatePrice(conn, { tenantId: req.tenantId, requestId: request.id, price: normalizedPrice, actor: actorName(req) });
    }
    // An institute certificate that is issued by hand has a completion under its own code, so the design opens,
    // the QR resolves and it is in the history (lib/instituteCertificates.js recordIssuedInstituteCertificate).
    if (['ISSUED', 'IN_WAREHOUSE', 'SHIPPED', 'AT_BRANCH', 'DELIVERED'].includes(normalizedStatus)) {
      await recordIssuedInstituteCertificate(conn, { ...request, status: normalizedStatus, issued_at: issued_at || request.issued_at });
    }
    if (currentStatus !== normalizedStatus) {
      await recordStatusChange(conn, { tenantId: req.tenantId, kind: 'request', id: request.id, from: currentStatus, to: normalizedStatus, req });
      await writeAuditEvent({
        action: 'certificate.status_changed', entityType: 'certificate_request', entityId: request.id, req, db: conn,
        metadata: { fromStatus: currentStatus, toStatus: normalizedStatus, governorate: normalizedStatus === 'SHIPPED' ? String(shipping.governorate ?? request.shipping_governorate ?? '') : undefined, shippedOn: normalizedStatus === 'SHIPPED' ? String(shipping.date || '') || undefined : undefined },
      });
    }
    if (currentStatus !== normalizedStatus && request.subscriber_id) {
      await logClientEvent(conn, {
        tenantId: req.tenantId, subscriberId: request.subscriber_id, action: 'certificate_status', actor: actorName(req),
        label: `شهادة: ${STATUS_AR[currentStatus] || currentStatus} ← ${STATUS_AR[normalizedStatus] || normalizedStatus}`,
      });
    }
    await conn.commit();
    conn.release();
    conn = null;
    // Lifecycle: notify the learner when their certificate is issued/delivered.
    if (['ISSUED', 'SHIPPED', 'AT_BRANCH', 'DELIVERED'].includes(normalizedStatus)) {
      setImmediate(async () => {
        try {
          const [[row]] = await pool.query(
            `SELECT s.name, s.email, s.phone, s.firebase_uid, ${ITEM_NAME_SQL} AS course_title
             FROM certificate_requests cr
             LEFT JOIN subscribers s ON s.id = cr.subscriber_id AND s.tenant_id=cr.tenant_id
             ${ITEM_JOINS}
             WHERE cr.id=? AND cr.tenant_id=? LIMIT 1`, [req.params.id, req.tenantId]);
          if (row?.email || row?.phone) {
            require('../lib/lifecycle').trigger(
              'certificate_ready',
              { name: row.name, email: row.email, phone: row.phone, courseTitle: row.course_title, tenantId: req.tenantId },
              { dedupeKey: `cert_ready:${req.params.id}` }
            );
            // To the client's own sign-in, never to a room named by an email (QA 56).
            if (row.firebase_uid) {
              publishRealtimeEvent('client:certificate-updated', {
                status: normalizedStatus,
                courseTitle: row.course_title,
                message: 'تم تحديث حالة الشهادة الخاصة بك.',
              }, { room: `user:${row.firebase_uid}` }).catch(() => {});
            }
          }
        } catch (e) { logger.warn('[lifecycle] certificate_ready failed:', e.message); }
      });
    }
    res.json({ ok: true });
  } catch (e) {
    if (conn) {
      try { await conn.rollback(); } catch {}
      conn.release();
    }
    logger.error('[certificate-update]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.delete('/api/admin/certificate-requests/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_certificates'), async (req, res) => {
  if (!isCertManager(req)) return res.status(403).json({ error: 'مسح الشهادة للمديرين بس', code: 'MANAGERS_ONLY' });
  let conn;
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    const [[request]] = await conn.query(
      'SELECT id, status FROM certificate_requests WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
      [req.params.id, req.tenantId]
    );
    if (!request) {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(404).json({ error: 'Not found' });
    }
    const [[linkedPayment]] = await conn.query(
      `SELECT id FROM payments
        WHERE certificate_request_id=? AND tenant_id=? AND deleted_at IS NULL
        LIMIT 1`,
      [req.params.id, req.tenantId]
    );
    const financiallyLinked = Boolean(linkedPayment) || POST_PAYMENT_STATUSES.has(String(request.status).toUpperCase());
    // «احذفهم وكل شيء»: the owner's account can delete a certificate that was paid for. The money stays in the books — the payment only stops pointing at a
    // request that is gone — and it is said so in the audit trail; without `force` a paid one is still refused.
    const force = req.query.force === '1' && Boolean(req.isSuperAdmin);
    if (financiallyLinked && !force) {
      await conn.rollback();
      conn.release();
      conn = null;
      return res.status(409).json({ error: 'الشهادة دي مدفوعة أو مربوطة بدفعة — لو عايز تمسحها فعلاً امسحها بتأكيد المدير (الدفعة هتفضل في الحسابات)', code: 'CERT_PAID_FORCE_REQUIRED' });
    }
    if (financiallyLinked) {
      await conn.query('UPDATE payments SET certificate_request_id=NULL WHERE certificate_request_id=? AND tenant_id=?', [req.params.id, req.tenantId]);
      await logFinancialAudit({ entityType: 'certificate_request', entityId: req.params.id, action: 'force_delete', oldData: { status: request.status }, newData: { unlinkedPayment: Boolean(linkedPayment) },
        actor: req.user?.email || req.user?.uid || 'system', tenantId: req.tenantId, db: conn, strict: true });
    }
    await conn.query('DELETE FROM certificate_requests WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    await conn.commit();
    conn.release();
    conn = null;
    res.json({ ok: true });
  } catch (e) {
    if (conn) {
      try { await conn.rollback(); } catch {}
      conn.release();
    }
    logger.error('[certificate-delete]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Customer certificate request → single source of truth = certificate_requests table ──
// (Previously the client wrote cert requests into crm_json.extraCertificateRequests, which the
//  admin never read → requests vanished. Now customers write to the same table the admin manages.)
/** May this client ask for a certificate: enrolled, completed, and paid for it (lib/coursePaid.js). */
async function certificateEligible(db, { tenantId, subscriberId, courseId, track = null }) {
  // A course held through a track: the track's completion and the track's money (19 Nov 2026, one certificate per track).
  const [[enrolled]] = await db.query(
    `SELECT e.id
       FROM enrollments e
       JOIN course_completions cc ON cc.subscriber_id=e.subscriber_id AND cc.course_id IN (e.course_id, ?) AND cc.tenant_id=e.tenant_id AND cc.status='active'
      WHERE e.subscriber_id=? AND e.course_id=? AND e.tenant_id=? AND e.status='active' LIMIT 1`,
    [track || courseId, subscriberId, courseId, tenantId]
  );
  return Boolean(enrolled) && (track ? hasPaidForBundle(db, { tenantId, subscriberId, bundleId: track }) : hasPaidForCourse(db, { tenantId, subscriberId, courseId }));
}

router.post('/api/me/certificate-request', requireAuth, async (req, res) => {
  try {
    const tenantId = req.tenantId || req.user?.tenant_id || 'tenant-default';
    const sub = await resolveSubscriberRow(req, ['id', 'name', 'name_ar', 'branch', 'name_en', 'name_en_source', 'national_id', 'nationality']);
    if (!sub) return res.status(403).json({ error: 'not_subscribed' });
    const b = req.body || {};
    const pricingConfig = await loadPricing(tenantId);
    const type = certificateTypeCodes(pricingConfig).has(String(b.type || '').toUpperCase()) ? String(b.type).toUpperCase() : 'OTHER';
    const nationality = CERT_NATS.includes(String(b.nationality || '').toUpperCase()) ? String(b.nationality).toUpperCase() : null;
    if (!b.courseId) return res.status(400).json({ error: 'courseId required' });
    if (!OPEN_UNPRICED_TYPES.has(type) && !typeIsPriced(pricingConfig, type)) return res.status(409).json({ error: 'certificate_type_unpriced', message: UNPRICED_TYPE_MESSAGE });
    const track = await trackOfCourse(pool, { tenantId, subscriberId: sub.id, courseId: b.courseId });
    const eligible = await certificateEligible(pool, { tenantId, subscriberId: sub.id, courseId: b.courseId, track });
    if (!eligible) return res.status(409).json({ error: 'certificate_not_eligible', message: 'يجب دفع وإتمام الكورس أولاً' });
    const trackRequest = track ? await trackRequestOf(pool, { tenantId, subscriberId: sub.id, bundleId: track, type }) : null;
    const [[duplicate]] = track ? [[trackRequest ? { id: trackRequest } : null]] : await pool.query(
      `SELECT id FROM certificate_requests
        WHERE tenant_id=? AND subscriber_id=? AND course_id=? AND type=?
          AND status <> 'DELIVERED'
        LIMIT 1`,
      [tenantId, sub.id, b.courseId, type]
    );
    if (duplicate) {
      return res.status(409).json({ error: 'certificate_request_exists', id: duplicate.id });
    }

    // The English name and the id are the client's, typed once (17 Dec 2026, the owner: «بتتسجل مرة وخلاص … ويسمع في حساب العميل»): this form kept
    // them on the request alone, so the client's file never had them and the next certificate asked again. One already on the client is theirs and
    // stands — an id on file is not replaced from here, and an English name an employee typed is not either (routes/auth/profile.js keeps the same rule).
    const english = checkEnglishName(b.nameEn);
    if (!english.ok) return res.status(400).json({ error: english.error, code: 'INVALID_NAME_EN' });
    const typedId = checkNationalId(b.idNumber, { egyptian: !nationality || nationality === 'EGYPTIAN' });
    if (!typedId.ok) return res.status(400).json({ error: typedId.error, code: 'INVALID_NATIONAL_ID' });
    const idOnFile = String(sub.national_id || '').trim() || null;
    const keepsName = english.value && (!sub.name_en || ['auto', 'client'].includes(sub.name_en_source));
    const keepsNationality = nationality && !sub.nationality; // the client's when nobody recorded one: the next form and the desk's booking start from it
    if ((typedId.value && !idOnFile) || keepsName || keepsNationality) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        if (typedId.value && !idOnFile) await setClientNationalId(conn, { tenantId, subscriberId: sub.id, nationalId: typedId.value });
        if (keepsName) await setClientEnglishName(conn, { tenantId, subscriberId: sub.id, nameEn: english.value, source: 'client' });
        if (keepsNationality) await conn.query('UPDATE subscribers SET nationality=? WHERE id=? AND tenant_id=? AND nationality IS NULL', [nationality, sub.id, tenantId]);
        await conn.commit();
      } catch (e) {
        await conn.rollback().catch(() => {});
        if (e?.code === 'NATIONAL_ID_TAKEN') return res.status(409).json({ error: 'الرقم القومي ده متسجل لحساب تاني — كلمنا على واتساب.', code: e.code });
        throw e;
      } finally { conn.release(); }
    }
    const requestNameEn = keepsName ? english.value : (sub.name_en || english.value || null);
    const requestIdNumber = idOnFile || typedId.value || null;

    const clientContext = await resolveClientContext(req);
    // No country means price by nationality, and if that cannot price it either
    // the row lands PENDING for an admin — never a refusal.
    const inPounds = await dokkiForeignPrice(pool, { tenantId, branch: sub.branch, type, nationality });
    const poundPrice = inPounds || basePriceForCurrency(pricingConfig, type, 'EGP', nationality) || null;
    const { price, currency, status } = isPoundsOnly(sub.branch)
      ? { price: poundPrice, currency: 'EGP', status: poundPrice ? 'PRICED' : 'PENDING' }
      : resolveCertificatePrice({ type, nationality, countryCode: clientContext.countryCode, pricingConfig });
    const requestId = require('crypto').randomUUID();
    if (inPounds) await freezeDokkiPrice(pool, { tenantId, subscriberId: sub.id, requestId, price: inPounds });
    await withFreshCode(code => pool.query(
      `INSERT INTO certificate_requests
         (id, certificate_code, subscriber_id, course_id, bundle_id, type, custom_name, name_ar, name_en, name_en_source, nationality, id_number, status, price, currency, note, tenant_id, requested_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [requestId, code, sub.id, track ? null : b.courseId, track, type, b.customName || null, b.nameAr || sub.name_ar || certificateNameOf(sub.name), requestNameEn, keepsName ? 'client' : (sub.name_en ? sub.name_en_source || null : null),
       nationality, requestIdNumber, status, price, currency,
       // Say so on the row when the country could not be resolved, so the admin
       // pricing a PENDING request knows this one was priced by nationality
       // alone rather than by where the customer actually was.
       [b.note, clientContext.locationResolved ? '' : 'الموقع الجغرافي غير محدد — التسعير بالجنسية']
         .filter(Boolean).join(' | ') || null,
       tenantId]
    ));
    res.json({ ok: true, id: requestId, status: status.toLowerCase(), price, currency });
  } catch (e) {
    if (e?.code === 'CERTIFICATE_RATE_MISSING') return res.status(409).json({ error: e.code, code: e.code, message: 'سعر الشهادة مش متاح دلوقتي — كلمنا على واتساب.' });
    logger.error('[route]', e.message);
    if (e?.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'certificate_request_exists' });
    }
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
module.exports.certificateEligible = certificateEligible;
module.exports.auditRequests = auditRequests;
