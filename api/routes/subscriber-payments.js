'use strict';
const { isCollectionJob } = require('../constants/permissions');
const { followClientIdentity } = require('../lib/clientIdentityCopies');
const { signerName } = require('../lib/staffNames');
const { canEditClientIdentity } = require('../lib/clientIdentityRight');
const { assertBranchCurrency } = require('../lib/branchCurrency');
const logger = require('../lib/logger');
const { createHash } = require('node:crypto');
const express = require('express');
const { refuseBranchManagers } = require('../lib/branchBooks');
const { paymentEgpSql } = require('../lib/paymentEgp');
const router  = express.Router();
const { uuidv4 } = require('../lib/id');
const { pool } = require('../lib/db');
const { queuePaymentReceipt } = require('../lib/paymentReceipt');
const { assertRegisteredBox, listedName, loadBoxCatalog, offeredBoxes } = require('../lib/boxCatalog');
const { sanitize } = require('../lib/helpers');
const { createNotification } = require('../lib/notification');
const { notifyPaymentOutcome } = require('../lib/paymentNotices');
const { recordPaymentCompensation } = require('../lib/paymentCompensation');
const { logPaymentAudit, postPaymentJournal, toPiastres } = require('../lib/finance');
const { ensureFreshFx, fxStaleError } = require('../lib/fxRefresh');
const { logLeadEvent } = require('../lib/crm');
const { convertLeadOfPayment, markLeadPaymentSent } = require('../lib/leadState');
const { logClientEvent } = require('../lib/clientHistory');
const { enqueueFinanceEvent } = require('../lib/financeOutbox');
const { enqueueEmailSequence } = require('../lib/emailSequence');
const { cleanDriveLink, cleanPhotoLinks } = require('../lib/googleDrive');
const { nextReceiptNo, receiptSeriesOf, stampPaymentNumber } = require('../lib/receiptNumbers');
const { requireAuth, requireAdminOrStaff, requirePermission, requireAnyPermission, requireSelfScope, holdsOwnerPowers } = require('../middleware/auth');
const { cairoDayOf, cairoToday } = require('../lib/dates');
const { branchIdForBranch, branchForId, normalizeBranch } = require('../lib/branches');
const { STOPPED_BRANCH_MESSAGE, disabledBranchKeys } = require('../lib/enabledBranches');
const { assertWritable } = require('../lib/periodLock');
const { agreedPrice, agreedPriceDetail, isItemPaymentType, keepPriceWhenOverpaid, setAgreedPrice } = require('../lib/agreedPrice');
const { planRetake } = require('../lib/courseRetake');
const { openCertificateRequest } = require('../lib/trackCertificates');
const { pickCollectionOfficer, subscriberMarket } = require('../lib/collectionDistribution');
const { hasPermission } = require('../constants/permissions');
const { applyCertificatePayment, decideCertificatePrice, setCertificatePrice } = require('../lib/certificatePayments');
const { itemRemaining, planFollowsMoney } = require('../lib/planFollowsMoney');
const { FinancialScopeError, financialRecordMatches, resolveFinancialScope } = require('../lib/financialScope');
const { grantCourseSelections, itemAccessOpen } = require('../lib/entitlements');
const { getNextClientCode } = require('../lib/mappers');
const { leadScope } = require('../lib/leadAccess');
const { canBookAnyClient } = require('../lib/bookingAccess');
const { cleanReference, assertReferenceFree, findReferenceOwner, referenceInUseMessage } = require('../lib/transactionReference');
const { completeForBranch, identitySpellings, isRealPhone, toIdentity } = require('../lib/phoneNumber');
const { clientHoldingPhone, phoneInUse, sharedPhoneSlot, recordSharedPhone } = require('../lib/phoneDuplicates');
const { VALID_BRANCHES } = require('../constants/permissions');
const { resolvePaymentAccess, accessModeOf, paidRatioOf } = require('../lib/paymentEntitlementAccess');
const { isCashMethod, linkTransfer } = require('../lib/incomingTransfers');
const { mustLinkTransfer, entryStatus, mayConfirm, CONFIRM_ROLE_REQUIRED } = require('../lib/paymentApprovalPolicy');
const { seatInOwnTransaction } = require('../lib/daqqiHousing');
const { paymentDateRefusal } = require('../lib/paymentDateWindow');
const { resolveTierPrice, PRICE_TIERS } = require('../lib/priceTiers');
const { priceMatches } = require('../lib/catalogPrice');
const { TIER_NATIONALITY, applyBookingIdentity, nationalIdIsEgyptian, validateBookingIdentity } = require('../lib/bookingIdentity');
const { takeIdOutOfNote } = require('../lib/nationalIdNote');
const { boundBranch, canTouchBranch } = require('../lib/physicalBranches');

const PRICE_TIER_KEYS = new Set(PRICE_TIERS.map(tier => tier.key));

/**
 * Money recorded from a collection account is the manager's to confirm —
 * «اي حجز لازم ميسمعش لحد ما المسئول يتاكد من المدفوعات ويربطه بتحويل» —
 * whatever the officer's grid says. Two collection officers on production hold
 * manage_financial, which settled their own bookings the moment they typed them.
 */
/** The archived, never-merged client file of this lead (by the lead, or the code the lead carries), back on the list inside the booking's transaction; else null. */
async function reviveArchivedFileOfLead(conn, tenantId, lead, req) {
  const [[file]] = await conn.query(
    `SELECT id,name,email,phone,lead_id,assigned_sales_id,assigned_sales_name,
            assigned_cs_id,assigned_cs_name,tenant_id,branch,branch_id,client_code
       FROM subscribers
      WHERE tenant_id=? AND deleted_at IS NOT NULL AND merged_into_id IS NULL
        AND (lead_id=? OR (?<>'' AND client_code=?))
      ORDER BY (lead_id=?) DESC, deleted_at DESC LIMIT 1 FOR UPDATE`,
    [tenantId, lead.id, String(lead.client_code || ''), String(lead.client_code || ''), lead.id]);
  if (!file) return null;
  await conn.query('UPDATE subscribers SET is_active=1, deleted_at=NULL, updated_at=NOW() WHERE id=? AND tenant_id=?', [file.id, tenantId]);
  await logClientEvent(conn, { tenantId, subscriberId: file.id, action: 'restored', label: 'رجع من الأرشيف: اتسجلت له دفعة حجز جديدة من الليد', actor: signerName(req) });
  return file;
}

// A lead a booking could not find, said in the desk's words: it moved to
// someone else, it is hidden, or it is gone. «Lead not found» was all a rep saw
// — the errors that showed «on some clients only».
async function leadMissing(tenantId, leadId) {
  const [[lead]] = await pool.query('SELECT hidden FROM leads WHERE tenant_id=? AND id=? LIMIT 1', [tenantId, leadId]).catch(() => [[null]]);
  if (!lead) return { error: 'العميل ده مش موجود — حدّث الصفحة.', code: 'LEAD_NOT_FOUND' };
  if (Number(lead.hidden) === 1) return { error: 'العميل ده مخفي — رجّعه الأول وبعدين سجّل الدفعة.', code: 'LEAD_HIDDEN' };
  return { error: 'العميل ده مبقاش معاك — اتنقل لحد تاني. حدّث الصفحة.', code: 'LEAD_MOVED' };
}

const reviewedByManager = req => !req.isSuperAdmin && isCollectionJob(req.staffRecord?.role);

const TRANSIENT_TX_ERRORS = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);
/** The lock one client's payments are written under, one at a time (a single payment, or a whole receipt). */
const paymentLockOf = (tenantId, key) => `payment:${createHash('sha256').update(`${tenantId}\0${key}`).digest('hex').slice(0, 48)}`;
const transactionBackoff = attempt => new Promise(resolve =>
  setTimeout(resolve, 25 * attempt + Math.floor(Math.random() * 25))
);

// ── The boxes the institute actually collects into ────────────────────────
//
// «وسيلة الدفع» in this system is the cash box: «خزنة الدقي», «فودافون كاش
// 2020», «اورانج كاش 7720» — a rail plus, usually, the last four digits of the
// account. الإعدادات ← وسائل الدفع owns the list, and on this tenant that key
// has never been saved, so every payment dialog fell back to a list written
// into the source: seven names, one of which («خزنة الفرع») has never taken a
// pound, and none of the ten boxes holding 124,000 EGP between them.
//
// A closed dropdown offering none of the boxes you use is not a settings
// problem the desk can see. So the dialog also asks what has been collected
// into before: whatever the admin has configured, plus every box with a paid
// payment against it. Ordered by money, because the box you reach for is
// nearly always the busy one.
//
// Same permission as recording a payment, deliberately. Gating this behind
// 'view_financial' would empty the dropdown for exactly the reception and
// sales staff who use it.
router.get('/api/admin/payment-boxes', requireAuth, requireAdminOrStaff, requirePermission('manage_payments'), async (req, res) => {
  try {
    // A branch's own desk is offered the boxes its branch has collected into, not every other place's box names (25 Nov 2026, logic sweep: the
    // Tagamoa desk was listed «خزنة الدقي» and «فيزا الدقي»).
    const bound = boundBranch(req);
    // One name per box (report 32a4b5df, H-03): «فودفوان كاس 1010» typed beside «فودافون كاش 1010» is one box the owner already merged, and the list read the raw
    // typed names, so the dialog offered the misspelling as a box of its own. The names are read through the boxes' own catalogue (lib/boxCatalog.js offeredBoxes).
    const [found] = await pool.query(
      `SELECT payment_method AS box, currency, COUNT(*) AS payments, SUM(${paymentEgpSql('payments')}) AS egp
         FROM payments
        WHERE tenant_id = ? AND status = 'paid'
          AND payment_method IS NOT NULL AND TRIM(payment_method) <> '' AND deleted_at IS NULL${bound ? ' AND branch_id = ?' : ''}
        GROUP BY payment_method, currency`,
      bound ? [req.tenantId, branchIdForBranch(bound)] : [req.tenantId],
    );
    const rows = offeredBoxes(found, await loadBoxCatalog(pool, req.tenantId).catch(() => null));
    // The dropdown needs the names, in order of money. What each box holds is the accounts' figure: sales and reception record payments and have no
    // «view_financial», so for them the totals are left out (25 Nov 2026, comparison report S7).
    const mayReadTotals = req.isSuperAdmin || hasPermission(req.staffRecord, 'view_financial');
    res.json(rows.map(row => (mayReadTotals
      ? { box: String(row.box), payments: Number(row.payments) || 0, egp: Math.round(Number(row.egp) || 0) }
      : { box: String(row.box) })));
  } catch (error) {
    logger.error({ err: error }, '[payment-boxes] failed');
    res.status(500).json({ error: 'تعذّر تحميل قائمة الخزائن' });
  }
});

/**
 * Record a payment — and, for a lead or a draft with no customer yet, the
 * customer. Also the approval of a collection account's new customer
 * (req.subscriberRequest, set by the approve route below): the same booking,
 * as the approver, in one transaction with the request's own status.
 */
// A2 (6 Dec 2026): recording a payment is a function of the request that says what to answer, { status, body }, so the payment correction and
// the request approval call it directly with no stand-in response object; the route below is the only place that writes to the response.
const answer = (status, body) => ({ status, body });
async function recordPayment(req, input = {}) {
  // What to record comes in `input`, said outright (A4, 9 Dec 2026); `req` is only who records it (their access, branch and name).
  const body = input.body || req.body || {};
  const correction = input.correction || null;
  // A receipt of several items is saved in ONE transaction (13 Dec 2026, the owner: «خلي كل الإيصال مع بعضه»; recordReceipt below): each item is
  // written on the receipt's connection, its reads see the items before it, and what is told or sent once it is saved waits for the receipt's commit.
  const shared = input.conn || null;
  const db = shared || pool;
  let conn;
  let receiptNo = null;
  let incomeNo = null;
  let planItem = null;
  let planBefore = null;
  try {
    let { subscriber_id } = body;
    const { payment } = body;
    const leadId = String(body.lead_id || '').trim();
    const subscriberDraft = body.subscriber || {};
    const createFromDraftRequested = !subscriber_id && !leadId && subscriberDraft && typeof subscriberDraft === 'object';
    if ((!subscriber_id && !leadId && !createFromDraftRequested) || !payment) {
      return answer(400, { error: 'بيانات الحجز ناقصة — اختر العميل وأدخل الدفعة وحاول تاني.', code: 'BOOKING_DATA_MISSING' });
    }
    // The national ID is the client's field, never text in the payment's note (plan item 2.11, lib/nationalIdNote.js): a note that carries
    // «ر.ق: …» gives it up, and the number — or one sent as its own field — fills the client's ID below, inside the payment's transaction.
    const idInNote = takeIdOutOfNote(payment.note ?? payment.notes);
    if (idInNote.nationalId) { payment.note = idInNote.note; delete payment.notes; }
    const typedNationalId = sanitize(String(payment.nationalId || payment.national_id || idInNote.nationalId || ''), 50).replace(/[\s-]/g, '') || null;
    // To the piastre: the column keeps two decimals, so a 100.005 typed here was stored as 100.01 while the journal booked 100.00.
    const paymentAmount = toPiastres(payment.amount);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0 || paymentAmount > 10000000) {
      return answer(400, { error: 'المبلغ لازم يكون رقم أكبر من صفر (وأقل من 10,000,000).', code: 'AMOUNT_INVALID' });
    }
    const paymentCurrency = String(payment.currency || 'EGP').toUpperCase();
    if (!['EGP', 'SAR', 'USD'].includes(paymentCurrency)) {
      return answer(400, { error: 'العملة دي مش مدعومة — اختر جنيه أو ريال أو دولار.', code: 'CURRENCY_UNSUPPORTED' });
    }
    const requestedStatus = String(payment.status || 'paid').toLowerCase();
    if (!['paid', 'pending'].includes(requestedStatus)) {
      return answer(400, { error: 'الدفعة اليدوية الجديدة لازم تكون «مدفوعة» أو «معلّقة» فقط.', code: 'STATUS_INVALID' });
    }
    // «تسكين» with the booking: a Dokki booking may name the round the client is seated
    // in. Checked before any money is recorded, so a stale round is told at once.
    const daqqiRoundId = String(body.daqqiRoundId || payment?.daqqiRoundId || '').trim();
    if (daqqiRoundId) {
      const [[round]] = await db.query(
        'SELECT id, branch FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1', [daqqiRoundId, req.tenantId]);
      // A round at another branch than this account's is not one it may seat into.
      if (!round || !canTouchBranch(req, round.branch)) return answer(400, { error: 'الروند اللي اخترته مش موجود — حدّث الصفحة واختار روند تاني' });
    }
    // Recording and approving money are separate responsibilities.
    const canApprovePayment = !reviewedByManager(req) && Boolean(
      req.isSuperAdmin || (req.staffRecord && hasPermission(req.staffRecord, 'manage_financial'))
    );
    const approvingRequest = input.approving || null;
    // 14 Nov 2026: only cash into the Dokki box is confirmed as it is typed, whoever types it (lib/paymentApprovalPolicy.js). A booking the accounts approve (a collection
    // officer's request) and a correction of a payment that was already confirmed keep the status they carry: the confirming was done by someone else, or earlier.
    const enteredMethod = sanitize(payment.paymentMethod || payment.payment_method || '', 100);
    const storedStatus = approvingRequest || correction ? requestedStatus : entryStatus(req, enteredMethod, requestedStatus);
    const scope = resolveFinancialScope(req, {
      requestedBranch: payment.branch || body.branch || null,
      allowAssigned: true,
    });
    // Customer service and the Dokki desk book any client they find (lib/bookingAccess.js); everyone else books their own.
    const bookAny = canBookAnyClient(req);
    // Validate subscriber exists — also fetch assigned_sales_id for commission lookup
    let createFromLead = false;
    let createFromDraft = false;
    let subRow;
    if (subscriber_id) {
      [[subRow]] = await db.query(
        `SELECT id,name,email,phone,lead_id,assigned_sales_id,assigned_sales_name,
                assigned_cs_id,assigned_cs_name,tenant_id,branch,branch_id,client_code
           FROM subscribers
          WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1`,
        [subscriber_id, req.tenantId]
      );
      if (!subRow) return answer(404, { error: 'العميل ده مش موجود أو اتشال من قاعدة العملاء — حدّث الصفحة.', code: 'SUBSCRIBER_NOT_FOUND' });
    } else if (leadId) {
      const accessScope = bookAny ? { none: false, sql: '', params: [] } : leadScope(req, 'l');
      if (accessScope.none) return answer(404, { error: 'مش متاح لك تسجّل دفعة على عملاء محتملين.', code: 'LEAD_OUT_OF_SCOPE' });
      const [[lead]] = await db.query(
        `SELECT l.id,l.client_code,l.name,l.email,l.phone,l.branch,l.branch_id,
                l.assigned_sales_id,l.assigned_sales_name,l.assigned_cs_id,l.assigned_cs_name,
                l.source,l.notes,l.tenant_id
           FROM leads l
          WHERE l.tenant_id=? AND l.id=? AND l.hidden=0${accessScope.sql}
          LIMIT 1`,
        [req.tenantId, leadId, ...accessScope.params]
      );
      if (!lead) return answer(404, await leadMissing(req.tenantId, leadId));
      const [[existing]] = await db.query(
        `SELECT id,name,email,phone,lead_id,assigned_sales_id,assigned_sales_name,
                assigned_cs_id,assigned_cs_name,tenant_id,branch,branch_id,client_code
           FROM subscribers
          WHERE tenant_id=? AND deleted_at IS NULL
            AND (lead_id=? OR (?<>'' AND phone=?) OR (?<>'' AND email = ?))
          ORDER BY created_at ASC LIMIT 1`,
        [
          req.tenantId, lead.id,
          String(lead.phone || ''), String(lead.phone || ''),
          String(lead.email || ''), String(lead.email || ''),
        ]
      );
      if (existing) {
        subscriber_id = existing.id;
        subRow = existing;
      } else {
        createFromLead = true;
        subscriber_id = uuidv4();
        const rawBranch = String(lead.branch || '').toUpperCase();
        const branch = VALID_BRANCHES.has(rawBranch) ? rawBranch : 'ONLINE_EGYPT';
        subRow = {
          ...lead,
          phone: completeForBranch(lead.phone, branch),
          id: subscriber_id,
          lead_id: lead.id,
          // NULL, not '' — see the note on the lead-conversion insert below.
          // This row is what the INSERT reads, so an empty address here is the
          // same refusal for the next person who has none.
          email: sanitize(subscriberDraft.email || lead.email || '', 255).toLowerCase() || null,
          branch,
          branch_id: lead.branch_id || branchIdForBranch(branch),
          client_code: lead.client_code || null,
        };
      }
    } else {
      if (!req.isSuperAdmin && !hasPermission(req.staffRecord, 'manage_subscribers')) {
        return answer(403, { error: 'مش من صلاحياتك تسجّل عميل جديد — اطلب من المسئول أو اختر عميل موجود.', code: 'CANNOT_CREATE_CLIENT' });
      }
      const safeName = sanitize(subscriberDraft.name || '', 300);
      const safeEmail = sanitize(subscriberDraft.email || '', 255).trim().toLowerCase();
      const typedPhone = sanitize(subscriberDraft.phone || '', 30).trim();
      if (!safeName || !typedPhone) {
        return answer(400, { error: 'اسم العميل ورقم التليفون مطلوبين لتسجيل عميل جديد.', code: 'NAME_PHONE_REQUIRED' });
      }
      // The branch, or the branch of whoever is recording it.
      //
      // «الفرع *» was a required choice on every booking, and the desk makes
      // the same one every time: reception at Dokki books Dokki, the online
      // desk books online. Refusing the booking over a field the person
      // recording it already answers by being who they are is a stop for
      // nothing — so their own branch stands in, and only an account with no
      // branch at all is asked.
      const rawBranch = String(subscriberDraft.branch || payment.branch || '').toUpperCase();
      const staffBranch = req.staffRecord?.branch_id ? branchForId(req.staffRecord.branch_id, '') : '';
      const branch = VALID_BRANCHES.has(rawBranch) ? rawBranch
        : (VALID_BRANCHES.has(staffBranch) ? staffBranch : null);
      if (!branch) {
        return answer(400, {
          error: 'اختر الفرع — حسابك مش مربوط بفرع، فمحتاجين نعرف الحجز ده تبع أنهي فرع.',
          code: 'BRANCH_REQUIRED',
        });
      }
      // A Saudi client's 05… gets its 966 before anything is compared or stored.
      // Stored as the identity (the ten digits of an Egyptian mobile — lib/phoneNumber.js), the form the
      // unique key and every duplicate check compare: «01157575809» and «1157575809» are one client.
      const safePhone = toIdentity(completeForBranch(typedPhone, branch)) || String(completeForBranch(typedPhone, branch) || '').trim();
      // The same number however it was written — «+966 50 123 4567», 0501234567,
      // 966501234567 — not just the exact text typed now.
      const spellings = [...new Set([safePhone, ...identitySpellings(safePhone)])].filter(Boolean);
      // «العميل بيجيب صاحبه … نفس رقم التليفون لحسابين»: a number another client holds may be given to a new person
      // only when staff names that client and says why (lib/phoneDuplicates.js); the account is then linked to it.
      let sharing = null;
      const sharedAsked = subscriberDraft.sharedPhone && typeof subscriberDraft.sharedPhone === 'object' ? subscriberDraft.sharedPhone : null;
      if (sharedAsked) {
        const verdict = await sharedPhoneSlot(db, { tenantId: req.tenantId, phone: safePhone, sharedWithId: String(sharedAsked.withId || ''), reason: sharedAsked.reason, relation: String(sharedAsked.relation || '') });
        if (!verdict.ok) return answer(verdict.status, verdict.body);
        sharing = { ...verdict, reason: String(sharedAsked.reason).trim().slice(0, 300), relation: String(sharedAsked.relation) };
      }
      const [[existing]] = await db.query(
        `SELECT id, name, client_code, phone, phone2, email, COALESCE(assigned_cs_name, assigned_sales_name) AS owner_name
           FROM subscribers
          WHERE tenant_id=? AND deleted_at IS NULL
            AND (${sharing ? '0' : "phone IN (?) OR phone2 IN (?) OR REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '') IN (?)"} OR (?<>'' AND email = ?))
          LIMIT 1`,
        sharing ? [req.tenantId, safeEmail, safeEmail] : [req.tenantId, spellings, spellings, spellings, safeEmail, safeEmail]
      );
      if (existing) {
        // Says who it is: «العميل مسجل من قبل» alone sent the desk searching.
        const sameNumber = existing.phone === safePhone || spellings.includes(String(existing.phone || '').replace(/\D/g, '')) || spellings.includes(String(existing.phone2 || ''));
        const who = `«${existing.name || 'عميل'}»${existing.client_code ? ` (كود ${existing.client_code})` : ''}`;
        return answer(409, {
          error: `العميل مسجل من قبل بنفس ${sameNumber ? 'رقم التليفون' : 'الإيميل'}: ${who}${existing.owner_name ? ` — المسئول عنه ${existing.owner_name}` : ''}. سجّل الدفعة على ملفه بدل تسجيله من جديد (زر «بحث»).`,
          code: 'SUBSCRIBER_EXISTS', existingId: existing.id, existingName: existing.name || null, existingCode: existing.client_code || null,
        });
      }
      createFromDraft = true;
      subscriber_id = uuidv4();
      subRow = {
        id: subscriber_id,
        name: safeName,
        email: safeEmail || null,
        phone: safePhone,
        phone_slot: sharing ? sharing.slot : 0,
        phone_shared_with: sharing ? sharing.primaryId : null,
        sharing,
        lead_id: null,
        assigned_sales_id: null,
        assigned_sales_name: null,
        assigned_cs_id: null,
        assigned_cs_name: null,
        tenant_id: req.tenantId,
        branch,
        branch_id: branchIdForBranch(branch),
        client_code: null,
      };
    }
    // A client being registered by this very booking belongs to nobody yet (assigned_* are null), so the
    // ownership rule can only refuse it — «مسئول تحصيل بيضيف مشترك جديد في الأونلاين بيقوله العميل مع موظف تاني
    // وهو أصلاً مش موجود». The branch the desk may book into is still enforced by resolveFinancialScope above.
    // A correction is the management's (routes/payment-corrections.js, lib/paymentCorrections.js canCorrectPayments, 17 Dec 2026): it re-records a payment
    // already taken, whoever the client is assigned to — the ownership rule is for booking new money.
    const correcting = Boolean(correction);
    if (!createFromDraft && !bookAny && !correcting && !financialRecordMatches(scope, subRow)) {
      return answer(403, { error: 'العميل ده خارج نطاق صلاحياتك في الدفع — ده عميل مسئول عنه موظف أو فرع تاني.', code: 'SUBSCRIBER_OUT_OF_SCOPE' });
    }
    // «متخليش السيستم يقبل عميل دفع بدون رقم تليفون حقيقي»: money is recorded
    // only against a client who can be reached. 29 paying clients had no real
    // number — none at all, or one too short to dial.
    if (!isRealPhone(completeForBranch(subRow.phone, subRow.branch))) {
      return answer(400, {
        error: 'لازم يكون للعميل رقم تليفون حقيقي قبل تسجيل أي دفعة — عدّل رقم العميل الأول (موبايل مصري أو رقم بكود الدولة).',
        code: 'PHONE_REQUIRED',
      });
    }
    const paymentTenantId = req.tenantId;
    // The branch this money was taken at, which is the one the desk chose.
    //
    // «الفرع *» was asked for on every booking and then ignored: the payment
    // was filed under whatever the client's own row carried, so a payment taken
    // at the Dokki desk from someone who signed up online was recorded as
    // online — and the vault, the branch P&L and محاسبة الدقي all read that
    // column. The client keeps their own branch; the payment carries where it
    // happened. resolveFinancialScope above has already refused a branch
    // outside what this account may touch.
    const chosenBranch = String(payment.branch || body.branch || '').toUpperCase();
    let paymentBranch = VALID_BRANCHES.has(chosenBranch)
      ? chosenBranch
      : (subRow.branch || 'ONLINE_EGYPT');
    let paymentBranchId = VALID_BRANCHES.has(chosenBranch)
      ? branchIdForBranch(chosenBranch)
      : (subRow.branch_id || branchIdForBranch(paymentBranch));
    try { assertBranchCurrency(paymentBranch, paymentCurrency); } catch (error) { return answer(error.status, { error: error.message, code: error.code }); }
    const id = String(payment.id || uuidv4()).slice(0, 100);
    const paymentType = (payment.paymentType || payment.payment_type || 'OTHER').toUpperCase();
    const validTypes = ['COURSE','CERTIFICATE','CONSULTATION','BOOK','CARNEH','OTHER'];
    const safeType = validTypes.includes(paymentType) ? paymentType : 'OTHER';
    // Only a course is paid in instalments: a carnet or a book sent as one was
    // stored as a course instalment and counted in every «أقساط» figure.
    if (safeType !== 'COURSE') payment.isInstallment = false;
    // A carnet or a book still names «الكورس المرتبط»; it is not that course's money.
    const paysForItem = isItemPaymentType(safeType);
    const certType = sanitize(payment.certType || payment.cert_type || '', 100) || null;
    const rawCertificateRequestId = String(
      payment.certId || payment.cert_id || payment.certReqId || payment.certificate_request_id || ''
    ).trim();
    if (rawCertificateRequestId.length > 36) {
      return answer(400, { error: 'طلب الشهادة المختار غير صالح — حدّث الصفحة واختاره تاني.', code: 'CERTIFICATE_REQUEST_INVALID' });
    }
    const suppliedCertificateRequestId = sanitize(rawCertificateRequestId, 36) || null;
    if (safeType === 'CERTIFICATE' && !suppliedCertificateRequestId && !certType) {
      return answer(400, { error: 'اختار نوع الشهادة (أو طلب شهادة موجود) قبل تسجيل دفعها', code: 'CERTIFICATE_TYPE_REQUIRED' });
    }
    let certificateRequestId = safeType === 'CERTIFICATE'
      ? (suppliedCertificateRequestId || uuidv4())
      : null;
    // A normal recorder can only attribute a payment to themselves. Finance
    // managers/admins may explicitly attribute it to another tenant staff member.
    const requestedStaffId = payment.staffId || payment.staff_id || null;
    // Falls back to whoever is signed in, rather than to nothing.
    //
    // A staff member without approval rights is always recorded as the taker —
    // that branch was already right. Anyone who *can* approve got
    // requestedStaffId instead, and the admin UI does not send one, so every
    // payment an admin or manager recorded stored a NULL staff_id. That is 264
    // of 287 payments on production, 92%, which makes per-staff revenue
    // meaningless by construction rather than by neglect.
    //
    // Attribution to another staff member still works: requestedStaffId wins
    // when it is given, and is validated against the tenant just below. Only the
    // empty case changes, from "nobody" to "the person who did it".
    //
    // An account with no staff row — the admin login is one — still resolves to
    // null, which is the honest answer for someone who is not staff.
    const resolvedStaffId = !canApprovePayment && req.staffRecord?.id
      ? req.staffRecord.id
      : (requestedStaffId || req.staffRecord?.id || null);
    let resolvedStaffName = null;
    if (resolvedStaffId) {
      const [[su]] = await db.query(
        'SELECT name FROM staff WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1',
        [resolvedStaffId, paymentTenantId]
      );
      if (!su) return answer(400, { error: 'الموظف المسجَّل عليه الدفعة مش تابع للمعهد ده.', code: 'STAFF_NOT_IN_TENANT' });
      resolvedStaffName = su.name || null;
    }

    // Whoever actually typed this, named. When management records a payment
    // without attributing it to a staff member there was no staff id, so
    // staff_name stayed null and the المنفذ column was blank — the one entry
    // where knowing who did it matters most.
    //
    // Deliberately only the name: staff_id drives commission attribution, and
    // an admin recording someone else's sale must not be paid for it.
    if (!resolvedStaffName) {
      resolvedStaffName = req.staffRecord?.name
        || req.user?.name
        || req.user?.email
        || null;
    }
    const VALID_SOURCES_SP = new Set(['web','staff','reception','daqqi','system']);
    const staffOwnedSource = req.staffRecord
      ? (String(req.staffRecord.role || '').toLowerCase().includes('reception') ? 'reception' : 'staff')
      : null;
    const resolvedSource = staffOwnedSource && !canApprovePayment
      ? staffOwnedSource
      : (VALID_SOURCES_SP.has(payment.source) ? payment.source : (staffOwnedSource || null));
    // The day the payment was taken, on Cairo's calendar. With nothing sent it
    // defaulted to the UTC day, which until 02:00/03:00 Cairo is still
    // yesterday; an instant ('…T22:30:00Z') was cut at its UTC date the same way.
    const submittedDate = payment.date || payment.at;
    const resolvedDate = submittedDate ? cairoDayOf(submittedDate) : cairoToday();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(resolvedDate)) {
      return answer(400, { error: 'تاريخ الدفعة غير صحيح.', code: 'PAYMENT_DATE_INVALID' });
    }
    // 12 Nov 2026, «مينفعش يعمل حجز بتاريخ لسه مجاش، ينفع يكون بتاريخ قديم لكن لسه مجاش لا»: a booking or a payment may be backdated, never dated ahead.
    // 2 Dec 2026: nor years back (lib/paymentDateWindow.js) — a correction keeping its payment's own day is not held to it again.
    const dateRefusal = paymentDateRefusal(resolvedDate, { req, today: cairoToday(), keeps: correction?.replacing?.day || null });
    if (dateRefusal) return answer(400, dateRefusal);
    const isPaid = storedStatus === 'paid';
    // A riyal or dollar payment is posted in pounds at today's rate. A stale
    // rate is fetched now; one that still cannot be had is said, not «500»
    // (lib/fxRefresh.js — Saudi and international bookings, 10 Oct 2026).
    if (isPaid && paymentCurrency !== 'EGP') {
      const fx = await ensureFreshFx(paymentTenantId, paymentCurrency);
      if (!fx.usable) {
        const stale = fxStaleError(paymentCurrency, fx.snapshot);
        return answer(stale.statusCode, { error: stale.message, code: stale.code });
      }
    }
    // A settled payment has to say how the money arrived.
    //
    // 192 paid rows on production carry no method, and one of them is why a
    // customer was shown «تم تأكيد الدفع 2800 جنيه» for a transfer nobody could
    // find: the row said paid, named no method, and appeared in no provider
    // report, so there was nothing to reconcile it against and no way to tell
    // whether the money had arrived. The modal draws the field as required and
    // will not submit without it, but an empty string arriving here became NULL
    // and was stored as paid regardless.
    //
    // Only a settled payment is held to it. A pending one is still being sorted
    // out, and that is exactly when the method may not be known yet.
    // One spelling per box: «فودافون كاش  7722» with two spaces was a second name for the same box (12 of December's payments, 9 Dec 2026 report item 3).
    let resolvedMethod = sanitize(payment.paymentMethod || payment.payment_method || '', 100).replace(/\s+/g, ' ').trim() || null;
    // Asked as paid by someone who could settle it, the method is still required even though only cash is stored settled now.
    if ((isPaid || (requestedStatus === 'paid' && canApprovePayment)) && !resolvedMethod) {
      return answer(400, { error: 'لازم تحدد طريقة الدفع قبل ما تأكد السداد. من غيرها مش هيبقى معروف الفلوس وصلت إزاي.' });
    }
    // «فقط اتعامل مع الخزن المسجله»: a payment into a box that is not on the institute's list, or in a currency that box does not hold, is refused.
    if (resolvedMethod) {
      // 25 Nov 2026: a branch manager records into her branch's own boxes only (lib/branchBooks.js), never «خزنة الإداري» or another branch's or company box.
      // Any registered box, a branch's staff included (the owner, 26 Nov 2026).
      try { await assertRegisteredBox(db, paymentTenantId, resolvedMethod, paymentCurrency); } catch (error) { if (error.status) return answer(error.status, { error: error.message, code: error.code }); throw error; }
      resolvedMethod = await listedName(db, paymentTenantId, resolvedMethod, paymentCurrency);
    }
    const courseId = payment.courseId || payment.course_id || null;
    const bundleId = payment.bundleId || payment.bundle_id || null;
    if (courseId && bundleId) return answer(400, { error: 'الدفعة تكون على كورس أو على باقة، مش الاتنين مع بعض.', code: 'COURSE_AND_BUNDLE' });
    // A COURSE payment has to name what was bought.
    //
    // 88 rows on production are payment_type COURSE with neither a course nor a
    // bundle — 238,731 EGP whose purpose cannot be answered from the data. Four
    // ways to recover it were tried and every one came back empty: none has an
    // item_title, none is a certificate, none links to a certificate request,
    // and not one belongs to a subscriber enrolled in exactly one course. The
    // history needs a person; this stops it growing.
    //
    // Only COURSE is held to it. CERTIFICATE carries its own request id, and
    // OTHER exists precisely for payments that fit nothing else.
    if (safeType === 'COURSE' && !courseId && !bundleId) {
      return answer(400, { error: '\u062f\u0641\u0639\u0629 \u0646\u0648\u0639\u0647\u0627 \u0643\u0648\u0631\u0633 \u0644\u0627\u0632\u0645 \u062a\u062d\u062f\u062f \u0627\u0644\u0643\u0648\u0631\u0633 \u0623\u0648 \u0627\u0644\u0628\u0627\u0642\u0629. \u0645\u0646 \u063a\u064a\u0631\u0647\u0645 \u0645\u0634 \u0647\u064a\u0628\u0642\u0649 \u0645\u0639\u0631\u0648\u0641 \u0627\u062a\u062f\u0641\u0639\u062a \u0645\u0642\u0627\u0628\u0644 \u0625\u064a\u0647.' });
    }
    // «لازم اي رفع فلوس يكون واضح لإيه … ازاي السيستم يقبل انه يدفع حاجه مجهوله ؟؟ لازم تترفض» (13 Dec 2026, the owner): an «other» payment
    // names what it is for too — a course or a track, an item, or at least a note that says it. One with none of them was taken.
    const saysWhatFor = Boolean(courseId || bundleId || String(payment.itemTitle || payment.item_title || '').trim() || String(payment.note || payment.notes || '').trim());
    if (safeType === 'OTHER' && !saysWhatFor) {
      return answer(400, { error: 'الدفعة دي مش واضحة لإيه — اختار الكورس أو البند، أو اكتب في الملاحظة الفلوس دي مقابل إيه.', code: 'PAYMENT_PURPOSE_REQUIRED' });
    }
    // A price typed from a collection account is not a price change: the
    // client's agreed price stands (lib/agreedPrice.js), and changing it is the
    // accounts' or the administration's.
    const suppliedExpected = reviewedByManager(req) ? null : (payment.courseExpected ?? payment.course_expected);
    const courseExpected = suppliedExpected == null ? null : Number(suppliedExpected);
    if (courseExpected != null && (!Number.isFinite(courseExpected) || courseExpected <= 0 || courseExpected > 10000000)) {
      return answer(400, { error: 'سعر الكورس المتفق عليه لازم يكون رقم أكبر من صفر.', code: 'EXPECTED_INVALID' });
    }
    // What the customer owes for this course, when nobody said.
    //
    // This used to fall back to the payment itself: a non-instalment payment of
    // any size wrote course_expected = that amount, so the row said "paid in
    // full" whatever the course costs. Everything downstream believes it —
    // entitlements grant full access on paid >= expected, the remaining-balance
    // column reads zero, and the collections list never shows them. Sixty-five
    // customers hold full access having paid less than their course's price,
    // one of them 690 against 3,400.
    //
    // The catalogue price is the honest default. An agreed price below list —
    // a discount, a partial enrolment — is exactly what supplying
    // courseExpected is for, and that still wins. Only when the catalogue has
    // no usable price does this fall back to the amount, because a course with
    // no price cannot say the payment was short.
    //
    // Nobody saying means the price the client already agreed — their own
    // price, else their booking's, else the catalogue (lib/agreedPrice.js). An
    // instalment used to record nothing here, so it could not open lectures in
    // proportion and the next payment on the course had no price to agree with.
    // «اختيار السعر الصح بيكون بعد اختيار الكورس والفرع»: the desk names the
    // tier (the branch, and for online Egypt the nationality) and whether the
    // client gets the discount price; the price itself comes from the
    // catalogue (lib/priceTiers.js), so a booking is never charged a figure
    // somebody typed. A figure the screen computed has to agree with it.
    const priceTier = String(payment.priceTier || '').toUpperCase() || null;
    // 26 Nov 2026, the owner (the fourth time): «التجمع واقف … ممنوع تبعتله عملاء». No booking puts a client, a payment or a branch price on a stopped branch
    // (lib/enabledBranches.js); an old client of that branch still pays what they owe — the payment's branch is then their own, not one chosen now.
    {
      const tierBranch = priceTier ? PRICE_TIERS.find(tier => tier.key === priceTier)?.branch : null;
      const placed = [
        VALID_BRANCHES.has(chosenBranch) ? chosenBranch : null,
        tierBranch,
        createFromLead || createFromDraft ? subRow.branch : null,
      ].filter(Boolean);
      const off = placed.length ? await disabledBranchKeys(paymentTenantId) : new Set();
      if (placed.some(branch => off.has(normalizeBranch(branch, null)))) {
        return answer(400, { error: STOPPED_BRANCH_MESSAGE, code: 'BRANCH_DISABLED' });
      }
    }
    // «رجع يظهر للمديرين ولحساب هنا فقط انه يدخل سعر مختلف للعميل»: a price set
    // for this client at booking, by someone allowed to (set_client_price),
    // stands instead of the branch price.
    const canSetClientPrice = Boolean(req.isSuperAdmin || hasPermission(req.staffRecord, 'set_client_price'));
    const clientPrice = payment.customPrice === true && courseExpected != null && canSetClientPrice;
    // What the client already holds for this item — their own price, else what their booking recorded (lib/agreedPrice.js). That is the server's
    // answer to «السعر كام؟»: a branch price, or a figure the screen sends, is only where a NEW item starts (7 Nov 2026: «سعر الكورس أحيانًا رقم في
    // صفحة العميل ورقم تاني عند زر دفع وحجز» — a booking opened as «حجز» was priced by the branch alone and overwrote the client's own price).
    const isRetake = payment.retake === true && safeType === 'COURSE';
    const itemNamed = Boolean(paysForItem && (courseId || bundleId));
    // No fallback when this read fails: the branch price would be taken and written over the client's own price (the fault above).
    const held = itemNamed && subscriber_id && !isRetake
      ? await agreedPriceDetail(db, { tenantId: paymentTenantId, subscriberId: subscriber_id, courseId, bundleId, currency: paymentCurrency })
      : null;
    const heldPrice = held && (held.source === 'client' || held.source === 'booking') ? held.price : null;
    const priceChangedResponse = price => answer(409, { error: 'السعر اتغير، افتح من جديد', code: 'PRICE_CHANGED', price });
    let tierPrice = null;
    if (priceTier && paysForItem && (courseId || bundleId)) {
      if (!PRICE_TIER_KEYS.has(priceTier)) return answer(400, { error: 'فئة السعر المختارة غير معروفة — حدّث الصفحة.', code: 'PRICE_TIER_UNKNOWN' });
      tierPrice = await resolveTierPrice(db, {
        tenantId: paymentTenantId,
        type: bundleId ? 'bundle' : 'course',
        itemId: bundleId || courseId,
        tier: priceTier,
        useDiscount: Boolean(payment.useDiscount),
        discountPct: Number(payment.discountPct) || 0,
      });
      if (!tierPrice) {
        return answer(400, {
          error: Number(payment.discountPct)
            ? 'نسبة الخصم دي مش مسموحة'
            : payment.useDiscount
            ? 'الكورس ده مالوش سعر خصم في الفرع ده'
            : 'الكورس ده مش متسعّر للفرع ده — حط سعره من صفحة الكورس الأول',
          code: 'TIER_NOT_PRICED',
        });
      }
      if (tierPrice.currency !== paymentCurrency) {
        return answer(400, { error: `السعر في الفرع ده بالـ${tierPrice.currency} — الدفعة لازم تكون بنفس العملة`, code: 'TIER_CURRENCY_MISMATCH' });
      }
      if (courseExpected != null && !clientPrice && !priceMatches(courseExpected, heldPrice ?? tierPrice.price)) return priceChangedResponse(heldPrice ?? tierPrice.price);
    }
    // «اسم العميل الحقيقي عربي ثلاثي … بالانجليزي … الرقم القومي»: taken with
    // every booking that names a tier, and the Arabic triple name is required.
    let bookingIdentity = null;
    const bookingClient = body.client || payment.client;
    // Whose name it is: an existing client's is customer service's and the administration's to change (lib/clientIdentityRight.js).
    const nameLocked = !createFromLead && !createFromDraft && !canEditClientIdentity(req);
    if (priceTier || bookingClient) {
      // The client's nationality decides which ID is asked for, not the price (lib/bookingIdentity.js nationalIdIsEgyptian).
      const [[holder]] = subscriber_id ? await db.query('SELECT nationality FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [subscriber_id, req.tenantId]) : [[null]];
      const checked = validateBookingIdentity(bookingClient, { egyptian: nationalIdIsEgyptian({ nationality: holder?.nationality, priceTier }), nameLocked });
      if (!checked.ok) return answer(400, { error: checked.error, code: checked.code });
      bookingIdentity = checked.identity;
    }
    let resolvedExpected = clientPrice ? courseExpected : heldPrice != null ? heldPrice : tierPrice ? tierPrice.price : courseExpected;
    // Without a branch tier, a figure that is not the server's (the client's price on file, else the catalogue's) is a change of price: recorded for an account
    // that may set one, refused for any other — the browser's number is never taken silently.
    let priceChange = clientPrice;
    const serverPrice = heldPrice ?? held?.price ?? null;
    if (!priceTier && !clientPrice && itemNamed && !isRetake && courseExpected != null && serverPrice != null && !priceMatches(courseExpected, serverPrice)) {
      // A price the client already holds is changed on purpose — the desk says so (customPrice) — never by a figure an old screen sent; a price nobody holds yet
      // (the catalogue's) may be set by an account that may set one.
      if (!canSetClientPrice || heldPrice != null) return priceChangedResponse(serverPrice);
      resolvedExpected = courseExpected;
      priceChange = true;
    }
    if (resolvedExpected == null && paysForItem && (courseId || bundleId)) {
      // Read before the transaction opens (through the pool), or on the receipt's connection, so an item sees the items saved before it.
      resolvedExpected = await agreedPrice(db, {
        tenantId: paymentTenantId, subscriberId: subscriber_id, courseId, bundleId, currency: paymentCurrency,
      }).catch(() => null);
    }
    if (resolvedExpected == null && !payment.isInstallment) resolvedExpected = paymentAmount;
    // «إعادة»: a course taken before, again, at 50% off (lib/courseRetake.js). Its price comes from the
    // catalogue and is added to what the client agreed for the course; the access they hold is left as it is.
    if (isRetake) {
      const plan = await planRetake(db, {
        tenantId: paymentTenantId, subscriberId: subscriber_id, courseId, bundleId, currency: paymentCurrency, amount: paymentAmount,
      });
      if (!plan.ok) return answer(plan.status, { error: plan.error, code: plan.code });
      resolvedExpected = plan.expected;
      payment.isInstallment = false;
      payment.note = [payment.note || payment.notes, plan.note].filter(Boolean).join(' | ');
    }
    // «خلي اي حجز جديد لعميل جديد غير السعر الرسمي بتاع الكورس يبقي اجباري يدخل سبب الخصم» (3 Dec 2026): a new client booked below the branch's own price
    // (its discount price, a percentage off, or a price of their own) says why, and the reason stays on the payment.
    // The discount itself, as a figure on the payment (4 Dec 2026 live test): it lived in the note's words alone, so no report could add it up.
    let discountAmount = null;
    if (tierPrice && !isRetake && heldPrice == null && resolvedExpected != null && Number(resolvedExpected) < Number(tierPrice.listPrice) - 0.001) {
      discountAmount = Math.round((Number(tierPrice.listPrice) - Number(resolvedExpected)) * 100) / 100;
      const [[paidBefore]] = createFromLead || createFromDraft ? [[null]] : await db.query(
        "SELECT 1 AS yes FROM payments WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL AND status<>'failed' LIMIT 1", [paymentTenantId, subscriber_id]);
      if (!paidBefore) {
        const reason = sanitize(String(payment.priceReason || '').trim(), 300);
        if (!reason) return answer(400, { error: `السعر أقل من السعر الرسمي (${tierPrice.listPrice}) — اكتب سبب الخصم`, code: 'DISCOUNT_REASON_REQUIRED', official: tierPrice.listPrice });
        const said = String(payment.note || payment.notes || '');
        if (!said.includes(reason)) payment.note = [said, `سبب الخصم: ${reason}`].filter(Boolean).join(' | ');
      }
    }
    if (courseId) {
      const [[course]] = await db.query(
        'SELECT id FROM courses WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1',
        [courseId, paymentTenantId]
      );
      if (!course) return answer(400, { error: 'الكورس المختار مش موجود — حدّث الصفحة واختاره تاني.', code: 'COURSE_NOT_FOUND' });
    }
    if (bundleId) {
      const [[bundle]] = await db.query(
        'SELECT id FROM bundles WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1',
        [bundleId, paymentTenantId]
      );
      if (!bundle) return answer(400, { error: 'الباقة المختارة مش موجودة — حدّث الصفحة واختارها تاني.', code: 'BUNDLE_NOT_FOUND' });
    }

    // A new customer from a collection account is a request, not a customer:
    // «لا يضاف حتي يراجع تحويله ومدفوعاته من حساب المسئول». Everything above
    // has checked it — the phone, the course, the amount — so what waits for
    // the manager is a booking that will go through as it is.
    if (reviewedByManager(req) && (createFromLead || createFromDraft)) {
      const requestId = uuidv4();
      const { password: _password, ...draftWithoutSecret } = subscriberDraft || {};
      // The round rides along, so the client is seated when the manager approves.
      const body = { lead_id: leadId || null, subscriber: draftWithoutSecret, payment: { ...payment, id: undefined }, ...(daqqiRoundId ? { daqqiRoundId } : {}) };
      await db.query(
        `INSERT INTO subscriber_requests
           (id, tenant_id, requested_by, requested_by_name, lead_id, name, phone, email, amount, currency, body_json)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [requestId, paymentTenantId, req.staffRecord.id, req.staffRecord.name || null, leadId || null,
          sanitize(subRow.name || '', 300), subRow.phone || null, subRow.email || null,
          paymentAmount, paymentCurrency, JSON.stringify(body)]
      );
      if (leadId) await markLeadPaymentSent({ tenantId: paymentTenantId, leadId, actor: req.staffRecord.name || req.user?.email || null, requestId, db }).catch(error => logger.warn('[subscriber-payments] lead status', error.message));
      const tellReview = async () => createNotification('payment', '🆕 عميل جديد مستني مراجعتك',
        `${req.staffRecord.name || 'مسئول تحصيل'} — ${sanitize(subRow.name || '', 120)} · ${paymentAmount} ${paymentCurrency}`,
        { requestId, tab: 'orders' }, paymentTenantId).catch(() => {});
      if (!shared) await tellReview();
      return Object.assign(answer(202, {
        ok: true, requestId, status: 'pending_review', approvalRequired: true, subscriberCreated: false,
        message: 'اتبعت للمسئول — العميل هيتضاف بعد ما يراجع التحويل ويعتمده',
      }), shared ? { afterCommit: tellReview } : {});
    }

    // ── Begin atomic transaction ──────────────────────────────────────────────
    for (let transactionAttempt = 1; ; transactionAttempt += 1) {
      let paymentLockName = null;
      try {
        // A receipt holds the client's lock and its transaction itself (recordReceipt).
        conn = shared || await pool.getConnection();
        if (!shared) {
          paymentLockName = paymentLockOf(paymentTenantId, subscriber_id);
          const [[lock]] = await conn.query('SELECT GET_LOCK(?, 5) AS acquired', [paymentLockName]);
          if (Number(lock?.acquired) !== 1) {
            const lockError = new Error('في دفعة تانية للعميل ده بتتسجل دلوقتي — استنى ثواني وجرّب تاني.');
            lockError.statusCode = 409;
            throw lockError;
          }
          await conn.beginTransaction();
        }
        await assertWritable(resolvedDate, conn, paymentTenantId);
        // A correction locks the payment it replaces first (routes/payment-corrections.js), in this same transaction.
        if (correction?.before) await correction.before(conn);
        // What was left on the item before this payment: its instalment plans follow from it once the payment is written (lib/planFollowsMoney.js).
        planItem = subscriber_id && (courseId || bundleId) && ['COURSE', 'BUNDLE'].includes(safeType) && !isRetake
          ? { tenantId: paymentTenantId, subscriberId: subscriber_id, courseId, bundleId } : null;
        planBefore = planItem ? await itemRemaining(conn, planItem) : null;

        // ── Refuse a payment identical to one already recorded ───────────────
        //
        // Sixteen rows on production were byte-identical to another: same
        // subscriber, amount, day, method, transaction id and note. 49,460 EGP
        // recorded twice, removed and reversed separately.
        //
        // The GET_LOCK above stops two requests racing, which is a different
        // problem: it does nothing about the same payment being entered twice
        // ten minutes apart, and that is what actually happened.
        //
        // Every distinguishing field is compared, deliberately. Six groups on
        // production share subscriber, amount and day and are genuine second
        // payments — سهر احمد ربيع paid 900 EGP twice on 2026-05-07 against two
        // courses with two transfer numbers. A looser check would refuse real
        // money, so the error says which field to vary.
        //
        // COALESCE on both sides because NULL = NULL is never true in SQL, and a
        // pair of NULL transaction ids is exactly the case that needs catching.
        //
        // Inside the transaction and after the lock: a check outside either
        // would be a read that another writer can invalidate before the insert.
        {
          const [[twin]] = await conn.query(
            `SELECT id FROM payments
              WHERE tenant_id = ? AND deleted_at IS NULL
                AND subscriber_id = ?
                AND amount = ?
                AND DATE(\`date\`) = DATE(?)
                AND COALESCE(payment_method, '') = COALESCE(?, '')
                AND COALESCE(transaction_id, '') = COALESCE(?, '')
                AND COALESCE(course_id, '')     = COALESCE(?, '')
                AND COALESCE(bundle_id, '')     = COALESCE(?, '')
                AND COALESCE(note, '')          = COALESCE(?, '')
                AND COALESCE(payment_type, '')  = COALESCE(?, '')
                AND COALESCE(cert_type, '')     = COALESCE(?, '')
                AND (? IS NULL OR COALESCE(certificate_request_id, '') = ?)
              LIMIT 1`,
            // The same expressions the INSERT below uses, so the check compares
            // what will actually be written rather than what was sent.
            [paymentTenantId, subscriber_id, paymentAmount, resolvedDate,
             sanitize(payment.paymentMethod || payment.payment_method || '', 100) || null,
             cleanReference(sanitize(payment.transactionId || payment.transaction_id || '', 191)),
             courseId || null, bundleId || null,
             sanitize(payment.note || payment.notes || '', 2000) || null,
             // QA report, 12 Dec 2026, item 4: two different certificates at one price on one day (the institute's at 700, then the
             // American board's at 700) were refused as one payment twice. What the payment is for tells them apart: its type, its
             // certificate type, and the request it pays when one is named (a new request is made after this check).
             safeType, certType, suppliedCertificateRequestId, suppliedCertificateRequestId]
          );
          if (twin) {
            const dupeError = new Error('\u062f\u0641\u0639\u0629 \u0645\u0637\u0627\u0628\u0642\u0629 \u062a\u0645\u0627\u0645\u0627\u064b \u0645\u0633\u062c\u0644\u0629 \u0628\u0627\u0644\u0641\u0639\u0644 \u0644\u0646\u0641\u0633 \u0627\u0644\u0639\u0645\u064a\u0644 \u0641\u064a \u0646\u0641\u0633 \u0627\u0644\u064a\u0648\u0645 \u2014 \u0628\u0646\u0641\u0633 \u0627\u0644\u0645\u0628\u0644\u063a \u0648\u0637\u0631\u064a\u0642\u0629 \u0627\u0644\u062f\u0641\u0639 \u0648\u0631\u0642\u0645 \u0627\u0644\u0639\u0645\u0644\u064a\u0629. \u0644\u0648 \u062f\u064a \u062f\u0641\u0639\u0629 \u062a\u0627\u0646\u064a\u0629 \u062d\u0642\u064a\u0642\u064a\u0629\u060c \u063a\u064a\u0651\u0631 \u0631\u0642\u0645 \u0627\u0644\u0639\u0645\u0644\u064a\u0629 \u0623\u0648 \u0627\u0644\u0645\u0644\u0627\u062d\u0638\u0629 \u0642\u0628\u0644 \u0627\u0644\u062d\u0641\u0638.');
            dupeError.statusCode = 409;
            throw dupeError;
          }
        }
        // ── Ask before a second payment for the same thing on the same day ──
        //
        // The check above refuses only a payment identical in every field. On the live data (14 Dec 2026) 49 groups shared the client, the
        // amount, the day and what the payment is for, and differed in the method, the operation number or the note: a payment typed twice
        // by two people, or once in cash and once as a transfer. The owner: «انها ما تتكرررش تاني». Some are real second payments (two
        // instalments of the same figure on one day), so this asks, it does not refuse: the desk is told which payment is already there
        // and saves again with sameDayTwinConfirmed. An approval (the request was the desk's question already) and a correction skip it.
        if (subscriber_id && !approvingRequest && !correction && payment.sameDayTwinConfirmed !== true) {
          const [[near]] = await conn.query(
            `SELECT id, payment_method, transaction_id, receipt_no, income_no, staff_name, status FROM payments
              WHERE tenant_id = ? AND deleted_at IS NULL AND subscriber_id = ?
                AND amount = ? AND currency = ? AND DATE(\`date\`) = DATE(?)
                AND status IN ('paid', 'pending')
                AND COALESCE(payment_type, '') = COALESCE(?, '')
                AND COALESCE(course_id, '')    = COALESCE(?, '')
                AND COALESCE(bundle_id, '')    = COALESCE(?, '')
                AND COALESCE(cert_type, '')    = COALESCE(?, '')
                AND (? IS NULL OR COALESCE(certificate_request_id, '') = ?)
              ORDER BY created_at ASC LIMIT 1`,
            [paymentTenantId, subscriber_id, paymentAmount, paymentCurrency, resolvedDate,
              safeType, courseId || null, bundleId || null, certType, suppliedCertificateRequestId, suppliedCertificateRequestId]);
          if (near) {
            // The number the client's payments list shows («إيصال رقم» = the income receipt, lib/clientView.js incomeNo): the warning named the branch's own
            // paper receipt (receipt_no) as «إيصال 717» while the list said «إيصال رقم 2553» for the same payment (18 Dec 2026 live test).
            const how = [near.payment_method, near.transaction_id ? `رقم العملية ${near.transaction_id}` : '',
              near.income_no ? `إيصال رقم ${near.income_no}` : (near.status === 'pending' ? 'لسه مستنية الاعتماد' : ''),
              near.receipt_no && String(near.receipt_no) !== String(near.income_no || '') ? `دفتر الفرع ${near.receipt_no}` : '',
              near.staff_name ? `سجّلها ${near.staff_name}` : ''].filter(Boolean).join('، ');
            const twinError = new Error(`فيه دفعة بنفس المبلغ لنفس العميل على نفس البند في نفس اليوم${how ? ` (${how})` : ''}. لو دي دفعة تانية فعلًا أكّد وهتتسجل، ولو هي نفس الدفعة متسجلهاش تاني.`);
            twinError.statusCode = 409;
            twinError.code = 'SAME_DAY_TWIN';
            twinError.existing = { id: near.id, paymentMethod: near.payment_method || null, transactionId: near.transaction_id || null,
              receiptNo: near.receipt_no || null, incomeNo: near.income_no != null ? Number(near.income_no) : null, staffName: near.staff_name || null, status: near.status };
            throw twinError;
          }
        }
        // 3 Dec 2026, the owner: «اي دفعه اكبر من المتبقي خصوصا في مدفوعات قبل السيستم لازم نقبلها لانها مدفوعات غير موكدة» — a payment above what is left on the item is
        // taken, not refused (the money paid before the system is not proven, so «what is left» is not either); the payment screen asks before it is saved.
    if (createFromDraft) {
      const [[racedSubscriber]] = await conn.query(
        `SELECT id FROM subscribers
          WHERE tenant_id=? AND deleted_at IS NULL
            AND ((phone=? AND phone_slot=?) OR (?<>'' AND email = ?))
          LIMIT 1 FOR UPDATE`,
        [paymentTenantId, subRow.phone, subRow.phone_slot || 0, String(subRow.email || ''), String(subRow.email || '')]
      );
      if (racedSubscriber) {
        const error = new Error('الرقم أو الإيميل ده اتسجل على عميل تاني في نفس اللحظة — حدّث الصفحة وسجّل الدفعة عليه.');
        error.statusCode = 409;
        throw error;
      }
      const rep = approvingRequest
        ? { id: approvingRequest.requested_by, name: approvingRequest.requested_by_name }
        : await pickCollectionOfficer(conn, paymentTenantId, {
          market: subscriberMarket({ latestCurrency: paymentCurrency, branch: subRow.branch }), branch: subRow.branch, registeredBy: req.staffRecord?.id,
        });
      const clientCode = await getNextClientCode(conn, paymentTenantId);
      subRow.assigned_cs_id = rep?.id || null;
      subRow.assigned_cs_name = rep?.name || null;
      subRow.client_code = clientCode;
      await conn.query(
        `INSERT INTO subscribers
           (id,tenant_id,client_code,name,email,phone,phone_slot,phone_shared_with,is_active,branch,branch_id,
            assigned_cs_id,assigned_cs_name,notes,source,crm_json,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?,NOW(),NOW())`,
        [
          subscriber_id, paymentTenantId, clientCode, subRow.name, subRow.email, subRow.phone, subRow.phone_slot || 0, subRow.phone_shared_with || null,
          subRow.branch, subRow.branch_id, subRow.assigned_cs_id, subRow.assigned_cs_name,
          sanitize(subscriberDraft.notes || subscriberDraft.note || '', 2000) || null,
          sanitize(subscriberDraft.source || 'reception', 100) || 'reception',
          JSON.stringify({
            createdWithPayment: true,
            createdBy: req.user?.email || req.staffRecord?.name || 'staff',
          }),
        ]
      );
      if (subRow.sharing) await recordSharedPhone(conn, { tenantId: paymentTenantId, newId: subscriber_id, newName: subRow.name, sharing: subRow.sharing, actor: req.staffRecord?.name || req.user?.email || 'staff' });
      // «رقمين لنفس العميل»: a second number typed with the booking, in the same form, never one a client holds.
      const draftPhone2 = toIdentity(completeForBranch(sanitize(subscriberDraft.phone2 || '', 30), subRow.branch)) || null;
      if (draftPhone2 && draftPhone2 !== toIdentity(subRow.phone)) {
        const holder = await clientHoldingPhone(conn, { tenantId: paymentTenantId, phones: [draftPhone2], exceptId: subscriber_id });
        if (holder) {
          const refusal = phoneInUse(holder);
          await conn.rollback();
          conn.release();
          conn = null;
          return answer(refusal.status, refusal.body);
        }
        await conn.query('UPDATE subscribers SET phone2=? WHERE id=? AND tenant_id=?', [draftPhone2, subscriber_id, paymentTenantId]);
      }
    }
    if (createFromLead) {
      const accessScope = bookAny ? { none: false, sql: '', params: [] } : leadScope(req, 'l');
      const [[lockedLead]] = await conn.query(
        `SELECT l.id,l.client_code,l.name,l.email,l.phone,l.branch,l.branch_id,
                l.assigned_sales_id,l.assigned_sales_name,l.assigned_cs_id,l.assigned_cs_name,
                l.source,l.notes
           FROM leads l
          WHERE l.tenant_id=? AND l.id=? AND l.hidden=0${accessScope.sql}
          LIMIT 1 FOR UPDATE`,
        [paymentTenantId, leadId, ...accessScope.params]
      );
      if (!lockedLead) {
        const missing = await leadMissing(paymentTenantId, leadId);
        const error = new Error(missing.error);
        error.statusCode = 404;
        throw error;
      }
      let [[racedSubscriber]] = await conn.query(
        `SELECT id,name,email,phone,lead_id,assigned_sales_id,assigned_sales_name,
                assigned_cs_id,assigned_cs_name,tenant_id,branch,branch_id,client_code
           FROM subscribers
          WHERE tenant_id=? AND deleted_at IS NULL
            AND (lead_id=? OR (?<>'' AND phone=?) OR (?<>'' AND email = ?))
          ORDER BY created_at ASC LIMIT 1 FOR UPDATE`,
        [
          paymentTenantId, lockedLead.id,
          String(lockedLead.phone || ''), String(lockedLead.phone || ''),
          String(lockedLead.email || ''), String(lockedLead.email || ''),
        ]
      );
      // The lead's own client file in the archive (lib/leadState.js archives a client whose only booking payment was refused, and keeps its code): booking again
      // brings that file back. A new file with the lead's code was refused by uq_subs_tenant_code — six 409s for C157982 on 3 Dec 2026.
      racedSubscriber = racedSubscriber || await reviveArchivedFileOfLead(conn, paymentTenantId, lockedLead, req);
      if (racedSubscriber) {
        if (!bookAny && !financialRecordMatches(scope, racedSubscriber)) {
          const error = new Error('Subscriber is outside your payment scope');
          error.statusCode = 403;
          throw error;
        }
        subscriber_id = racedSubscriber.id;
        subRow = racedSubscriber;
        createFromLead = false;
        // Another request created this client while we were working. Their row
        // decides where they belong, but the branch chosen for this payment
        // still decides where the money is filed.
        if (!VALID_BRANCHES.has(chosenBranch)) {
          paymentBranch = subRow.branch || 'ONLINE_EGYPT';
          paymentBranchId = subRow.branch_id || branchIdForBranch(paymentBranch);
        }
      } else {
        let csId = approvingRequest?.requested_by || lockedLead.assigned_cs_id || null;
        let csName = approvingRequest ? approvingRequest.requested_by_name : (lockedLead.assigned_cs_name || null);
        if (!csId) {
          const rep = await pickCollectionOfficer(conn, paymentTenantId, {
            market: subscriberMarket({ latestCurrency: paymentCurrency, branch: lockedLead.branch }), branch: paymentBranch, registeredBy: req.staffRecord?.id,
          });
          if (rep) { csId = rep.id; csName = rep.name; }
        }
        const clientCode = lockedLead.client_code || await getNextClientCode(conn, paymentTenantId);
        // NULL, not ''. subscribers carries UNIQUE (tenant_id, email), and one
        // row already holds the empty string — so every booking for somebody
        // without an email after that one was refused with «الدفعة دي متسجلة
        // بالفعل», four attempts in a row, over a field the desk left blank.
        // Measured in the production log: Duplicate entry 'tenant-default-'
        // for key 'uq_subs_tenant_email'. The same rule the phone column has
        // carried since subscriberProvisioningPhone.test.js.
        const email = sanitize(subscriberDraft.email || lockedLead.email || '', 255).toLowerCase() || null;
        const nationalId = sanitize(subscriberDraft.nationalId || subscriberDraft.national_id || '', 50) || null;
        const crmJson = JSON.stringify({
          source: lockedLead.source || 'lead_conversion',
          convertedFromLeadId: lockedLead.id,
          convertedAt: new Date().toISOString(),
          assignedSalesId: lockedLead.assigned_sales_id || null,
          assignedSalesName: lockedLead.assigned_sales_name || null,
          assignedCollectionId: csId,
          assignedCollectionName: csName,
        });
        // One number, one client: a lead whose number a client already holds is that client.
        const numberHolder = await clientHoldingPhone(conn, { tenantId: paymentTenantId, phones: [lockedLead.phone] });
        if (numberHolder) {
          const refusal = phoneInUse(numberHolder);
          await conn.rollback();
          conn.release();
          conn = null;
          return answer(refusal.status, refusal.body);
        }
        await conn.query(
          `INSERT INTO subscribers
             (id,tenant_id,client_code,lead_id,name,email,phone,national_id,is_active,
              branch,branch_id,assigned_sales_id,assigned_sales_name,assigned_cs_id,
              assigned_cs_name,notes,source,crm_json,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,NOW(),NOW())`,
          [
            subscriber_id, paymentTenantId, clientCode, lockedLead.id,
            sanitize(lockedLead.name, 300), email,
            toIdentity(lockedLead.phone) || null, nationalId,
            paymentBranch, paymentBranchId,
            lockedLead.assigned_sales_id || null, lockedLead.assigned_sales_name || null,
            csId, csName, sanitize(lockedLead.notes || '', 2000) || null,
            lockedLead.source || 'lead_conversion', crmJson,
          ]
        );
        subRow = {
          ...lockedLead,
          id: subscriber_id,
          lead_id: lockedLead.id,
          client_code: clientCode,
          email,
          assigned_cs_id: csId,
          assigned_cs_name: csName,
          tenant_id: paymentTenantId,
          branch: paymentBranch,
          branch_id: paymentBranchId,
        };
      }
    }
    if (bookingIdentity) {
      await applyBookingIdentity(conn, {
        tenantId: paymentTenantId,
        subscriberId: subscriber_id,
        identity: bookingIdentity,
        nationality: TIER_NATIONALITY[priceTier] || null,
        // a client opened by somebody else meanwhile (the lead's race above) is an existing one
        nameLocked: nameLocked || (!createFromLead && !createFromDraft && !canEditClientIdentity(req)),
      });
      if (canEditClientIdentity(req) || createFromLead || createFromDraft) subRow.name = bookingIdentity.nameAr || subRow.name;
    }
    // An ID typed with the payment (not a booking's identity, which is written above) fills the client's empty ID field. One already on the
    // client is theirs and stays; one another client holds is refused, as the booking's is (lib/bookingIdentity.js applyBookingIdentity).
    if (typedNationalId && !bookingIdentity?.nationalId && subscriber_id) {
      const [[other]] = await conn.query(
        'SELECT name, client_code FROM subscribers WHERE tenant_id=? AND national_id=? AND id<>? AND deleted_at IS NULL LIMIT 1',
        [paymentTenantId, typedNationalId, subscriber_id]);
      if (other) {
        throw Object.assign(new Error(`الرقم القومي ده متسجل لعميل تاني: ${other.name || ''}${other.client_code ? ` (${other.client_code})` : ''}`),
          { status: 409, statusCode: 409, code: 'NATIONAL_ID_TAKEN' });
      }
      await conn.query("UPDATE subscribers SET national_id=? WHERE id=? AND tenant_id=? AND (national_id IS NULL OR national_id='')",
        [typedNationalId, subscriber_id, paymentTenantId]);
    }
    // «ليه عند حجز شهادة جديدة مش بيظهر اوبشن الشهادات لغير المصريين المقيمين في مصر»: the certificate is priced by the CLIENT's
    // nationality (lib/certificatePayments.js), and the desk had no way to say a client is a non-Egyptian living in Egypt. The booking
    // can now carry it, and it is kept on the client, so this one and the next certificate are priced from the right list.
    const certNationality = String(payment.certNationality || '').trim().toUpperCase();
    if (safeType === 'CERTIFICATE' && ['EGYPTIAN', 'NON_EGYPTIAN_EGYPT'].includes(certNationality) && subscriber_id) {
      await conn.query('UPDATE subscribers SET nationality=? WHERE id=? AND tenant_id=?', [certNationality, subscriber_id, paymentTenantId]);
    }
    if (safeType === 'CERTIFICATE') {
      // The certificate's full price is the server's — the one agreed for this client's certificate, else the price list's. The figure the dialog
      // states is a price change, recorded only for an account that may set a client's price and refused (409) for anyone else (lib/certificatePayments.js).
      const [[holder]] = await conn.query('SELECT nationality FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [subscriber_id, paymentTenantId]);
      // An instalment that names no request pays the open one of its course or track — it is not a second certificate (lib/trackCertificates.js).
      const payingRequestId = suppliedCertificateRequestId
        || await openCertificateRequest(conn, { tenantId: paymentTenantId, subscriberId: subscriber_id, courseId, bundleId, type: certType, currency: paymentCurrency });
      if (payingRequestId) certificateRequestId = payingRequestId;
      const decided = await decideCertificatePrice(conn, paymentTenantId, {
        requestId: payingRequestId, subscriberId: subscriber_id, type: String(certType || '').toUpperCase(), currency: paymentCurrency,
        nationality: holder?.nationality || null, stated: courseExpected, canSetPrice: canSetClientPrice,
      });
      const certActor = req.staffRecord?.name || req.user?.name || req.user?.email || null;
      if (decided.own && decided.existing) await setCertificatePrice(conn, { tenantId: paymentTenantId, requestId: certificateRequestId, price: decided.price, actor: certActor });
      await applyCertificatePayment({
        id,
        subscriber_id,
        course_id: courseId,
        bundle_id: bundleId,
        name_en: sanitize(payment.nameEn || payment.name_en || '', 120) || null,
        course_start_date: String(payment.courseStartDate || payment.course_start_date || '').slice(0, 10) || null,
        course_end_date: String(payment.courseEndDate || payment.course_end_date || '').slice(0, 10) || null,
        amount: paymentAmount,
        currency: paymentCurrency,
        date: resolvedDate,
        note: sanitize(payment.note || payment.notes || '', 2000) || null,
        cert_type: certType,
        certificate_request_id: certificateRequestId,
        price: decided.price,
      }, conn, paymentTenantId, { settle: isPaid, requireDetails: true, replacing: Boolean(correction) });
      if (decided.own && !decided.existing) await setCertificatePrice(conn, { tenantId: paymentTenantId, requestId: certificateRequestId, price: decided.price, actor: certActor });
      if (decided.price) resolvedExpected = decided.price;
    }

    // The branch's own receipt number, taken in this transaction (lib/receiptNumbers.js): Dokki and
    // Tagamoa run 1, 2, 3…, and a payment that rolls back gives its number back. Online has none.
    // A transfer's operation number is written once: refused here with the payment it is already on (lib/transactionReference.js).
    await assertReferenceFree(conn, { tenantId: paymentTenantId, reference: payment.transactionId || payment.transaction_id });
    receiptNo = await nextReceiptNo(conn, { tenantId: paymentTenantId, branch: paymentBranch });
    await conn.query(
      `INSERT INTO payments
         (id, subscriber_id, course_id, bundle_id, amount, currency, payment_type, payment_method,
          transaction_id, is_installment, course_expected, date, note, status, staff_id, staff_name,
           from_account, sender_name, proof_url, source, item_title, cert_type, certificate_request_id, tenant_id, branch, branch_id, receipt_no, discount)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        id, subscriber_id,
        courseId, bundleId,
        paymentAmount,
        paymentCurrency,
        safeType,
        resolvedMethod,
        cleanReference(sanitize(payment.transactionId || payment.transaction_id || '', 191)),
        payment.isInstallment ? 1 : 0,
        resolvedExpected,
        resolvedDate,
        sanitize(payment.note || payment.notes || '', 2000) || null,
        storedStatus,
        resolvedStaffId,
        resolvedStaffName,
        sanitize(payment.fromAccountNumber || payment.from_account || '', 100) || null,
        sanitize(payment.senderName || payment.sender_name || '', 255) || null,
        // The transfer's screenshot the desk attached (9 Dec 2026): the accountant opens it from the payment instead of asking «ابعتيلي صورة التحويل»
        // — a quarter of November's refusals. Only a Drive link this system made (lib/googleDrive.js); anything else is dropped.
        cleanDriveLink(payment.proofUrl || payment.proof_url || payment.photos?.transfer),
        resolvedSource,
        sanitize(payment.itemTitle || payment.item_title || '', 255) || null,
        certType,
        certificateRequestId,
        paymentTenantId,
        paymentBranch,
        paymentBranchId,
        receiptNo,
        discountAmount,
      ]
    );
    incomeNo = await stampPaymentNumber(conn, { tenantId: paymentTenantId, paymentId: id, amount: paymentAmount });
    // Paid above the item's price: the price is kept, so the extra shows as the client's credit. Not on a correction: its original still counts until it is voided below.
    if (paysForItem && !correction) await keepPriceWhenOverpaid(conn, { tenantId: paymentTenantId, subscriberId: subscriber_id, courseId: bundleId ? null : courseId, bundleId, currency: paymentCurrency, paymentId: id, amount: paymentAmount, expected: resolvedExpected });

    // The pictures asked for with a certificate or a carnet (lib/googleDrive.js):
    // only their Drive LINKS are kept, on the client's file, and a later request
    // reuses them. A link that is not a Drive file's is dropped, not stored.
    const photoLinks = cleanPhotoLinks(payment.photos);
    if (photoLinks.personal || photoLinks.id || photoLinks.qualification) {
      await conn.query(
        `UPDATE subscribers SET personal_photo_url = COALESCE(?, personal_photo_url), id_photo_url = COALESCE(?, id_photo_url),
                qualification_photo_url = COALESCE(?, qualification_photo_url)
          WHERE id = ? AND tenant_id = ?`,
        [photoLinks.personal, photoLinks.id, photoLinks.qualification, subscriber_id, paymentTenantId]);
    }

    // A price the desk entered is the client's price for the item from now on,
    // on every payment for it and on the client — so the online table, the
    // next instalment and the collections list all read the same number, and
    // an instalment at the new price does not disagree with the booking's. An
    // instalment with no price brings the item's rows to the agreed one too,
    // so the access check below never finds two prices for one course.
    if (resolvedExpected != null && (priceChange || isRetake || payment.isInstallment || (heldPrice == null && (courseExpected != null || tierPrice)))
      && (courseId || bundleId) && ['COURSE', 'BUNDLE'].includes(safeType)) {
      await setAgreedPrice(conn, {
        tenantId: paymentTenantId, subscriberId: subscriber_id, courseId, bundleId, price: resolvedExpected,
        actor: req.staffRecord?.name || req.user?.name || req.user?.email || null, explicit: priceChange, currency: paymentCurrency, followPlans: false,
      });
    }
    // The item's plans, once, for the price and the payment together: a paid payment pays their earliest open instalments.
    if (planItem) {
      await planFollowsMoney(conn, {
        ...planItem, before: planBefore,
        payment: isPaid ? { id, amount: paymentAmount, currency: paymentCurrency, day: resolvedDate } : null,
      });
    }

    // Auto-create enrollment when payment is paid and a course/bundle is specified
    // access_type = 'full' only if NOT an installment payment AND amount covers the full expected price
    // access_type = 'limited' (preview-only) for partial/installment payments until fully paid
    // A retake leaves the access the client holds as it is — but a client whose course is closed (its year ran out, or it was taken off) and who pays
    // to take it again was given nothing: paid, and able to open nothing (17 Dec 2026, «دفع ومش قادر يفتح حاجة»). Then the retake opens it like any payment.
    const retakeReopens = isRetake && isPaid && paysForItem && (courseId || bundleId)
      && !(await itemAccessOpen(conn, { tenantId: paymentTenantId, subscriberId: subscriber_id, courseId: bundleId ? null : courseId, bundleId }));
    if (isPaid && paysForItem && (courseId || bundleId) && (!isRetake || retakeReopens)) {
      let enrollAccessType = 'full';
      let enrollPaidRatio = null;
      // An instalment is measured against the price; so is a booking that paid less
      // than it — a deposit opens the first payment's videos, not the whole course.
      if (payment.isInstallment || Number(resolvedExpected) > 0) {
        const resolved = await resolvePaymentAccess({
          db: conn,
          tenantId: paymentTenantId,
          subscriberId: subscriber_id,
          courseId,
          bundleId,
          currentPaymentId: id,
          currentAmount: paymentAmount,
          currency: paymentCurrency,
          expectedAmount: resolvedExpected,
          lenient: !payment.isInstallment,
        });
        enrollAccessType = accessModeOf(resolved);
        enrollPaidRatio = paidRatioOf(resolved);
      }
      await grantCourseSelections({
        tenantId: paymentTenantId, subscriberId: subscriber_id,
        selections: [{
          courseId: bundleId ? `bundle:${bundleId}` : courseId,
          accessType: enrollAccessType,
          // Was a flat 2 lectures for every partial payer. The ratio sizes it
          // against the course's own published count instead, so an instalment
          // opens what it paid for rather than the same two either way.
          lectureLimit: null,
          paidRatio: enrollPaidRatio,
        }],
        branchId: paymentBranchId, source: 'manual_payment',
        actor: req.user?.email || 'staff',
      }, conn);
    }
    // Post double-entry journal inside the same transaction. A paid payment is
    // not financially complete unless the accounting entry is persisted too.
    if (isPaid) {
      const rawAmt = paymentAmount;
      const journalId = await postPaymentJournal({
        paymentId: id, amount: rawAmt, currency: payment.currency, payType: safeType,
        date: resolvedDate, actor: req.user?.email || 'system', tenantId: paymentTenantId,
      }, conn);
      if (!journalId) throw new Error('Payment journal posting failed');
      await recordPaymentCompensation({
        paymentId: id,
        tenantId: paymentTenantId,
        commissionStaffId: subRow.assigned_sales_id || resolvedStaffId || null,
        actor: resolvedStaffId || req.user?.email || 'system',
      }, conn);
    }

    // P1 CLOSED: the crm_json.paymentHistory dual-write was removed here. The
    // payments table is the single source of truth — every reader (stafflists,
    // admin/subscribers, client views) builds paymentHistory from the payments
    // table, and the crm_json fallback was proven dead (0 subscribers relied on
    // it). Legacy front-paths that still PATCH crm_json with payment entries are
    // converged INTO payments by the auto-sync in admin/subscribers.js.
    let linkedLeadId = subRow.lead_id || null;
    if (!linkedLeadId && (subRow.email || subRow.phone)) {
      // Each half by its own index, then the one row locked. Wrapped in LOWER(TRIM()) under an OR, the search read every lead of the institute — seven seconds on
      // 600,000 — and locked each one it read, so a second payment waited for the first (1 Dec 2026).
      const halves = [['email', subRow.email], ['phone', subRow.phone]].map(([column, value]) => [column, String(value || '').trim()]).filter(([, value]) => value);
      const [[matchingLead]] = halves.length ? await conn.query(
        `${halves.map(([column]) => `(SELECT id, created_at FROM leads WHERE tenant_id=? AND hidden=0 AND ${column}=?)`).join(' UNION ')} ORDER BY created_at DESC LIMIT 1`,
        halves.flatMap(([, value]) => [paymentTenantId, value])
      ) : [[]];
      const [[lockedLead]] = matchingLead ? await conn.query('SELECT id FROM leads WHERE id=? AND tenant_id=? AND hidden=0 FOR UPDATE', [matchingLead.id, paymentTenantId]) : [[]];
      linkedLeadId = lockedLead?.id || null;
      if (linkedLeadId) {
        await conn.query('UPDATE subscribers SET lead_id=? WHERE id=? AND tenant_id=? AND lead_id IS NULL', [linkedLeadId, subscriber_id, paymentTenantId]);
        await followClientIdentity(conn, { tenantId: paymentTenantId, subscriberId: subscriber_id });
      }
    }
    if (isPaid && linkedLeadId) {
      await convertLeadOfPayment({
        tenantId: paymentTenantId, leadId: linkedLeadId, db: conn,
        actor: req.user?.email || req.staffRecord?.name || 'payment',
        reason: 'Lead converted after paid subscriber payment', metadata: { subscriberId: subscriber_id, paymentId: id },
      });
    }
    // Waiting for review (2 Dec 2026): not a sale yet, but no longer «عميل محتمل» — the lead reads «مهتم — حجز» until the payment is confirmed or rejected.
    if (!isPaid && linkedLeadId) {
      await markLeadPaymentSent({ tenantId: paymentTenantId, leadId: linkedLeadId, actor: req.user?.email || req.staffRecord?.name || 'payment', requestId: id, db: conn });
    }
    if (isPaid) {
      await enqueueFinanceEvent({
        tenantId: paymentTenantId, eventType: 'sync_lead_deal_value', refType: 'payment', refId: id,
        payload: { subscriberId: subscriber_id },
      }, conn);
    }

    await logPaymentAudit(
      id, 'create', null, storedStatus, paymentAmount, subscriber_id,
      req.user?.email || req.user?.uid, paymentTenantId, conn, true,
    );
    if (approvingRequest) {
      // Tied to the transfer that brought the money, and the request closed in
      // the same transaction — two managers approving at once get one customer.
      if (input.linkTransfer) await linkTransfer(conn, {
        tenantId: paymentTenantId, paymentId: id, link: input.linkTransfer,
        actor: { id: req.staffRecord?.id, name: signerName(req) },
      });
      const [closed] = await conn.query(
        `UPDATE subscriber_requests SET status='approved', subscriber_id=?, payment_id=?, reviewed_by=?,
            reviewed_by_name=?, reviewed_at=NOW()
          WHERE tenant_id=? AND id=? AND status='pending'`,
        [subscriber_id, id, req.staffRecord?.id || null, req.staffRecord?.name || req.user?.email || null,
          paymentTenantId, approvingRequest.id]
      );
      if (!closed.affectedRows) {
        throw Object.assign(new Error('الطلب ده اتراجع بالفعل'), { statusCode: 409 });
      }
    }
        // …and voids it here, so the old and the corrected payment are never both live, nor both gone.
        if (correction?.after) await correction.after(conn, id);
        if (!shared) {
          await conn.commit();
          await conn.query('SELECT RELEASE_LOCK(?)', [paymentLockName]).catch(() => {});
          conn.release();
        }
        conn = null;
        break;
      } catch (transactionError) {
        if (conn && !shared) {
          await conn.rollback().catch(() => {});
          if (paymentLockName) await conn.query('SELECT RELEASE_LOCK(?)', [paymentLockName]).catch(() => {});
          conn.release();
        }
        conn = null;
        // In a receipt the whole receipt is rolled back, and tried again, by recordReceipt.
        if (shared) throw transactionError;
        const retryable = TRANSIENT_TX_ERRORS.has(transactionError?.code);
        if (!retryable || transactionAttempt >= 3) throw transactionError;
        logger.warn('[subscriber-payments] retrying rolled-back transaction', {
          attempt: transactionAttempt,
          code: transactionError.code,
        });
        await transactionBackoff(transactionAttempt);
      }
    }
    // End transaction

    // What is told and sent once the payment is saved: at once, or — in a receipt — once the whole receipt is (recordReceipt).
    const afterCommit = async () => {
    if (approvingRequest) {
      createNotification('payment', '✅ اتعتمد العميل الجديد', `${subRow.name || 'عميل'} · ${paymentAmount} ${paymentCurrency}`,
        { subscriberId: subscriber_id, importance: 'high', tab: 'online_clients' }, req.tenantId, approvingRequest.requested_by).catch(() => {});
    }
    // A collection officer's payment waits for the manager — say so where they look.
    if (!isPaid && reviewedByManager(req)) {
      createNotification('payment', '⏳ دفعة من التحصيل مستنية مراجعتك',
        `${req.staffRecord?.name || 'مسئول تحصيل'} — ${subRow.name || 'عميل'} · ${paymentAmount} ${paymentCurrency}`,
        { subscriberId: subscriber_id, paymentId: id, tab: 'orders' }, req.tenantId).catch(() => {});
    }
    // Notify admins of new payment
    if (isPaid) {
      createNotification('payment', '💰 دفعة جديدة', `${subRow.name || 'عميل'} — ${payment.amount} ${payment.currency || 'EGP'}${req.staffRecord?.name ? ` · سجّلها ${req.staffRecord.name}` : ''}`, { subscriberId: subscriber_id, paymentId: id, amount: payment.amount }, req.tenantId, null,
        // One line an hour with how many, not one per payment (4 Dec 2026: 241 a month on the management bell, read by nobody).
        { coalesceMinutes: 60, summarize: count => `${count} دفعة جديدة اتسجلت في الساعة دي — آخرها ${subRow.name || 'عميل'}` }).catch(() => {});
      // Send receipt email to subscriber
      if (subRow.email) {
        let courseLabel = '';
        if (courseId) {
          const [[ci]] = await pool.query(
            'SELECT title FROM courses WHERE id=? AND tenant_id=? LIMIT 1',
            [courseId, paymentTenantId]
          ).catch(() => [[null]]);
          courseLabel = ci?.title || '';
        } else if (bundleId) {
          const [[bi]] = await pool.query(
            'SELECT title FROM bundles WHERE id=? AND tenant_id=? LIMIT 1',
            [bundleId, paymentTenantId]
          ).catch(() => [[null]]);
          courseLabel = bi?.title || '';
        }
        const paymentDate = new Date(payment.date || payment.at || Date.now()).toLocaleDateString('ar-EG-u-nu-latn', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Africa/Cairo' });
        // The email receipt is queued below (lib/paymentReceipt.js), with what
        // this payment opened. It was written here as well, so two arrived.
        // Send WhatsApp payment confirmation to subscriber
        const subPhone = await pool.query(
          'SELECT phone FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1',
          [subscriber_id, paymentTenantId]
        )
          .then(([[r]]) => r?.phone || null).catch(() => null);
        if (subPhone) {
          const waMsg = `✅ تم استلام دفعتك بنجاح!\nالمبلغ: ${payment.amount} ${payment.currency || 'EGP'}${courseLabel ? '\nالبرنامج: ' + courseLabel : ''}\nالتاريخ: ${paymentDate}\nشكراً لثقتك بمعهد الدراسات النفسية 💚`;
          // Queued, one per payment: retried if the provider is down instead
          // of lost in a fire-and-forget call.
          const recipient = require('../lib/phoneNumber').toDialable(subPhone);
          // From the branch's own number while the owner has that on (lib/paymentConfirmedWhatsApp.js), else this plain one.
          if (recipient) {
            require('../lib/paymentConfirmedWhatsApp').confirmPaymentByWhatsApp(paymentTenantId, id, () => require('../lib/outbox').enqueue({
              channel: 'whatsapp', recipient, tenantId: paymentTenantId, refType: 'payment', refId: id,
              dedupeKey: `payment-received-wa:${id}`, payload: { message: waMsg, category: 'payment' },
            })).catch(error => logger.warn('[payment] WhatsApp confirmation not queued', error.message));
          }
        }
      }
    }
    // Enqueue enrollment email sequence (best-effort)
    if (isPaid && subRow.email) {
      enqueueEmailSequence({ tenantId: paymentTenantId, triggerEvent: 'enrollment', recipientEmail: subRow.email, recipientName: subRow.name || '' }).catch(error => logger.warn('[subscriber-payment] sequence enqueue failed', { error: error.message }));
    }
    // The receipt: the amount, and what of the course it opened. Also for a client with no e-mail: the branch-number WhatsApp and the
    // activation link (lib/paymentConfirmedWhatsApp.js) go to their number.
    if (isPaid) queuePaymentReceipt(paymentTenantId, id);
    // The booking is committed; seating is its own step, and a client who paid but
    // could not be seated is told so rather than losing the payment with it.
    let housed;
    if (daqqiRoundId) {
      housed = await seatInOwnTransaction(pool, { tenantId: paymentTenantId, roundId: daqqiRoundId, subscriberId: subscriber_id, req })
        .then(seat => seat.status === 'already' ? 'seated' : seat.status, error => {
          logger.warn('[subscriber-payment] seating after the booking failed', { error: error.message });
          return 'failed';
        });
    }
    // A booking taken on someone else's client tells that client's rep and collector (lib/paymentNotices.js). The
    // officer whose request was just approved has their own line above; a correction is not a booking.
    if (!approvingRequest && !correction) {
      void notifyPaymentOutcome({
        outcome: 'booked', tenantId: paymentTenantId, subscriberId: subscriber_id, amount: paymentAmount, currency: paymentCurrency,
        actorId: req.staffRecord?.id, actorName: req.staffRecord?.name, pending: storedStatus === 'pending',
      });
    }
    return housed;
    };
    const housed = shared ? undefined : await afterCommit();
    return Object.assign(answer(200, {
      ok: true,
      id,
      subscriberId: subscriber_id,
      subscriberCreated: createFromLead || createFromDraft,
      status: storedStatus,
      approvalRequired: storedStatus === 'pending',
      // What the printed receipt carries, for a branch that numbers them.
      ...(receiptNo ? { receiptNo, receiptBranch: receiptSeriesOf(paymentBranch) } : {}),
      // «إيراد رقم»: the institute-wide income receipt number of every payment (lib/receiptNumbers.js nextIncomeNo).
      incomeNo,
      ...(housed ? { housed } : {}),
    }), shared ? { afterCommit } : {});
  } catch (e) {
    if (conn && !shared) { await conn.rollback().catch(() => {}); conn.release(); conn = null; }
    // A receipt tries itself again whole on a deadlock (recordReceipt).
    if (shared && TRANSIENT_TX_ERRORS.has(e?.code)) throw e;
    logger.error('[route]', e.message);
    // A duplicate here is nearly always the transaction reference: the column
    // is unique across the institute, so the second payment carrying a number
    // the desk has used before is refused. «Payment ID or transaction
    // reference already exists» told the person recording it neither which
    // number nor which payment, in a language the desk does not read — so say
    // what is already there, and let them change it or clear it.
    if (e?.code === 'ER_DUP_ENTRY') {
      const reference = cleanReference(sanitize(body?.payment?.transactionId || body?.payment?.transaction_id || '', 191));
      if (reference) {
        // This institute's payment only: the unique index spans every institute, so the row it collided with may be another's.
        const owner = await findReferenceOwner(pool, { tenantId: req.tenantId, reference }).catch(() => null);
        return answer(409, { code: 'TRANSACTION_REFERENCE_IN_USE', error: referenceInUseMessage(reference, owner) });
      }
      return answer(409, { error: 'الدفعة دي متسجلة بالفعل.', code: 'PAYMENT_ALREADY_EXISTS' });
    }
    // resolveFinancialScope refuses with .status, not .statusCode: a branch
    // that does not exist (400) or one outside this account's reach (403) was
    // answered as a 500 «Internal server error».
    // A closed accounting period (409) or a lock that cannot be read (503, lib/periodLock.js) is said to the desk in words too.
    const periodStatus = ['ACCOUNTING_PERIOD_CLOSED', 'ACCOUNTING_PERIOD_LOCK_UNAVAILABLE'].includes(e?.code) ? e.status : null;
    const status = e?.statusCode || periodStatus || (e instanceof FinancialScopeError ? e.status : null);
    return answer(status || 500, status
      ? { error: e.message, ...(e instanceof FinancialScopeError || e?.code === 'PRICE_CHANGED' || e?.code === 'CERTIFICATE_PRICE_MISSING' || periodStatus || /^TRANSFER/.test(e?.code || '') || e?.code === 'TRANSACTION_REFERENCE_IN_USE' || e?.code === 'NATIONAL_ID_TAKEN' || e?.code === 'SAME_DAY_TWIN' ? { code: e.code, ...(e.existing ? { existing: e.existing } : {}) } : {}), ...(e?.code === 'PRICE_CHANGED' ? { price: e.price } : {}) }
      : { error: 'Internal server error' });
  }
}

async function recordSubscriberPayment(req, res) {
  const out = await recordPayment(req);
  return res.status(out.status).json(out.body);
}

router.post('/api/admin/subscriber-payments', requireAuth, requireAdminOrStaff, requirePermission('manage_payments'), recordSubscriberPayment);

const MAX_RECEIPT_ITEMS = 20;

/**
 * A receipt of several items — the course and its carnet, a book, a certificate — saved whole or not at all (13 Dec 2026, the owner: «اه خلي كل الإيصال
 * مع بعضه»; QA items 2, 8 and 78). Each item went as a payment of its own, so a refused second item left the first saved, and saving the receipt again
 * was refused as a duplicate. Now every item is written in one transaction, under the client's lock: one refused, none is saved, and the desk is told
 * which item and why. Each item carries its own id, so a receipt sent again after a lost answer is found saved (all its ids) and not saved twice.
 * Body: { subscriber_id | lead_id (+ subscriber) | subscriber (a new client), daqqiRoundId?, payments: [payment, …] } — each payment as POST /api/admin/subscriber-payments takes it.
 */
async function recordReceipt(req, res) {
  const body = req.body || {};
  const items = Array.isArray(body.payments) ? body.payments : [];
  if (!items.length || items.length > MAX_RECEIPT_ITEMS || items.some(item => !item || typeof item !== 'object' || Array.isArray(item))) {
    return res.status(400).json({ error: `الإيصال لازم يكون فيه من بند لـ ${MAX_RECEIPT_ITEMS} بند.`, code: 'RECEIPT_ITEMS_INVALID' });
  }
  const ids = items.map(item => sanitize(String(item.id || ''), 100));
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) {
    return res.status(400).json({ error: 'كل بند في الإيصال لازم يكون له رقم خاص بيه — حدّث الصفحة وجرّب تاني.', code: 'RECEIPT_ITEM_ID_REQUIRED' });
  }
  const subscriberId = String(body.subscriber_id || '').trim();
  const leadId = String(body.lead_id || '').trim();
  // A new client typed in the dialog (createClientWithPayment): the first item makes them, the others are booked on them.
  const draft = !subscriberId && !leadId && body.subscriber && typeof body.subscriber === 'object' && !Array.isArray(body.subscriber) ? body.subscriber : null;
  if (!subscriberId && !leadId && !draft) return res.status(400).json({ error: 'بيانات الحجز ناقصة — اختر العميل وأدخل الدفعة وحاول تاني.', code: 'BOOKING_DATA_MISSING' });
  try {
    // Sent again after its answer was lost: saved whole or not at all, so either every id is there or none is.
    const [saved] = await pool.query('SELECT id, subscriber_id, status FROM payments WHERE tenant_id = ? AND id IN (?)', [req.tenantId, ids]);
    if (saved.length) {
      if (saved.length === ids.length) {
        const byId = new Map(saved.map(row => [row.id, row]));
        return res.json({ ok: true, recovered: true, subscriberId: saved[0].subscriber_id, items: ids.map(id => ({ ok: true, id, subscriberId: byId.get(id).subscriber_id, status: byId.get(id).status })) });
      }
      return res.status(409).json({ error: 'بند من الإيصال ده متسجل بالفعل — افتح ملف العميل وشوف المدفوعات.', code: 'PAYMENT_ALREADY_EXISTS' });
    }
    for (let attempt = 1; ; attempt += 1) {
      const conn = await pool.getConnection();
      const lockName = paymentLockOf(req.tenantId, subscriberId || (leadId ? `lead:${leadId}` : `new:${String(draft.phone || '').replace(/\D/g, '')}`));
      const answers = [];
      let open = false;
      try {
        const [[lock]] = await conn.query('SELECT GET_LOCK(?, 5) AS acquired', [lockName]);
        if (Number(lock?.acquired) !== 1) return res.status(409).json({ error: 'في دفعة تانية للعميل ده بتتسجل دلوقتي — استنى ثواني وجرّب تاني.', code: 'PAYMENT_IN_PROGRESS' });
        await conn.beginTransaction();
        open = true;
        let target = subscriberId ? { subscriber_id: subscriberId } : leadId ? { lead_id: leadId, subscriber: body.subscriber } : { subscriber: draft };
        for (const [index, payment] of items.entries()) {
          // The round the client is seated in rides on the first item, as a single booking carries it.
          const itemBody = { ...target, payment, ...(index === 0 && body.daqqiRoundId ? { daqqiRoundId: body.daqqiRoundId } : {}) };
          const out = await recordPayment(req, { body: itemBody, conn });
          if (out.status >= 400) {
            await conn.rollback().catch(() => {});
            open = false;
            const where = items.length > 1 ? ` (البند ${index + 1} من ${items.length})` : '';
            return res.status(out.status).json({ ...out.body, error: `${out.body.error || 'البند ماتسجلش'}${where}${items.length > 1 ? ' — ماتسجلش أي بند من الإيصال، صلّحه وسجّله تاني.' : ''}`, item: index + 1, items: items.length, savedNone: true });
          }
          answers.push(out);
          // A collection officer's new client waits for the manager, and so does the rest of the receipt: it rides on the request and is recorded
          // with the first item when the manager approves it (the approval below). It was dropped: only the first item ever reached the books.
          if (out.status === 202) {
            const rest = items.slice(index + 1);
            if (rest.length && out.body?.requestId) {
              const [[request]] = await conn.query('SELECT body_json FROM subscriber_requests WHERE tenant_id=? AND id=? LIMIT 1', [req.tenantId, out.body.requestId]);
              const held = JSON.parse(request?.body_json || '{}');
              await conn.query('UPDATE subscriber_requests SET body_json=? WHERE tenant_id=? AND id=?',
                [JSON.stringify({ ...held, rest: rest.map(item => ({ ...item, id: undefined })) }), req.tenantId, out.body.requestId]);
            }
            break;
          }
          if (out.body?.subscriberId) target = { subscriber_id: out.body.subscriberId };
        }
        await conn.commit();
        open = false;
      } catch (error) {
        if (open) await conn.rollback().catch(() => {});
        if (TRANSIENT_TX_ERRORS.has(error?.code) && attempt < 3) { await transactionBackoff(attempt); continue; }
        throw error;
      } finally {
        await conn.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
        conn.release();
      }
      // Saved: now what each item tells and sends (notifications, the receipt by e-mail and WhatsApp, the seating).
      for (const out of answers) {
        if (!out.afterCommit) continue;
        const housed = await out.afterCommit().catch(error => { logger.warn('[subscriber-payments/receipt] after saving', error.message); return undefined; });
        if (housed && out.body) out.body.housed = housed;
      }
      const first = answers[0];
      const status = first.status === 202 ? 202 : 200;
      return res.status(status).json({
        ...first.body,
        ok: true,
        items: answers.map(out => out.body),
        // Every item waits on the request now; none is left unsaved.
        ...(status === 202 ? { notSaved: 0, waitingWithRequest: items.length } : {}),
      });
    }
  } catch (error) {
    logger.error('[subscriber-payments/receipt]', error.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

router.post('/api/admin/subscriber-payments/receipt', requireAuth, requireAdminOrStaff, requirePermission('manage_payments'), recordReceipt);

// Was this payment saved? (8 Dec 2026, «مفيش اتصال بالسيرفر» on adding a payment.) When the answer to a save is lost — the connection dropped, or the API was
// restarting — the desk asks by the payment's own id before it says anything or sends it again: saved, it is shown as saved; not saved, it is sent again with
// the same id, which the server refuses to record twice.
router.get('/api/admin/payments/:id/saved', requireAuth, requireAdminOrStaff, requirePermission('manage_payments'), async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const [[row]] = await pool.query(
      'SELECT id, subscriber_id, status FROM payments WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1',
      [String(req.params.id).slice(0, 100), req.tenantId]);
    res.json(row ? { exists: true, id: row.id, subscriberId: row.subscriber_id, status: row.status } : { exists: false });
  } catch (e) {
    logger.error('[payment-saved]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// The payment dialog asks before it submits: is this operation number already on a payment of this institute?
router.get('/api/admin/payments/transaction-reference', requireAuth, requireAdminOrStaff, requirePermission('manage_payments'), async (req, res) => {
  try {
    const reference = cleanReference(sanitize(String(req.query.ref || ''), 191));
    if (!reference) return res.json({ inUse: false });
    const owner = await findReferenceOwner(pool, { tenantId: req.tenantId, reference, excludePaymentId: String(req.query.exclude || '') || null });
    if (!owner) return res.json({ inUse: false });
    res.json({ inUse: true, message: referenceInUseMessage(reference, owner), existing: { paymentId: owner.id, clientName: owner.client_name || null, date: String(owner.date instanceof Date ? owner.date.toISOString() : owner.date || '').slice(0, 10), amount: Number(owner.amount) || 0, currency: owner.currency || 'EGP' } });
  } catch (e) {
    logger.error('[transaction-reference]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── New customers from collection accounts, waiting for the manager ─────────

const requestRow = row => {
  const body = (() => { try { return JSON.parse(row.body_json || '{}'); } catch { return {}; } })();
  return {
    id: row.id, status: row.status, name: row.name, phone: row.phone, email: row.email,
    amount: Number(row.amount) || 0, currency: row.currency, leadId: row.lead_id, branch: body.subscriber?.branch || null,
    requestedBy: row.requested_by, requestedByName: row.requested_by_name,
    reviewNote: row.review_note, reviewedByName: row.reviewed_by_name, reviewedAt: row.reviewed_at,
    subscriberId: row.subscriber_id, paymentId: row.payment_id, createdAt: row.created_at,
    payment: {
      courseId: body.payment?.courseId || null, bundleId: body.payment?.bundleId || null,
      paymentMethod: body.payment?.paymentMethod || null, transactionId: body.payment?.transactionId || null,
      fromAccountNumber: body.payment?.fromAccountNumber || null, senderName: body.payment?.senderName || null, date: body.payment?.date || body.payment?.at || null,
      isInstallment: !!body.payment?.isInstallment, courseExpected: body.payment?.courseExpected ?? null,
      note: body.payment?.note || null, paymentType: body.payment?.paymentType || null,
    },
    // The rest of the officer's receipt, recorded with the first item on approval.
    rest: (Array.isArray(body.rest) ? body.rest : []).map(item => ({
      amount: Number(item?.amount) || 0, currency: item?.currency || row.currency, paymentType: item?.paymentType || null,
      courseId: item?.courseId || null, bundleId: item?.bundleId || null, itemTitle: item?.itemTitle || null,
    })),
  };
};

// The officer's own requests, with where each stands.
router.get('/api/staff/subscriber-requests', requireAuth, requireAdminOrStaff, requireSelfScope, async (req, res) => {
  try {
    if (!req.staffRecord?.id) return res.json([]);
    const [rows] = await pool.query(
      `SELECT * FROM subscriber_requests WHERE tenant_id=? AND requested_by=? ORDER BY created_at DESC LIMIT 200`,
      [req.tenantId, req.staffRecord.id]);
    res.json(rows.map(requestRow));
  } catch (e) { logger.error('[subscriber-requests/mine]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// The manager's queue.
router.get('/api/admin/subscriber-requests', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_financial', 'confirm_transfers'), refuseBranchManagers, async (req, res) => {
  try {
    const status = ['pending', 'approved', 'rejected'].includes(String(req.query.status)) ? String(req.query.status) : null;
    const [rows] = await pool.query(
      `SELECT * FROM subscriber_requests WHERE tenant_id=?${status ? ' AND status=?' : ''}
        ORDER BY (status='pending') DESC, created_at DESC LIMIT 300`,
      status ? [req.tenantId, status] : [req.tenantId]);
    res.json(rows.map(requestRow));
  } catch (e) { logger.error('[subscriber-requests/list]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Customer service and the accountant decide these (14 Nov 2026); a branch or online manager does not, unless the request is counted cash.
const refuseReviewer = (req, request, method) => {
  if (reviewedByManager(req)) return 'اعتماد حجوزات التحصيل شغل المسئول';
  if (method !== undefined && !mayConfirm(req, method)) return CONFIRM_ROLE_REQUIRED.body.error;
  if (request && !holdsOwnerPowers(req) && String(request.requested_by) === String(req.staffRecord?.id || '')) return 'مينفعش تعتمد طلب انت اللي سجلته';
  return null;
};

// Approve: the booking goes through as the officer sent it, tied to the transfer.
router.post('/api/admin/subscriber-requests/:id/approve', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_financial', 'confirm_transfers'), refuseBranchManagers, async (req, res) => {
  try {
    const [[request]] = await pool.query(
      'SELECT * FROM subscriber_requests WHERE tenant_id=? AND id=? LIMIT 1', [req.tenantId, req.params.id]);
    if (!request) return res.status(404).json({ error: 'الطلب مش موجود' });
    if (request.status !== 'pending') return res.status(409).json({ error: 'الطلب ده اتراجع بالفعل' });
    const refusal = refuseReviewer(req, request, JSON.parse(request.body_json || '{}').payment?.paymentMethod || req.body?.paymentMethod || '');
    if (refusal) return res.status(403).json({ error: refusal });
    const transfer = req.body?.transfer && typeof req.body.transfer === 'object' ? req.body.transfer : null;
    const suppliedMethod = req.body?.paymentMethod;
    const body = JSON.parse(request.body_json || '{}');
    // Counted cash has no transfer to point at; every other box does — for everyone but those who accept a payment outright (the manager's line,
    // lib/paymentApprovalPolicy.js). 12 Nov 2026, «انا محتاج اللي فيه قبول ورفض وربط وتعديل»: a new client's row takes the same four actions as any
    // payment waiting, under the same rule; it used to offer «ربط واعتماد» alone, whoever was looking.
    if (!transfer && mustLinkTransfer(req, body.payment?.paymentMethod || suppliedMethod)) {
      return res.status(400).json({ error: 'اربط الحجز بالتحويل اللي وصل قبل الاعتماد', code: 'TRANSFER_REQUIRED' });
    }
    // The money as the officer recorded it, credited to them; only the method
    // may be filled in here, for a draft that reached review without one.
    body.payment = {
      ...(body.payment || {}), status: 'paid', staffId: request.requested_by,
      paymentMethod: body.payment?.paymentMethod || suppliedMethod || undefined,
    };
    const rest = Array.isArray(body.rest) ? body.rest : [];
    delete body.rest;
    if (!rest.length) {
      const out = await recordPayment(req, { body, approving: request, linkTransfer: transfer });
      return res.status(out.status).json(out.body);
    }
    // A receipt of several items: the first makes the client, the rest are booked on them, all in one transaction (the receipt's rule, recordReceipt).
    const conn = await pool.getConnection();
    const lockName = paymentLockOf(req.tenantId, `request:${request.id}`);
    const answers = [];
    let open = false;
    try {
      const [[lock]] = await conn.query('SELECT GET_LOCK(?, 5) AS acquired', [lockName]);
      if (Number(lock?.acquired) !== 1) return res.status(409).json({ error: 'الطلب ده بيتراجع دلوقتي — استنى ثواني.', code: 'PAYMENT_IN_PROGRESS' });
      await conn.beginTransaction();
      open = true;
      const first = await recordPayment(req, { body, approving: request, linkTransfer: transfer, conn });
      if (first.status >= 400) { await conn.rollback(); open = false; return res.status(first.status).json(first.body); }
      answers.push(first);
      for (const [index, item] of rest.entries()) {
        const out = await recordPayment(req, {
          body: { subscriber_id: first.body.subscriberId, payment: { ...item, id: `${request.id.slice(0, 80)}-${index + 2}`, status: 'paid', staffId: request.requested_by } },
          conn,
        });
        if (out.status >= 400) {
          await conn.rollback(); open = false;
          return res.status(out.status).json({ ...out.body, error: `${out.body.error || 'البند ماتسجلش'} (البند ${index + 2} من ${rest.length + 1}) — ماتسجلش أي بند من الإيصال، صلّحه وجرّب تاني.`, savedNone: true });
        }
        answers.push(out);
      }
      await conn.commit();
      open = false;
    } catch (error) {
      if (open) await conn.rollback().catch(() => {});
      throw error;
    } finally {
      await conn.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
      conn.release();
    }
    for (const out of answers) if (out.afterCommit) await out.afterCommit().catch(error => logger.warn('[subscriber-requests/approve] after saving', error.message));
    return res.status(200).json({ ...answers[0].body, ok: true, items: answers.map(out => out.body) });
  } catch (e) { logger.error('[subscriber-requests/approve]', e.message); res.status(e.statusCode || 500).json({ error: e.statusCode ? e.message : 'Internal server error' }); }
});

// Correct a request before deciding on it: the money's figure, box, operation number, sender and day, and the note. The client and the course stay as the
// officer sent them (a different course is a different booking: refuse it and let them send it again).
router.patch('/api/admin/subscriber-requests/:id', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_financial', 'confirm_transfers'), refuseBranchManagers, async (req, res) => {
  try {
    const [[request]] = await pool.query('SELECT * FROM subscriber_requests WHERE tenant_id=? AND id=? LIMIT 1', [req.tenantId, req.params.id]);
    if (!request) return res.status(404).json({ error: 'الطلب مش موجود' });
    if (request.status !== 'pending') return res.status(409).json({ error: 'الطلب ده اتراجع بالفعل' });
    const refusal = refuseReviewer(req, request);
    if (refusal) return res.status(403).json({ error: refusal });
    const body = JSON.parse(request.body_json || '{}');
    const patch = req.body || {};
    const payment = { ...(body.payment || {}) };
    const changed = {};
    if (patch.amount !== undefined) {
      const amount = Math.round(Number(patch.amount) * 100) / 100;
      if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) return res.status(400).json({ error: 'المبلغ لازم يكون رقم أكبر من صفر.', code: 'AMOUNT_INVALID' });
      payment.amount = amount; changed.amount = amount;
    }
    if (patch.date !== undefined && patch.date !== null && patch.date !== '') {
      const day = cairoDayOf(patch.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return res.status(400).json({ error: 'تاريخ الدفعة غير صحيح.', code: 'PAYMENT_DATE_INVALID' });
      const dateRefusal = paymentDateRefusal(day, { req, today: cairoToday() });
      if (dateRefusal) return res.status(400).json(dateRefusal);
      payment.date = day; delete payment.at; changed.date = day;
    }
    for (const [key, max] of [['paymentMethod', 100], ['transactionId', 191], ['senderName', 200], ['fromAccountNumber', 60], ['note', 2000]]) {
      if (patch[key] === undefined) continue;
      const value = sanitize(String(patch[key] ?? '').trim(), max);
      payment[key] = value || null; changed[key] = payment[key];
    }
    if (!Object.keys(changed).length) return res.status(400).json({ error: 'مفيش تعديل' });
    await pool.query('UPDATE subscriber_requests SET amount=?, body_json=? WHERE tenant_id=? AND id=? AND status=?',
      [payment.amount ?? request.amount, JSON.stringify({ ...body, payment }), req.tenantId, request.id, 'pending']);
    await require('../lib/auditTrail').writeAuditEvent({
      action: 'finance.subscriber_request_edited', entityType: 'subscriber_request', entityId: request.id, severity: 'warning', req,
      metadata: { name: request.name, changed, before: { amount: Number(request.amount), ...Object.fromEntries(Object.keys(changed).filter(key => key !== 'amount').map(key => [key, body.payment?.[key] ?? null])) } },
    }).catch(error => logger.warn('[subscriber-requests/edit] audit failed:', error.message));
    const [[saved]] = await pool.query('SELECT * FROM subscriber_requests WHERE tenant_id=? AND id=? LIMIT 1', [req.tenantId, request.id]);
    res.json(requestRow(saved));
  } catch (e) { logger.error('[subscriber-requests/edit]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/api/admin/subscriber-requests/:id/reject', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_financial', 'confirm_transfers'), refuseBranchManagers, async (req, res) => {
  try {
    const [[request]] = await pool.query(
      'SELECT id, requested_by, status, name FROM subscriber_requests WHERE tenant_id=? AND id=? LIMIT 1', [req.tenantId, req.params.id]);
    if (!request) return res.status(404).json({ error: 'الطلب مش موجود' });
    const refusal = refuseReviewer(req, request);
    if (refusal) return res.status(403).json({ error: refusal });
    const note = sanitize(req.body?.note || '', 1000) || null;
    const [result] = await pool.query(
      `UPDATE subscriber_requests SET status='rejected', review_note=?, reviewed_by=?, reviewed_by_name=?, reviewed_at=NOW()
        WHERE tenant_id=? AND id=? AND status='pending'`,
      [note, req.staffRecord?.id || null, req.staffRecord?.name || req.user?.email || null, req.tenantId, request.id]);
    if (!result.affectedRows) return res.status(409).json({ error: 'الطلب ده اتراجع بالفعل' });
    // A message to the officer who sent it, with the reason (not a bell notification).
    if (request.requested_by) {
      require('../lib/staffMessages').sendStaffMessage(pool, {
        tenantId: req.tenantId, staffId: request.requested_by, authorId: req.staffRecord?.id || null,
        authorName: req.staffRecord?.name || 'المحاسبة',
        body: `❌ حجز عميل جديد اترفض\n${request.name || 'عميل'}${note ? `\nالسبب: ${note}` : ''}`,
      }).catch(error => logger.warn('[subscriber-requests/reject] message failed:', error.message));
    }
    res.json({ ok: true });
  } catch (e) { logger.error('[subscriber-requests/reject]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// The same recording path, for a correction that is a different payment (lib/paymentCorrections.js).
router.recordSubscriberPayment = recordSubscriberPayment;
router.recordPayment = recordPayment;
module.exports = router;
