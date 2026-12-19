'use strict';
const { resolveEffectivePrice, loadPricingContext, cleanCode } = require('../lib/effectivePrice');

const express = require('express');
const router = express.Router();
const crypto = require('crypto');

const logger = require('../lib/logger').child({ module: 'lead-capture-crm-route' });
const { pool } = require('../lib/db');
const { uuidv4 } = require('../lib/id');
const { paymentLinkState } = require('../lib/paymentLinkSpent');
const { getNextClientCode } = require('../lib/mappers');
const { sqlCairoDayStartUtc, sqlCairoDayEndUtc } = require('../lib/dates');
const { normalizePhone, failRoute } = require('../lib/helpers');
const { LEAD_STATUSES, isOpenLeadStatus } = require('../lib/leadStatuses');
const { branchIdForBranch, normalizeBranch } = require('../lib/branches');
const { scopedTenantId } = require('../lib/tenantScope');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { leadFormLimiter, publicLimiter } = require('../middleware/rateLimits');
const { getTenantSetting, setTenantSetting } = require('../lib/tenantSettings');
const { logLeadEvent } = require('../lib/crm');
const { getNextSalesRep, listDistributableReps, SINGLE_LEAD_LOADS_TTL_MS } = require('../lib/leadAssignment');
const { hasRoom } = require('../lib/assignmentQuota');
const { repTakesLead } = require('../lib/leadAssignmentPolicy');
const { excludeArchiveSourcesSql } = require('../lib/leadArchive');
const { resolveClientContext } = require('../lib/clientContext');
const { assertBranchCurrency, branchOfClient, contextForClient } = require('../lib/branchCurrency');
const { resolveSubscriberRow } = require('../lib/subscriberIdentity');
const { ensureSubscriberForOrder } = require('../lib/subscriberProvisioning');
const { resolveAudience, storeNationalId } = require('../lib/egyptianPricing');
const { priceMatches } = require('../lib/catalogPrice');
const { maskNationalId } = require('../lib/egyptianNationalId');
const { leadPhoneClause, findLeadByContact } = require('../lib/leadMatching');
const { spellingsOf } = require('../lib/phoneDuplicates');
const { bringBackReturningLead } = require('../lib/leadReturn');
const { handOutInChunks, notifyReps } = require('../lib/leadHandout');
const { isRealPhone, phoneProblem, storedPhone } = require('../lib/phoneNumber');
const { capturePublicLead } = require('../lib/publicLead');
const { bookingRuleError, consultationSettings, expressPrice, findSlot, openConsultationRequest } = require('../lib/consultationRequests');
const { attributionFromRequest, attributionValues, fillAttributionSql } = require('../lib/visitAttribution');
const { isDayBlocked } = require('../lib/therapistAvailability');
const { createNotification } = require('../lib/notification');
const metaCapi = require('../lib/metaCapi');
const { certificateAsk } = require('../lib/certificatePayments');
const { scalarFields } = require('../lib/inputFields');
const { emailProblem } = require('../lib/emailAddress');
const { isBranchDisabled } = require('../lib/enabledBranches');
const { enrollmentClash, clashMessage } = require('../lib/enrollmentOverlap');

// A branch not open yet (Tagamoa, «تحت التجهيز»): the owner, 13 Dec 2026, «save only under Dokki». The public forms list it as «قريبًا».
const BRANCH_NOT_OPEN = Object.freeze({ error: 'الفرع ده لسه تحت التجهيز — اختار فرع تاني أو أونلاين', code: 'BRANCH_NOT_OPEN' });

const routeError = (res, error, message = 'lead capture crm route failed') => failRoute(res, error, message);

// What a public form may say about itself. Everything else in the body was
// spread into the lead's crm_json, so an anonymous visitor who knew a client's
// number could write «stage: paid», «isPaid: true» or a new assignee onto them.
const text = (value, max) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, max) : '');
// The pounds a new lead was shown on /enroll (9 Dec 2026 report, item 47: the amount was empty). Pounds only — the column has no currency and the
// forecasts add it up as pounds; only when the lead is created, so a public form never rewrites what the desk typed.
function quotedPounds(body) {
  const total = Number(body?.quotedTotal);
  return String(body?.quotedCurrency || '') === 'EGP' && total > 0 && total <= 1_000_000 ? Math.round(total * 100) / 100 : null;
}
function publicCrmFields(item) {
  const ids = (list) => (Array.isArray(list) ? list.filter(v => typeof v === 'string' && v.length <= 80).slice(0, 10) : []);
  const out = {};
  const interested = ids(item.interestedCourseIds);
  if (interested.length) out.interestedCourseIds = interested;
  const enrolled = text(item.enrolledCourseId, 80);
  if (enrolled) out.enrolledCourseId = enrolled;
  const leadType = text(item.leadType, 20);
  if (['course', 'bundle', 'consultation', 'general'].includes(leadType)) out.leadType = leadType;
  // /enroll: the programmes picked and how the visitor prefers to pay.
  if (Array.isArray(item.selectedItems)) {
    const picked = item.selectedItems.slice(0, 10)
      .map(row => ({ id: text(row?.id, 80), type: text(row?.type, 20), title: text(row?.title, 160) }))
      .filter(row => row.id && ['course', 'bundle'].includes(row.type));
    if (picked.length) out.selectedItems = picked;
  }
  const payType = text(item.preferredPaymentType, 20);
  if (['cash', 'installment'].includes(payType)) out.preferredPaymentType = payType;
  return out;
}

router.post('/api/registrations', publicLimiter, leadFormLimiter, scalarFields('name', 'phone', 'email', 'source', 'notes', 'branch', 'enrolledCourseId', 'leadType', 'preferredPaymentType'), async (req, res) => {
  let conn;
  let transactionStarted = false;
  let registrationLock = null;
  let created = null;
  try {
    // The site's short lead forms (a course page, the home offer) have no email box and send «<digits>@lead.local» in its place: that is no
    // address, so it is read as none — not refused by the email check below, and not stored on the lead as if someone had typed it.
    const sent = req.body || {};
    const item = /@lead\.local$/i.test(String(sent.email || '').trim()) ? { ...sent, email: '' } : sent;
    const name = text(item.name, 120);
    const phone = text(item.phone, 30);
    if (!name || !phone) return res.status(400).json({ error: 'name and phone required' });
    const tenantId = scopedTenantId(req);
    const clientContext = await resolveClientContext(req);
    if (!clientContext.locationResolved) {
      return res.status(503).json({ error: 'Customer location could not be verified', code: 'LOCATION_UNAVAILABLE' });
    }
    // A number that is not a number is told at the form, not discovered at the first payment (16 Nov 2026 full test: «123» made a lead). A Saudi visitor's 05… is a number.
    const badPhone = phoneProblem(phone, text(item.branch, 30) || clientContext.branch);
    if (badPhone) return res.status(400).json(badPhone);
    // «…@example.com» was taken (17 Dec 2026 live test); an address is not required here, but one given must be real.
    const badEmail = emailProblem(item.email);
    if (badEmail) return res.status(400).json(badEmail);
    // /enroll is the registration of a client-to-be, and a client is not filed under a branch that is not open yet (Tagamoa, «تحت التجهيز»,
    // lib/enabledBranches.js): the page shows it as «قريبًا» and cannot pick it; a page from before that is told here.
    if (text(item.branch, 30) && await isBranchDisabled(text(item.branch, 30), scopedTenantId(req))) {
      return res.status(400).json(BRANCH_NOT_OPEN);
    }
    // /enroll: a course alone beside a track that already holds it is the course twice (17 Dec 2026 live test). lib/enrollmentOverlap.js.
    const clash = await enrollmentClash(pool, tenantId, publicCrmFields(item).selectedItems || []);
    if (clash) return res.status(400).json(clashMessage(clash));
    conn = await pool.getConnection();
    const normPhone = normalizePhone(item.phone);
    registrationLock = `registration:${crypto.createHash('sha256').update(`${tenantId}:${normPhone || phone}`).digest('hex').slice(0, 40)}`;
    const [[lock]] = await conn.query('SELECT GET_LOCK(?,5) AS acquired', [registrationLock]);
    if (Number(lock?.acquired) !== 1) return res.status(409).json({ error: 'Registration is already being processed' });
    await conn.beginTransaction();
    transactionStarted = true;
    // Public callers cannot choose a database primary key. Reuse only a row
    // found by the tenant-bound identity lookup below.
    let id = uuidv4();
    let existing = null;
    const identityMatch = leadPhoneClause(normPhone);
    if (identityMatch) {
      // Whoever this returns has their id, client_code and sales assignment
      // reused for the incoming submission, so a false match merges two people
      // into one lead. It compared the last 10 digits, which is not a number —
      // see lib/leadMatching.js. A hidden or archived lead is matched too (a visible one first): it was not,
      // so the INSERT below met the number's unique key and updated the hidden row under a new id — the
      // timeline entry went to a lead that does not exist and the response named it — or, in another
      // spelling of the number, filed the person twice.
      [[existing]] = await conn.query(
        `SELECT id, name, status, hidden, client_code, crm_json, assigned_sales_id, assigned_sales_name
           FROM leads
          WHERE tenant_id=? AND ${identityMatch.sql}
            AND merged_into_lead_id IS NULL
          ORDER BY hidden ASC, created_at DESC LIMIT 1 FOR UPDATE`,
        [tenantId, ...identityMatch.params]
      );
      if (existing) id = existing.id;
    }
    // No lead on the number, but a client on the books holds it (first or second number, any spelling): this is that
    // client, not a stranger. Their lead (by the link on the client, then by their code) takes the submission; with
    // none, the new lead carries the client's own code. Before this a client imported from a sheet or added at the
    // desk got a second lead and a new code from the site's form (13 Dec 2026, the owner: no client twice by phone,
    // email or code).
    let clientCode = null;
    if (!existing) {
      const spellings = spellingsOf(phone, normPhone);
      const [[holder]] = spellings.length ? await conn.query(
        `SELECT id, client_code, lead_id FROM subscribers
          WHERE tenant_id=? AND deleted_at IS NULL AND (phone IN (?) OR phone2 IN (?))
          ORDER BY created_at ASC LIMIT 1`,
        [tenantId, spellings, spellings]) : [[null]];
      if (holder) {
        const LEAD = `SELECT id, name, status, hidden, client_code, crm_json, assigned_sales_id, assigned_sales_name
                        FROM leads WHERE tenant_id=? AND merged_into_lead_id IS NULL AND `;
        if (holder.lead_id) [[existing]] = await conn.query(`${LEAD} id=? LIMIT 1 FOR UPDATE`, [tenantId, holder.lead_id]);
        if (!existing && holder.client_code) [[existing]] = await conn.query(`${LEAD} client_code=? LIMIT 1 FOR UPDATE`, [tenantId, holder.client_code]);
        if (existing) id = existing.id;
        else clientCode = holder.client_code || null;
      }
    }
    // No one on the number: the same email is the same person (2 Nov 2026, the owner: «مينفعش أبداً إيميل أو رقم تليفون يكون مكرر»; 14 Dec 2026:
    // 34 emails were on two leads on the live data, «انها ما تتكرررش تاني»). The lead that has the email takes the submission, as one with the
    // number does: its own number, name and rep stay, and the number typed now goes into the note for the rep to see. A client with the email
    // and no lead gives the new lead their code, as the number does above.
    let sameEmailOnly = false;
    const typedEmail = text(item.email, 160).trim().toLowerCase();
    if (!existing && !clientCode && typedEmail) {
      [[existing]] = await conn.query(
        `SELECT id, name, status, hidden, client_code, crm_json, assigned_sales_id, assigned_sales_name
           FROM leads
          WHERE tenant_id=? AND LOWER(TRIM(email))=? AND merged_into_lead_id IS NULL
          ORDER BY hidden ASC, created_at ASC LIMIT 1 FOR UPDATE`,
        [tenantId, typedEmail]);
      if (existing) { id = existing.id; sameEmailOnly = true; }
      else {
        const [[holder]] = await conn.query(
          'SELECT client_code FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND email=? ORDER BY created_at ASC LIMIT 1',
          [tenantId, typedEmail]);
        if (holder?.client_code) clientCode = holder.client_code;
      }
    }
    let code = existing?.client_code || clientCode || null;
    if (!code) code = await getNextClientCode(conn, tenantId);
    const email = text(item.email, 160).toLowerCase() || null;
    const source = text(item.source, 50) || null;
    const notes = text(item.notes, 1000) || null;
    const pickedBranch = text(item.branch, 30);
    const crmData = publicCrmFields(item);
    // The branch the visitor actually chose, when they chose a real one.
    //
    // Every public form on the site offers «فرع الدقي» and «فرع التجمع» in a
    // dropdown labelled «الفرع الأقرب إليك», and this route discarded the
    // answer and filed the lead under a branch derived from their IP —
    // branchForCountry only ever answers ONLINE_EGYPT, ONLINE_SAUDI or
    // ONLINE_ABROAD, so it can never name a physical branch. Someone asking for
    // Daqqi was recorded as an online-Egypt lead, the Daqqi team never saw them,
    // and the branch filter in the CRM showed no walk-in interest from the site
    // at all. /api/leads-public, the other public lead route, has always
    // honoured it.
    //
    // Geo remains the fallback for a visitor who picked nothing, and still
    // decides currency and pricing — which are resolved from clientContext
    // elsewhere and are not touched by this.
    // A lead keeps a switched-off branch (it is collected for when the branch opens); clients and bookings do not (lib/enabledBranches.js).
    const branchVal = normalizeBranch(pickedBranch, null) || clientContext.branch;
    let salesId = existing?.assigned_sales_id || null;
    let salesName = existing?.assigned_sales_name || null;
    const pickRep = () => getNextSalesRep(tenantId, conn, {
      branch: branchVal,
      lead: {
        source: source || 'تسجيل اهتمام',
        courseIds: Array.isArray(crmData.interestedCourseIds) ? crmData.interestedCourseIds : [],
      },
      loadsTtlMs: SINGLE_LEAD_LOADS_TTL_MS,
    });
    // A hidden or closed lead filling the form again comes back to its rep, or to the next one when it has none (lib/leadReturn.js).
    const returned = existing ? await bringBackReturningLead(conn, { tenantId, lead: existing, via: 'نموذج الموقع', pickRep }) : null;
    if (returned?.reopened && returned.owner) { salesId = returned.owner.id; salesName = returned.owner.name; }
    if (!salesId) {
      const rep = await pickRep();
      salesId = rep?.id || null;
      salesName = rep?.name || null;
    }
    let previousCrm = {};
    try { previousCrm = existing?.crm_json ? JSON.parse(existing.crm_json) : {}; } catch (_) {}
    if (Array.isArray(previousCrm.interestedCourseIds) && crmData.interestedCourseIds) {
      crmData.interestedCourseIds = [...new Set([...previousCrm.interestedCourseIds, ...crmData.interestedCourseIds])].slice(0, 30);
    }
    const crmPayload = {
      ...previousCrm,
      ...crmData,
      branch: existing ? (previousCrm.branch || branchVal) : branchVal,
      clientCode: code,
      assignedSalesId: salesId,
      assignedSalesName: salesName,
    };
    await conn.query(
      `INSERT INTO leads
         (id, tenant_id, client_code, name, email, phone, source, status, notes, branch, branch_id,
          assigned_sales_id, assigned_sales_name, crm_json, utm_source, utm_medium, utm_campaign, utm_content, utm_term,
          fbclid, gclid, deal_value, hidden, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,NOW())
       ON DUPLICATE KEY UPDATE
         -- A public form submitted again by the same number adds to the lead; it
         -- never renames it or replaces the email the desk has (anyone can type
         -- someone else's number). The new submission goes in as a note.
         name=COALESCE(NULLIF(name,''),VALUES(name)), email=COALESCE(NULLIF(email,''),VALUES(email)),
         source=COALESCE(source,VALUES(source)),
         notes=CASE WHEN VALUES(notes) IS NULL THEN notes
                    WHEN notes IS NULL OR notes='' THEN VALUES(notes)
                    ELSE CONCAT(notes, '\n', VALUES(notes)) END,
         crm_json=VALUES(crm_json), client_code=COALESCE(client_code,VALUES(client_code)),
         assigned_sales_id=COALESCE(assigned_sales_id,VALUES(assigned_sales_id)),
         assigned_sales_name=COALESCE(assigned_sales_name,VALUES(assigned_sales_name)),
         branch=COALESCE(NULLIF(branch,''),VALUES(branch)), branch_id=COALESCE(branch_id,VALUES(branch_id)),
         -- The visit that first brought them is kept (lib/visitAttribution.js).
         utm_source=COALESCE(NULLIF(utm_source,''),VALUES(utm_source)), utm_medium=COALESCE(NULLIF(utm_medium,''),VALUES(utm_medium)),
         utm_campaign=COALESCE(NULLIF(utm_campaign,''),VALUES(utm_campaign)), utm_content=COALESCE(NULLIF(utm_content,''),VALUES(utm_content)),
         utm_term=COALESCE(NULLIF(utm_term,''),VALUES(utm_term)), fbclid=COALESCE(NULLIF(fbclid,''),VALUES(fbclid)),
         gclid=COALESCE(NULLIF(gclid,''),VALUES(gclid))`,
      [id, tenantId, code, name, email, storedPhone(phone, branchVal), source || 'تسجيل اهتمام',
       'new', existing ? [`[نموذج الموقع] ${name}${email ? ` · ${email}` : ''}${sameEmailOnly ? ` · رقم تاني: ${phone}` : ''}`, notes].filter(Boolean).join(' — ').slice(0, 1000) : notes,
       branchVal, branchIdForBranch(branchVal), salesId, salesName, JSON.stringify(crmPayload),
       ...attributionValues(attributionFromRequest(req)), quotedPounds(req.body)]
    );
    await logLeadEvent(id, existing ? 'updated' : 'created', existing ? 'Public registration refreshed' : 'Public registration captured', { source: source || 'registration', assignedSalesId: salesId }, tenantId, conn);
    await conn.commit();
    transactionStarted = false;
    if (!existing) created = { name, email, phone, tenantId };
    // The ad's Lead, under the id the page fires its own with (lib/metaCapi.js).
    void metaCapi.trackLead(req, { name, email, phone, leadId: id, contentName: source || 'تسجيل اهتمام' });
    res.json({ ok: true, id, clientCode: code });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    routeError(res, e);
  } finally {
    if (registrationLock && conn) await conn.query('SELECT RELEASE_LOCK(?)', [registrationLock]).catch(() => {});
    if (conn) conn.release();
  }
  // After the connection is back: queuing the welcome needs one of its own
  // (see lib/publicLead.js — holding ours while asking for another locked the
  // pool under a burst of forms).
  if (created) await require('../lib/lifecycle').trigger('lead_created', created);
});

router.post('/api/leads-public', publicLimiter, leadFormLimiter, scalarFields('name', 'phone', 'notes', 'source', 'branch'), async (req, res) => {
  try {
    const body = req.body || {};
    const name = text(body.name, 120);
    const phone = text(body.phone, 30);
    const notes = text(body.notes, 500);
    const source = text(body.source, 50);
    const branch = text(body.branch, 30);
    if (!name || !phone) return res.status(400).json({ error: 'name and phone required' });
    const badPhone = phoneProblem(phone, branch);
    if (badPhone) return res.status(400).json(badPhone);
    if (branch && await isBranchDisabled(branch, scopedTenantId(req))) return res.status(400).json(BRANCH_NOT_OPEN);
    // Same customer submitting again (chatbot re-visit, double-click) must not create a
    // second lead row — match the number and append the note instead.
    // (owner requirement: no duplicate data)
    const lead = await capturePublicLead({ tenantId: scopedTenantId(req), name, phone, notes, source, branch, attribution: attributionFromRequest(req) });
    if (lead.busy) return res.status(409).json({ error: 'Lead submission is already being processed' });
    void metaCapi.trackLead(req, { name, phone, leadId: lead.id, contentName: source || 'lead' });
    // One answer whoever sends it (QA 55): «existing: true», or no lead id, told anyone who typed a number that it belonged to a client of the institute.
    res.json({ ok: true });
  } catch (e) {
    routeError(res, e);
  }
});

// Read is gated on 'view_leads', not 'view_settings'. This payload is the lead
// sources / stage labels the leads screen needs to render at all, and the leads
// screen is a rep's main workspace — requiring a settings permission meant every
// rep got "تعذر تحميل إعدادات CRM" on every visit, with the source dropdowns
// falling back to defaults. Writing still needs full admin (PUT below).
router.get('/api/admin/crm-settings', requireAuth, requireAdminOrStaff, requirePermission('view_leads'), async (req, res) => {
  try {
    res.json(await getTenantSetting('crm_settings', { tenantId: req.tenantId, fallback: {} }));
  } catch (e) { routeError(res, e); }
});

router.put('/api/admin/crm-settings', requireAuth, requireAdmin, async (req, res) => {
  try {
    await setTenantSetting('crm_settings', req.body || {}, { tenantId: req.tenantId, actorId: req.user?.uid });
    res.json({ ok: true });
  } catch (e) { routeError(res, e); }
});

// «توزيع الليدز»: hands the live pool to the reps switched on in «التوزيع». A request works through at most HANDOUT_CAP leads in short
// transactions (lib/leadHandout.js) and answers `remaining` (how many are still waiting) and `skip` (send it back to carry on past
// the leads no rep takes); the screen calls again until remaining is 0. Each lead handed out gets its «assigned» timeline event, and
// each rep one notice for the request.
router.post('/api/admin/leads/distribute', requireAuth, requireAdmin, async (req, res) => {
  const { mode = 'unassigned', skip = 0 } = req.body || {};
  const conn = await pool.getConnection();
  let distributionLock = null;
  try {
    const tenantId = scopedTenantId(req);
    distributionLock = `crm-distribute:${tenantId}`;
    const [[lock]] = await conn.query('SELECT GET_LOCK(?,5) AS acquired', [distributionLock]);
    if (Number(lock?.acquired) !== 1) { distributionLock = null; return res.status(409).json({ error: 'Lead distribution is already running' }); }
    // Two separate things have to stay out of the pool.
    //
    // Ten statuses are terminal and this excluded two of them: the auto-archiver
    // flips untouched unassigned leads to 'archived' while leaving hidden=0 and
    // assigned_sales_id NULL, and 'archived' is not in ('converted','lost') — so
    // every run of «توزيع الليدز» handed those dead leads back out, and with a
    // daily cap set they consumed each rep's ceiling before a real new lead
    // could reach them. leadStatuses.js is where that set is decided.
    //
    // And archive rows ("محلي قديم" …) are distributed by hand from their own
    // tab; this button is for the live pool the "محلي جديد" tab shows.
    const openStatuses = [...LEAD_STATUSES].filter(isOpenLeadStatus);
    const openPlaceholders = openStatuses.map(() => '?').join(',');
    const archive = excludeArchiveSourcesSql('source');
    const whereClause = mode === 'all'
      ? `hidden=0 AND tenant_id=? AND status IN (${openPlaceholders})${archive.sql}`
      : `hidden=0 AND tenant_id=? AND assigned_sales_id IS NULL AND (assigned_cs_id IS NULL OR assigned_cs_id='') AND status IN (${openPlaceholders})${archive.sql}`;
    const poolParams = [tenantId, ...openStatuses, ...archive.params];
    // Same eligibility as every other distributor: the reps switched on in the
    // CRM "التوزيع" screen. This used to take every active SALES *and MANAGER*
    // straight from the staff table.
    const reps = await listDistributableReps(tenantId, conn);
    if (!reps.length) {
      return res.status(409).json({ ok: false, assigned: 0, error: 'لا يوجد مندوب مبيعات مفعّل للتوزيع — فعّله من إعدادات العملاء المحتملين ← التوزيع' });
    }
    let rrIdx = Number(await getTenantSetting('crm_rr_index', { tenantId, fallback: 0, db: conn })) || 0;
    // Optional ceiling on how many leads one rep may be handed in a day. Without
    // it, a large import lands on the team all at once and a rep with 200 new
    // names works none of them properly. Counts what each rep already received
    // today, from any source, so the cap is a real daily total and not just a
    // limit on this run. Absent or zero means no ceiling, exactly as before.
    const dailyCap = Math.max(0, Number(req.body?.dailyCap) || 0);
    const assignedToday = new Map();
    if (dailyCap > 0) {
      // Cairo's day, as a range on the bare column. assigned_at holds a UTC
      // instant, so comparing its calendar date to the database's date counted
      // from UTC midnight — 02:00 or 03:00 in Cairo — and the daily cap reset in
      // the small hours instead of at midnight. The range also keeps the index.
      const [todayRows] = await conn.execute(
        `SELECT assigned_sales_id AS id, COUNT(*) AS n
           FROM leads
          WHERE tenant_id=? AND assigned_sales_id IS NOT NULL
            AND assigned_at >= ${sqlCairoDayStartUtc()}
            AND assigned_at <  ${sqlCairoDayEndUtc()}
          GROUP BY assigned_sales_id`,
        [tenantId]
      );
      todayRows.forEach(row => assignedToday.set(String(row.id), Number(row.n) || 0));
    }
    const atCap = rep => dailyCap > 0 && (assignedToday.get(String(rep.id)) || 0) >= dailyCap;
    // Full on either ceiling. This drives the stop condition as well as the
    // skip, because the skip retries the same lead with the next rep — without
    // a matching stop condition a team that is entirely full would loop forever.
    //
    // And each rep's own cap from «التوزيع» — «دي بتاخد 5 في اليوم». The roster
    // leaves out a rep already at it, but a rep one short passed that check and
    // then took as many leads as this loop reached them; it is counted here as
    // they are handed out.
    const full = rep => atCap(rep)
      || (rep.maxOpenLeads != null && rep.activeLeads >= rep.maxOpenLeads)
      || !hasRoom({ intake_limit: rep.intakeLimit }, rep.taken);

    // One extra virtual "no rep" slot in the cycle alongside the real reps, so roughly
    // 1 in (reps+1) leads is deliberately left unassigned instead of force-distributing
    // every lead — those land in the "محلي جديد" tab for manual placement. (owner request)
    const totalSlots = reps.length + 1;
    let skippedAtCap = 0;
    // Leads no rep's course and source rules take (a rep set to «دبلومة العلاج
    // النفسي» only, or to «فيسبوك ليدز» only). They stay here, in the pool.
    let unmatched = 0;
    const done = await handOutInChunks({
      conn, tenantId, label: 'توزيع تلقائي لـ', actor: req.user?.email || 'admin', skip, placedLeaveThePool: mode !== 'all',
      readChunk: async (db, offset, limit) => (await db.query(
        `SELECT id,source,interested_course_ids_json,crm_json FROM leads WHERE ${whereClause} ORDER BY created_at ASC, id ASC LIMIT ? OFFSET ? FOR UPDATE`,
        [...poolParams, limit, offset]))[0],
      place: async rows => {
        const placements = [];
        for (let i = 0; i < rows.length; i++) {
          // Everyone full: stop rather than spin through the remaining leads.
          if (reps.every(full)) { skippedAtCap += rows.length - i; return { placements, stop: true }; }
          const takes = rep => !full(rep) && repTakesLead(rep, rows[i]);
          if (!reps.some(takes)) { unmatched++; continue; }
          // Skip a rep who is full or does not take this lead and let the cycle
          // carry on, so the lead goes to the next person rather than being
          // dropped. Both ceilings count: today's cap, and the open-leads cap — the
          // roster was filtered once, before any of these leads were handed out, so
          // it has to stay current in the batch. The no-rep slot still leaves this
          // lead in the pool, as it always did.
          let rep = null;
          for (let tries = 0; tries < totalSlots && !rep; tries++) {
            const slot = rrIdx % totalSlots;
            rrIdx++;
            if (slot === reps.length) break;
            if (takes(reps[slot])) rep = reps[slot];
          }
          if (!rep) continue;
          rep.activeLeads += 1;
          rep.taken = (rep.taken || 0) + 1;
          if (dailyCap > 0) assignedToday.set(String(rep.id), (assignedToday.get(String(rep.id)) || 0) + 1);
          placements.push({ id: rows[i].id, salesId: rep.id, salesName: rep.name });
        }
        return { placements };
      },
      afterChunk: db => setTenantSetting('crm_rr_index', rrIdx, { tenantId, actorId: req.user?.uid, db }),
    });
    await notifyReps(tenantId, done.perRep);
    const [[left]] = await conn.query(`SELECT COUNT(*) AS n FROM leads WHERE tenant_id=? AND ${whereClause}`, [tenantId, ...poolParams]);
    // What a full team could not take is counted as before; leads no rep takes at the front are not work for the next request.
    const notYetRead = Math.max(0, Number(left.n) - done.skip);
    const remaining = done.exhausted ? 0 : notYetRead;
    if (skippedAtCap) skippedAtCap += notYetRead;
    res.json({ ok: true, assigned: done.assigned, reps: reps.length, skippedAtCap, unmatched, dailyCap, remaining, skip: done.skip });
  } catch (e) {
    routeError(res, e);
  } finally {
    if (distributionLock) await conn.query('SELECT RELEASE_LOCK(?)', [distributionLock]).catch(() => {});
    conn.release();
  }
});

router.post('/api/public/checkout-intent', requireAuth, publicLimiter, scalarFields('itemId', 'itemType', 'itemTitle', 'customerName', 'customerEmail', 'customerPhone', 'paymentLinkToken', 'payMode', 'promoCode', 'nationalId', 'shownAmount'), async (req, res) => {
  let conn;
  let transactionStarted = false;
  let checkoutLock = null;
  try {
    const {
      itemId, itemType, itemTitle, customerName, customerEmail, customerPhone,
      paymentLinkToken, payMode, promoCode,
    } = req.body || {};
    // 'cash' or 'installment'. The rate is applied here and never taken from
    // the client: /enroll showed a discounted price and sent none of it, so a
    // customer who picked قسط was billed the full list price at checkout.
    const normalizedPayMode = payMode === 'installment' ? 'installment' : 'cash';
    // Where the visitor came from (lib/visitAttribution.js), on the order and the lead.
    const attribution = attributionFromRequest(req);
    const { uid, email } = req.user;
    if (!uid) return res.status(401).json({ error: 'Authenticated customer required' });
    // The account is the identity, not the body. A WhatsApp-only client has no
    // email at all and used to be turned away here — unable to buy anything.
    const identity = await resolveSubscriberRow(req, ['id', 'lead_id', 'email', 'phone']);
    const accountEmail = String(email || identity?.email || '').toLowerCase().trim();
    // A new customer signs up with a number alone and has no client record until
    // they buy: no email, no record — and this turned them away with a 401. From
    // 8 Sep 2026 every order attempted on the site was refused here (19 of 19).
    // The account's own number is the identity; their record is opened below.
    let accountPhone = '';
    if (!accountEmail && !identity) {
      const [[account]] = await pool.query(
        'SELECT phone FROM users WHERE id=? AND tenant_id=? AND is_active=1 LIMIT 1', [uid, scopedTenantId(req)]);
      accountPhone = String(account?.phone || '').trim();
      if (!accountPhone) return res.status(401).json({ error: 'Authenticated customer required' });
    }
    const normalizedType = String(itemType || '').toLowerCase();
    if (!['course', 'bundle', 'consultation', 'certificate'].includes(normalizedType)) {
      return res.status(400).json({ error: 'Invalid item type' });
    }
    if (!itemId && normalizedType !== 'consultation') {
      return res.status(400).json({ error: 'itemId required' });
    }
    const tenantId = scopedTenantId(req);
    // A supplied email may never point the checkout at a different account: the
    // subscriber below is looked up by it. When the account has its own email the
    // body must match it exactly; when it doesn't, the supplied address is
    // accepted as contact detail only and the identity stays the account link.
    const requestedEmail = String(customerEmail || '').toLowerCase().trim();
    if (accountEmail && requestedEmail && requestedEmail !== accountEmail) {
      return res.status(403).json({ error: 'Checkout email must match the authenticated account' });
    }
    const normalizedEmail = accountEmail || requestedEmail;
    // «متخلص السيستم يقبل عميل دفع بدون رقم تليفون حقيقي»: the order carries a
    // number the institute can reach — the one typed here, else the account's.
    const contactPhone = String(customerPhone || identity?.phone || accountPhone || '').trim();
    if (!isRealPhone(contactPhone)) {
      return res.status(400).json({
        error: 'اكتب رقم موبايل صحيح (واتساب) علشان نتواصل معاك بخصوص الطلب — مصري أو بكود الدولة.',
        code: 'PHONE_REQUIRED',
      });
    }
    // A Dokki client buys in pounds wherever they are (lib/branchCurrency.js). The number typed here is contact detail, not identity: it never gives anybody the pound
    // prices, but an account with no client record yet that types a Dokki client's number is refused in another currency.
    const visitor = await resolveClientContext(req);
    if (!visitor.locationResolved) {
      return res.status(503).json({ error: 'Customer location could not be verified', code: 'LOCATION_UNAVAILABLE' });
    }
    const clientContext = await contextForClient(pool, visitor, { tenantId, subscriberId: identity?.id, uid, email: accountEmail, phone: accountPhone });
    if (!identity && clientContext.currency !== 'EGP') assertBranchCurrency(await branchOfClient(pool, { tenantId, phone: contactPhone }), clientContext.currency);
    conn = await pool.getConnection();
    const branch = clientContext.branch;
    const branchId = branchIdForBranch(branch);
    let paymentLink = null;
    if (paymentLinkToken) {
      [[paymentLink]] = await conn.query(
        `SELECT id,item_type,item_id,amount,currency,subscriber_id,expires_at,used_at,used_by_order_id
           FROM payment_links
          WHERE tenant_id=? AND token=? LIMIT 1`,
        [tenantId, String(paymentLinkToken)]
      );
      if (!paymentLink) return res.status(404).json({ error: 'Payment link not found' });
      if ((await paymentLinkState(conn, { tenantId, link: paymentLink })).spent) return res.status(409).json({ error: 'Payment link already used' });
      if (new Date(paymentLink.expires_at).getTime() <= Date.now()) {
        return res.status(410).json({ error: 'Payment link expired' });
      }
      if (paymentLink.item_type !== normalizedType || String(paymentLink.item_id) !== String(itemId)) {
        return res.status(409).json({ error: 'Payment link item does not match checkout' });
      }
    }

    // Product prices are authoritative on the server. Never trust a price sent
    // by the browser, even on the manually reviewed transfer path.
    // The cash and instalment discounts marketing set (التسويق ← الخصومات), read when the order is made —
    // the amount, and the plan an instalment pays towards, are fixed on it from here on.
    // A course or path is priced by lib/effectivePrice.js — the marketing discount the site shows,
    // the customer's code, then the pay mode — the same rule GET /api/public/prices showed them.
    const pricingContext = await loadPricingContext(conn, tenantId);
    // The Egypt site's two prices (lib/egyptianPricing.js): which one this client is entitled to. Off — the default — nothing here is read.
    let audience = null;
    if (pricingContext.egyptianPricing.enabled && clientContext.currency === 'EGP' && (normalizedType === 'course' || normalizedType === 'bundle') && !paymentLink) {
      audience = await resolveAudience(conn, { tenantId, subscriberId: identity?.id || null, typedId: req.body?.nationalId });
      if (audience.error) return res.status(audience.error.status).json({ error: audience.error.message, code: audience.error.code });
    }
    // A payment link carries its own agreed amount; a code has nothing to take off it.
    const wantedCode = paymentLinkToken ? '' : cleanCode(promoCode).slice(0, 50);
    let quote = null;
    let expectedAmount = 0;
    let basePrice = 0;
    let expectedCurrency = clientContext.currency;
    let canonicalTitle = String(itemTitle || '').trim().slice(0, 500);
    // What a consultation checkout books, opened against its order below.
    let consultationBooking = null;
    if (normalizedType === 'course') {
      const [[course]] = await conn.query(
        'SELECT id, title, title_ar, price_egp, price_sar, price_usd FROM courses WHERE id=? AND tenant_id=? LIMIT 1',
        [itemId, tenantId]
      );
      if (!course) return res.status(404).json({ error: 'Course not found' });
      basePrice = Number(course[`price_${expectedCurrency.toLowerCase()}`]) || 0;
      quote = basePrice > 0 ? await resolveEffectivePrice(conn, {
        type: 'course', itemId, currency: expectedCurrency, tenantId, payMode: normalizedPayMode,
        promoCode: wantedCode, base: basePrice, context: pricingContext, egyptian: audience?.egyptian === true,
        promoHolder: { phone: contactPhone, email: normalizedEmail },
      }) : null;
      expectedAmount = quote ? quote.dueNow : 0;
      canonicalTitle = course.title_ar || course.title || canonicalTitle;
    } else if (normalizedType === 'bundle') {
      const [[bundle]] = await conn.query(
        'SELECT id, title, price_egp, price_sar, price_usd FROM bundles WHERE id=? AND tenant_id=? LIMIT 1',
        [itemId, tenantId]
      );
      if (!bundle) return res.status(404).json({ error: 'Bundle not found' });
      basePrice = Number(bundle[`price_${expectedCurrency.toLowerCase()}`]) || 0;
      quote = basePrice > 0 ? await resolveEffectivePrice(conn, {
        type: 'bundle', itemId, currency: expectedCurrency, tenantId, payMode: normalizedPayMode,
        promoCode: wantedCode, base: basePrice, context: pricingContext, egyptian: audience?.egyptian === true,
        promoHolder: { phone: contactPhone, email: normalizedEmail },
      }) : null;
      expectedAmount = quote ? quote.dueNow : 0;
      canonicalTitle = bundle.title || canonicalTitle;
    } else if (normalizedType === 'certificate') {
      const [[certificate]] = await conn.query(
        `SELECT cr.id, cr.price, cr.currency, cr.custom_name, cr.type
           FROM certificate_requests cr
           JOIN subscribers s ON s.id=cr.subscriber_id AND s.tenant_id=cr.tenant_id
          WHERE cr.id=? AND cr.tenant_id=? AND (cr.subscriber_id=? OR (?<>'' AND LOWER(TRIM(s.email))=?))
            AND cr.status IN ('PENDING','PRICED') LIMIT 1`,
        [itemId, tenantId, identity?.id || '', normalizedEmail, normalizedEmail]
      );
      if (!certificate) return res.status(404).json({ error: 'Eligible certificate request not found' });
      // What is left of it, not its whole price (1 Dec 2026).
      const ask = await certificateAsk(conn, { tenantId, requestId: certificate.id });
      // No price anywhere (list, client, request): nothing is taken until one is set (18 Dec 2026 — every certificate has a price before it is paid).
      if (ask === null) return res.status(409).json({ error: 'الشهادة دي لسه ملهاش سعر — كلمنا على واتساب وهنسعّرها لك الأول.', code: 'CERTIFICATE_PRICE_MISSING' });
      expectedAmount = ask;
      if (Number(certificate.price) > 0 && expectedAmount === 0) {
        return res.status(409).json({ error: 'الشهادة دي مدفوعة بالكامل أو عليها دفعة بتتراجع.', code: 'CERTIFICATE_NOTHING_OWED' });
      }
      const certificateCurrency = String(certificate.currency || '').toUpperCase();
      if (clientContext.branch === 'DAQQI') assertBranchCurrency('DAQQI', certificateCurrency);
      if (certificateCurrency !== expectedCurrency) {
        return res.status(409).json({
          error: 'Certificate price currency does not match the verified customer location',
          code: 'CURRENCY_CONTEXT_MISMATCH',
        });
      }
      canonicalTitle = certificate.custom_name || certificate.type || canonicalTitle;
    } else if (normalizedType === 'consultation') {
      const therapistId = String(req.body?.therapistId || '').trim();
      if (paymentLink) {
        const [[consultation]] = await conn.query(
          `SELECT c.id,c.client_email,c.subscriber_id,c.amount,c.currency,t.name AS therapist_name
             FROM consultations c
             JOIN therapists t ON t.id=c.therapist_id AND t.tenant_id=c.tenant_id
            WHERE c.id=? AND c.tenant_id=? AND c.deleted_at IS NULL
              AND c.status IN ('PENDING','CONFIRMED') LIMIT 1`,
          [itemId, tenantId]
        );
        if (!consultation) return res.status(404).json({ error: 'Consultation not found' });
        consultationBooking = { existingId: consultation.id };
        // Either proof of ownership is enough. Email alone rejected every
        // WhatsApp-only client outright, since theirs is always the empty string.
        const ownsBySubscriber = identity?.id && String(consultation.subscriber_id || '') === String(identity.id);
        const ownsByEmail = normalizedEmail
          && String(consultation.client_email || '').toLowerCase().trim() === normalizedEmail;
        if (consultation.client_email && !ownsBySubscriber && !ownsByEmail) {
          return res.status(403).json({ error: 'Consultation belongs to another customer' });
        }
        expectedAmount = Number(consultation.amount) || Number(paymentLink.amount) || 0;
        canonicalTitle = `Consultation - ${consultation.therapist_name}`;
      } else if (String(req.body?.subtype || '').toLowerCase() === 'express') {
        // Ahead of the therapist branch: the express button also carries the
        // express doctor's id, and taking it as a regular booking charged that
        // doctor's own price while the page showed the express one.
        const content = await getTenantSetting('content', { tenantId, fallback: {}, db: conn });
        expectedAmount = expressPrice(content, expectedCurrency);
        if (!expectedAmount) {
          return res.status(409).json({
            error: 'سعر الجلسة السريعة لسه متحددش بالعملة دي — كلمنا على واتساب وهنحجزلك',
            code: 'EXPRESS_PRICE_UNSET',
          });
        }
        canonicalTitle = 'Express consultation';
        // A rule marketing aimed at consultations — all of them, or the express
        // doctor's — by lib/effectivePrice.js, as a course's discount is.
        basePrice = expectedAmount;
        quote = await resolveEffectivePrice(conn, {
          type: 'consultation', itemId: String(content['express.therapistId'] || 'express'), currency: expectedCurrency,
          tenantId, promoCode: wantedCode, base: expectedAmount, context: pricingContext,
        });
        if (quote) expectedAmount = quote.dueNow;
        const [[expressTherapist]] = content['express.therapistId']
          ? await conn.query('SELECT id, name FROM therapists WHERE id=? AND tenant_id=? LIMIT 1', [content['express.therapistId'], tenantId])
          : [[null]];
        consultationBooking = {
          therapistId: expressTherapist?.id || null, sessionDate: '', slot: null, source: 'site_express',
          durationMinutes: consultationSettings(content).durationMinutes, label: 'جلسة سريعة',
        };
      } else if (therapistId) {
        const [[therapist]] = await conn.query(
          `SELECT id, name, price_egp, price_sar, price_usd, session_duration_minutes FROM therapists
            WHERE id=? AND tenant_id=? AND is_active=1 AND is_consultation_enabled=1 LIMIT 1`,
          [therapistId, tenantId]
        );
        if (!therapist) return res.status(404).json({ error: 'Therapist not available' });
        // The date arrives in the URL, so it is checked here against the rules
        // «إعدادات الاستشارات» sets — not in the past, not beyond the booking
        // window, the slot on that weekday and far enough ahead — on the Cairo
        // day the desk and the customer are both looking at.
        const content = await getTenantSetting('content', { tenantId, fallback: {}, db: conn });
        const sessionDate = String(req.body?.sessionDate || '').trim();
        const slot = await findSlot(conn, { tenantId, therapistId, slotId: String(req.body?.slotId || '').trim() });
        const refused = bookingRuleError({ sessionDate, slot, settings: consultationSettings(content) });
        if (refused) return res.status(400).json(refused);
        // A day the lecturer has closed (lib/therapistAvailability.js): the weekly hours repeat, this one does not.
        if (await isDayBlocked(conn, { tenantId, therapistId, date: sessionDate })) {
          return res.status(409).json({ code: 'THERAPIST_DAY_BLOCKED', error: 'الدكتور مش متاح في اليوم ده — اختار يوم تاني' });
        }
        basePrice = Number(therapist[`price_${expectedCurrency.toLowerCase()}`]) || 0;
        quote = basePrice > 0 ? await resolveEffectivePrice(conn, {
          type: 'consultation', itemId: therapistId, currency: expectedCurrency, tenantId,
          promoCode: wantedCode, base: basePrice, context: pricingContext,
        }) : null;
        expectedAmount = quote ? quote.dueNow : basePrice;
        canonicalTitle = `Consultation - ${therapist.name}`;
        consultationBooking = {
          therapistId, sessionDate, slot, source: 'site_regular',
          durationMinutes: therapist.session_duration_minutes || consultationSettings(content).durationMinutes,
          label: therapist.name,
        };
      } else {
        return res.status(400).json({ error: 'therapistId required' });
      }
    }
    // A code the customer typed and cannot have is said, not dropped: paying
    // without the discount they were expecting is its own complaint. A code
    // beaten by the price already running is no reason to refuse — they pay the lower.
    if (quote?.promoError && quote.promoError.code !== 'PROMO_NOT_BETTER') {
      return res.status(400).json({ error: quote.promoError.message, code: quote.promoError.code });
    }
    if (!Number.isFinite(expectedAmount) || expectedAmount <= 0) return res.status(400).json({ error: 'A positive server-verifiable amount is required' });
    // The page sends the figure it showed (only while the two prices are on): a different one means the page is stale — a stored ID, an offer that ended —
    // and is told the price instead of being charged another one silently.
    if (quote?.egyptian && req.body?.shownAmount != null && req.body.shownAmount !== '' && !priceMatches(req.body.shownAmount, expectedAmount)) {
      return res.status(409).json({ error: 'السعر اتغيّر — راجع السعر الجديد وكمّل', code: 'PRICE_CHANGED', price: expectedAmount });
    }
    if (paymentLink) {
      const linkCurrency = String(paymentLink.currency || '').toUpperCase();
      if (clientContext.branch === 'DAQQI') assertBranchCurrency('DAQQI', linkCurrency);
      if (linkCurrency !== expectedCurrency) {
        return res.status(409).json({
          error: 'Payment link currency does not match the verified customer location',
          code: 'CURRENCY_CONTEXT_MISMATCH',
        });
      }
      expectedAmount = Number(paymentLink.amount);
      if (!Number.isFinite(expectedAmount) || expectedAmount <= 0) {
        return res.status(409).json({ error: 'Payment link amount is invalid' });
      }
    }

    const checkoutDiscriminator = [tenantId, uid, normalizedEmail, normalizedType, itemId || '', paymentLink?.id || '', req.body?.therapistId || '', req.body?.sessionDate || '', req.body?.subtype || ''].join(':');
    checkoutLock = `checkout:${crypto.createHash('sha256').update(checkoutDiscriminator).digest('hex').slice(0, 48)}`;
    const [[lockResult]] = await conn.query('SELECT GET_LOCK(?,5) AS acquired', [checkoutLock]);
    if (Number(lockResult?.acquired) !== 1) return res.status(409).json({ error: 'Checkout is already being processed' });

    await conn.beginTransaction();
    transactionStarted = true;
    // Locked by id: the subscriber was already resolved from the account, so the
    // body cannot steer this at somebody else's record.
    let [[subscriber]] = identity
      ? await conn.query(
        'SELECT id, lead_id FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
        [identity.id, tenantId]
      )
      : [[null]];
    // The account with a number and no email: its client record is opened here,
    // tied to the account, so the order has an owner — the receipt upload and the
    // card confirmation both find the customer through it. The email typed on
    // the form is contact detail, not identity, and is not written to the record.
    if (!subscriber && !accountEmail) {
      subscriber = await ensureSubscriberForOrder(conn, {
        tenantId, uid, email: '', name: String(customerName || '').trim(), phone: accountPhone,
        fallbackBranch: branch, fallbackBranchId: branchId,
      });
    }
    // A national ID typed at this booking goes onto the client's record (never to a second client), so the next booking and the desk know him as Egyptian.
    if (audience?.store && audience.nationalId) {
      if (!subscriber) {
        subscriber = await ensureSubscriberForOrder(conn, {
          tenantId, uid, email: accountEmail, name: String(customerName || '').trim(), phone: contactPhone,
          fallbackBranch: branch, fallbackBranchId: branchId,
        });
      }
      await storeNationalId(conn, { tenantId, subscriberId: subscriber.id, nationalId: audience.nationalId });
    }
    // The order an unpaid link was last opened on: it is opened again on that same order.
    let linkOrderId = null;
    let linkStampedBy = null;
    if (paymentLink) {
      const [[lockedLink]] = await conn.query(
        `SELECT id,subscriber_id,expires_at,used_at,used_by_order_id
           FROM payment_links WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE`,
        [paymentLink.id, tenantId]
      );
      const linkState = lockedLink ? await paymentLinkState(conn, { tenantId, link: lockedLink }) : { spent: true };
      linkOrderId = linkState.reuseOrderId || null;
      linkStampedBy = lockedLink?.used_by_order_id || null;
      if (!lockedLink || linkState.spent || new Date(lockedLink.expires_at).getTime() <= Date.now()) {
        const error = new Error('Payment link is no longer available');
        error.status = 409;
        throw error;
      }
      if (lockedLink.subscriber_id && String(lockedLink.subscriber_id) !== String(subscriber?.id || '')) {
        const error = new Error('Payment link belongs to another customer');
        error.status = 403;
        throw error;
      }
    }
    // The person, by the shared matcher — their number or their email. By email
    // alone a customer who signs in with a number never matched, and the INSERT
    // that followed collided on their number and rewrote that lead with
    // ON DUPLICATE KEY UPDATE: its name, and its whole crm_json, the desk's
    // notes included. And a lead it did create had no client code and no rep.
    const existingLead = subscriber?.lead_id ? null
      : await findLeadByContact(conn, { tenantId, phone: contactPhone, email: normalizedEmail });
    const leadId = subscriber?.lead_id || existingLead?.id || null;
    if (leadId) {
      // A checkout says what they are buying; it does not rename them.
      await conn.query(
        `UPDATE leads
            SET crm_json=JSON_SET(IF(JSON_VALID(crm_json), crm_json, '{}'), '$.itemTitle', ?, '$.itemType', ?),
                branch=COALESCE(NULLIF(branch,''), ?), branch_id=COALESCE(branch_id, ?), ${fillAttributionSql()}
          WHERE id=? AND tenant_id=?`,
        [canonicalTitle || null, normalizedType, branch, branchId, ...attributionValues(attribution), leadId, tenantId]
      );
    } else {
      const crmJson = JSON.stringify({ interestedCourseIds: itemId ? [itemId] : [], itemTitle: canonicalTitle, itemType: normalizedType });
      const rep = await getNextSalesRep(tenantId, conn, {
        branch, lead: { source: 'checkout_intent', courseIds: itemId ? [itemId] : [] }, loadsTtlMs: SINGLE_LEAD_LOADS_TTL_MS,
      }).catch(() => null);
      // A number already on a lead the matcher could not see (a hidden one) is
      // left as it is: the no-op update writes nothing over it.
      await conn.query(
        `INSERT INTO leads (id, tenant_id, client_code, name, email, phone, source, status, branch, branch_id, hidden, crm_json,
           assigned_sales_id, assigned_sales_name, utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, gclid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'checkout_intent', 'new', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE id=id`,
        // NULL rather than '' — leads.email is unique per tenant, so a blank string
        // would make the second email-less checkout collide with the first.
        [uuidv4(), tenantId, await getNextClientCode(conn, tenantId),
         String(customerName || normalizedEmail.split('@')[0] || 'عميل').trim().slice(0, 255),
         normalizedEmail || null,
         storedPhone(contactPhone, branch), branch, branchId, crmJson, rep?.id || null, rep?.name || null, ...attributionValues(attribution)]
      );
    }
    // Reuse of a recent pending order is keyed on the customer. With no email the
    // subscriber link is the only safe key — matching on customer_email='' would
    // hand this checkout somebody else's unclaimed order.
    let pendingOrder = null;
    if (!paymentLink && (normalizedEmail || subscriber?.id)) {
      const ownerSql = normalizedEmail ? 'customer_email=?' : 'subscriber_id=?';
      const ownerParam = normalizedEmail || subscriber.id;
      // Never an order the customer has already started paying: one with a
      // receipt waiting for the accountant, or a card charge opened at Paymob.
      // Rewriting its amount and plan (instalment → cash) under them meant the
      // accountant approved a 2,325 receipt against an 8,500 cash order — full
      // access, nothing owed — and a card charge fixed at the old figure was
      // booked as the new one. Those keep their terms; this checkout gets its own.
      [[pendingOrder]] = await conn.query(
        `SELECT o.id FROM orders o
         WHERE o.tenant_id=? AND o.${ownerSql} AND o.type=? AND o.item_id=? AND o.status='pending'
           AND o.created_at>=DATE_SUB(NOW(), INTERVAL 24 HOUR)
           AND o.charge_amount IS NULL
           -- Never an order for one entry of an installment plan (routes/me-payments.js):
           -- it is for the same course, and reused here its amount and plan would be rewritten.
           AND NOT (JSON_VALID(o.notes) AND JSON_VALUE(o.notes, '$.payMode') <=> 'plan_entry')
           AND NOT EXISTS (SELECT 1 FROM payment_proofs pp
                            WHERE pp.order_id=o.id AND pp.tenant_id=o.tenant_id AND pp.status IN ('PENDING','APPROVED'))
         ORDER BY o.created_at DESC LIMIT 1 FOR UPDATE`,
        [tenantId, ownerParam, normalizedType.toUpperCase(), itemId || normalizedType]
      );
    }
    const orderId = pendingOrder?.id || linkOrderId || uuidv4();
    const notes = JSON.stringify({
      checkout: 'manual_transfer',
      therapistId: req.body?.therapistId || null,
      sessionDate: req.body?.sessionDate || null,
      sessionType: req.body?.sessionType || null,
      subtype: req.body?.subtype || null,
      // The hour the customer picked: without it every paid booking landed at 00:00.
      slotId: req.body?.slotId || null,
      paymentLinkId: paymentLink?.id || null,
      // An instalment's amount is its first payment; the plan is what it pays
      // towards (lib/orderPlan.js reads it when the order is confirmed).
      payMode: normalizedPayMode,
      planTotal: quote?.planTotal || null,
      // How the price was made, for whoever reads the order later.
      pricing: quote ? { base: quote.base, price: quote.price, discount: quote.discount, ...(quote.egyptian ? { tier: quote.egyptian.tier } : {}) } : null,
      // The visitor's ad click, for the Purchase sent when Paymob's callback
      // marks the order paid — that request comes from Paymob, not from them.
      adContext: metaCapi.adContextFromRequest(req),
    });
    await conn.query(
      `INSERT INTO orders
         (id, subscriber_id, item_id, item_title, type, status, amount, currency, payment_method,
          customer_name, customer_email, customer_phone, course_id, bundle_id, notes, coupon_code, tenant_id, branch_id,
          utm_source, utm_medium, utm_campaign, utm_content, utm_term, fbclid, gclid, created_at)
       VALUES (?,?,?,?,?,'pending',?,?, 'TRANSFER',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NOW())
       ON DUPLICATE KEY UPDATE amount=VALUES(amount), currency=VALUES(currency), coupon_code=VALUES(coupon_code),
         item_title=VALUES(item_title), customer_name=VALUES(customer_name),
         customer_phone=VALUES(customer_phone), notes=VALUES(notes), tenant_id=VALUES(tenant_id), branch_id=VALUES(branch_id)`,
      [orderId, subscriber?.id || null, itemId || normalizedType, canonicalTitle || normalizedType,
       normalizedType.toUpperCase(), expectedAmount, expectedCurrency,
       String(customerName || '').trim().slice(0, 255), normalizedEmail || null, contactPhone.slice(0, 50),
       normalizedType === 'course' ? itemId : null, normalizedType === 'bundle' ? itemId : null,
       notes, quote?.discount?.code || null, tenantId, branchId, ...attributionValues(attribution)]
    );
    // Which price tier the order was priced at and, for an Egyptian, what the discount was and that it rested on a national ID (or on his record).
    // Written only while the two prices are on, so an order made with them off is the row it always was.
    if (pricingContext.egyptianPricing.enabled) {
      const egyptian = quote?.egyptian || null;
      await conn.query(
        'UPDATE orders SET price_tier=?, list_price=?, egyptian_discount=?, discount_basis=? WHERE id=? AND tenant_id=?',
        [egyptian?.tier || null, egyptian ? egyptian.shown : null, egyptian?.discount > 0 ? egyptian.discount : null,
          egyptian?.audience === 'egyptian' ? audience?.basis || null : null, orderId, tenantId]);
    }
    if (paymentLink) {
      const [consumed] = await conn.query(
        `UPDATE payment_links
            SET used_at=NOW(),used_by_order_id=?
          WHERE id=? AND tenant_id=? AND (used_at IS NULL OR used_by_order_id <=> ?) AND expires_at>NOW()`,
        [orderId, paymentLink.id, tenantId, linkStampedBy]
      );
      if (Number(consumed.affectedRows) !== 1) throw new Error('Payment link redemption conflict');
    }
    // «طلبات الاستشارات مش بتظهر ابدا»: the request is on the desk's list from
    // this moment, unpaid, rather than only once a receipt is approved.
    let openedConsultation = null;
    if (consultationBooking?.existingId) {
      await conn.query('UPDATE consultations SET order_id=? WHERE id=? AND tenant_id=?',
        [orderId, consultationBooking.existingId, tenantId]);
    } else if (consultationBooking) {
      openedConsultation = await openConsultationRequest(conn, {
        tenantId, orderId, branchId, subscriberId: subscriber?.id || null,
        name: String(customerName || '').trim() || normalizedEmail.split('@')[0],
        email: normalizedEmail || null, phone: contactPhone,
        therapistId: consultationBooking.therapistId, sessionDate: consultationBooking.sessionDate,
        slot: consultationBooking.slot, sessionType: req.body?.sessionType, source: consultationBooking.source,
        amount: expectedAmount, currency: expectedCurrency, durationMinutes: consultationBooking.durationMinutes,
      });
    }
    await conn.commit();
    transactionStarted = false;
    if (openedConsultation?.created) {
      const when = consultationBooking.sessionDate || 'موعد يتحدد بالتواصل';
      createNotification('consultation', '🗓️ طلب استشارة جديد',
        `${String(customerName || '').trim() || 'عميل'} · ${consultationBooking.label} · ${when} — لم يُدفع بعد`,
        { consultationId: openedConsultation.id, orderId, link: '/dashboard/consultations' }, tenantId)
        .catch(error => logger.warn('[checkout-intent] consultation notification failed', { error: error.message }));
    }
    res.json({
      ok: true, orderId, amount: expectedAmount, currency: expectedCurrency,
      payMode: normalizedPayMode,
      basePrice: (quote?.egyptian ? quote.base : basePrice) || undefined,
      listPrice: quote && !paymentLink ? quote.price : undefined,
      discount: quote && !paymentLink ? quote.discount : undefined,
      planTotal: quote?.planTotal || undefined,
      ...(quote?.egyptian ? { egyptian: { ...quote.egyptian, ...(audience?.nationalId ? { nationalIdMasked: maskNationalId(audience.nationalId) } : {}) } } : {}),
    });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[checkout-intent]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not create checkout order', ...(['NATIONAL_ID_TAKEN', 'DOKKI_POUNDS_ONLY'].includes(e.code) ? { code: e.code } : {}) });
  } finally {
    if (checkoutLock && conn) await conn.query('SELECT RELEASE_LOCK(?)', [checkoutLock]).catch(() => {});
    if (conn) conn.release();
  }
});

module.exports = router;
