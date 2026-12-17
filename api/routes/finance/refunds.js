'use strict';
// Refund requests, from asking to paying out.
// One part of routes/finance.js, which puts the parts back together in order.
const { Router } = require('express');
const { paymentEgpSql } = require('../../lib/paymentEgp');
const {
  pool,
  applyRefundReversal,
  applyUnlinkedRefund,
  itemTitle,
  parseItem,
  logClientEvent,
  createNotification,
  requireAuth,
  requireAdmin,
  requireAdminOrStaff,
  requireAnyPermission,
  financialRecordMatches,
  financialScopeClause,
  resolveFinancialScope,
  logFinancialAudit,
  logger,
} = require('./_shared');

const { tryJson, parseLimit, parseOffset } = require('../../lib/helpers');
const { assertRegisteredBox, loadBoxCatalog, PAYMOB, isPaymobMethod } = require('../../lib/boxCatalog');
const { acquireBoxLock, releaseBoxLock, BOXES_BUSY } = require('../../lib/boxLock');
const { assertBoxCovers } = require('../../lib/boxBalances');
const { administrationOr, requireAdministration } = require('../../lib/administration');
const { PAYMOB_GATEWAY_ACTOR } = require('../../lib/paymobReview');
const { takeBackPointsForRefund } = require('../../lib/loyalty');

const router = Router();

// ── Refund requests list & status update ──────────────────────────────────
// Customer service reads the list and escalates (manage_inbox) without the
// accounts screens; deciding and paying out stay on approve_refunds.

router.get('/api/admin/finance/refunds', requireAuth, requireAdminOrStaff, requireAnyPermission('view_financial', 'manage_inbox'), async (req, res) => {
  try {
    const scope = resolveFinancialScope(req, {
      requestedBranch: req.query.branch || null,
      allowAssigned: true,
      repOpen: true,
    });
    const { sql: scopeSql, params: scopeParams } =
      financialScopeClause(scope, { branchColumn: 'rr.branch_id' });
    // A page at a time with the database's counts (18 Nov 2026): the screen held the newest 500 and counted, filtered and listed its dropdowns from those.
    //   ?limit= (default 50, most 200) &offset=; the filters status (ESCALATED too), q, course (title), branch, owner, sales; the answer is
    //   { rows, total (under the filters), counts (every request in reach by status), facets (what the dropdowns offer) }.
    const course = "COALESCE(NULLIF(c.title_ar, ''), c.title, b.title)";
    const branchKey = "REGEXP_REPLACE(COALESCE(s.branch, ''), '[-[:space:]]', '_')";
    const owner = "COALESCE(NULLIF(st.name, ''), NULLIF(s.assigned_cs_name, ''))";
    const baseFrom = `FROM refund_requests rr
      LEFT JOIN subscribers s ON s.id = rr.subscriber_id AND s.tenant_id=rr.tenant_id
      LEFT JOIN staff st ON st.id = rr.resolved_by AND st.tenant_id=rr.tenant_id
      LEFT JOIN payments p ON p.id = rr.payment_id AND p.tenant_id=rr.tenant_id
      LEFT JOIN courses c ON c.id = COALESCE(p.course_id, rr.course_item) AND c.tenant_id=rr.tenant_id
      LEFT JOIN bundles b ON b.id = COALESCE(p.bundle_id, IF(rr.course_item LIKE 'bundle:%', SUBSTRING(rr.course_item, 8), NULL)) AND b.tenant_id=rr.tenant_id
      WHERE rr.tenant_id=? AND rr.deleted_at IS NULL${scopeSql}`;
    const baseParams = [req.tenantId, ...scopeParams];
    const filters = []; const filterParams = [];
    const status = String(req.query.status || '').toUpperCase();
    if (status === 'ESCALATED') filters.push('rr.escalated_at IS NOT NULL');
    else if (status && status !== 'ALL') { filters.push('rr.status = ?'); filterParams.push(status); }
    if (req.query.course) { filters.push(`${course} = ?`); filterParams.push(String(req.query.course)); }
    if (req.query.branch_key) { filters.push(`${branchKey} = ?`); filterParams.push(String(req.query.branch_key).toUpperCase()); }
    if (req.query.owner) { filters.push(`${owner} = ?`); filterParams.push(String(req.query.owner)); }
    if (req.query.sales) { filters.push('s.assigned_sales_name = ?'); filterParams.push(String(req.query.sales)); }
    const term = String(req.query.q || '').trim().slice(0, 80).toLowerCase();
    if (term) {
      filters.push(`(s.name LIKE ? OR s.email LIKE ? OR s.phone LIKE ? OR s.client_code LIKE ? OR ${course} LIKE ?)`);
      const escaped = term.replace(/[\\%_]/g, match => `\\${match}`);
      filterParams.push(...Array(5).fill(`%${escaped}%`));
    }
    const where = filters.length ? ` AND ${filters.join(' AND ')}` : '';
    const limit = parseLimit(req.query.limit, 50, 200);
    const offset = parseOffset(req.query.offset);
    const [[[counted]], [pageIds], [byStatus], [courses], [branches], [owners], [salesNames]] = await Promise.all([
      pool.query(`SELECT COUNT(*) AS n ${baseFrom}${where}`, [...baseParams, ...filterParams]),
      pool.query(`SELECT rr.id ${baseFrom}${where} ORDER BY rr.created_at DESC, rr.id DESC LIMIT ? OFFSET ?`, [...baseParams, ...filterParams, limit, offset]),
      pool.query(`SELECT rr.status AS status, COUNT(*) AS n, COALESCE(SUM(rr.escalated_at IS NOT NULL), 0) AS escalated ${baseFrom} GROUP BY rr.status`, baseParams),
      pool.query(`SELECT DISTINCT ${course} AS v ${baseFrom} HAVING v IS NOT NULL ORDER BY v LIMIT 300`, baseParams),
      pool.query(`SELECT DISTINCT ${branchKey} AS v ${baseFrom} HAVING v <> '' ORDER BY v`, baseParams),
      pool.query(`SELECT DISTINCT ${owner} AS v ${baseFrom} HAVING v IS NOT NULL ORDER BY v LIMIT 300`, baseParams),
      pool.query(`SELECT DISTINCT s.assigned_sales_name AS v ${baseFrom} AND s.assigned_sales_name IS NOT NULL AND s.assigned_sales_name <> '' ORDER BY v LIMIT 300`, baseParams),
    ]);
    const counts = { ALL: 0, ESCALATED: 0 };
    for (const row of byStatus) { const key = String(row.status || '').toUpperCase(); counts[key] = (counts[key] || 0) + (Number(row.n) || 0); counts.ALL += Number(row.n) || 0; counts.ESCALATED += Number(row.escalated) || 0; }
    const facets = { course: courses.map(r => r.v), branch: [...new Set(branches.map(r => String(r.v).toUpperCase()))], owner: owners.map(r => r.v), sales: salesNames.map(r => r.v) };
    const ids = pageIds.map(row => row.id);
    // Everything the refunds screen shows, resolved here rather than by the
    // browser making a request per row: which course the refund is against and
    // what it cost, how much of it the customer has actually paid across all
    // their payments, who owns them in sales and in customer service, and how
    // much of the course they attended — a refund request from someone who
    // never attended is a different conversation from one at the halfway mark.
    const [rows] = !ids.length ? [[]] : await pool.query(`
      SELECT rr.*, rr.admin_note AS admin_notes, rr.resolved_by AS handled_by,
             rr.resolved_at AS handled_at,
             s.name AS subscriber_name, s.email AS subscriber_email, s.phone AS subscriber_phone,
             s.client_code, s.branch AS subscriber_branch,
             s.assigned_sales_name, s.assigned_cs_name,
             st.name AS handler_name,
             esc.name AS escalated_by_name,
             blame.name AS blamed_staff_name,
             p.course_id, p.created_at AS booking_date,
             -- «ليه اسم الكورس مش بيظهر»: a refund for a track named no course,
             -- and one with no payment named nothing. The course or the track,
             -- from the payment, else from what the request was opened for.
             COALESCE(NULLIF(c.title_ar, ''), c.title, b.title) AS course_title,
             s.assigned_cs_id,
             -- A refund that began as a customer-service problem carries that
             -- problem's history; the list only says it exists, the history
             -- itself is fetched when someone opens it.
             (rr.ticket_history IS NOT NULL AND rr.ticket_history <> '') AS has_ticket_history,
             -- The last contact about it, since it was asked for (the client's
             -- contact log — «ويتسجل في سجل التواصل … النتيجه والحاله»).
             (SELECT JSON_OBJECT('outcome', cm.outcome, 'notes', LEFT(cm.notes, 300), 'at', cm.date, 'by', cst.name, 'type', cm.type)
                FROM communications cm
                LEFT JOIN staff cst ON cst.id = cm.staff_id AND cst.tenant_id = cm.tenant_id
               WHERE cm.tenant_id = rr.tenant_id AND cm.subscriber_id = rr.subscriber_id AND cm.date >= rr.created_at
               ORDER BY cm.date DESC LIMIT 1) AS last_contact,
             (SELECT COUNT(*) FROM communications cm
               WHERE cm.tenant_id = rr.tenant_id AND cm.subscriber_id = rr.subscriber_id AND cm.date >= rr.created_at) AS contacts_count,
             -- Both figures are shown side by side to whoever approves the
             -- refund, so both have to mean the same thing.
             --
             -- course_total mixed units: course_expected is in the payment's
             -- own currency while price_egp is EGP, so a SAR payment printed
             -- its riyal figure next to Egyptian pounds. It is converted with
             -- the rate stored on the payment itself.
             COALESCE(p.course_expected * COALESCE(p.fx_rate_to_egp, 1), c.price_egp) AS course_total,
             -- paid_total counted every row in the table: pending payments
             -- awaiting review, failed ones, and the soft-deleted duplicates
             -- from the de-dupe cleanup — all in their raw currency. A
             -- customer who had paid 3,400 once could show 8,800 "paid"
             -- against a 3,400 course, and the refund was judged on that.
             (SELECT COALESCE(SUM(${paymentEgpSql('px')}),0) FROM payments px
               WHERE px.subscriber_id = rr.subscriber_id AND px.tenant_id = rr.tenant_id
                 AND px.status = 'paid' AND px.deleted_at IS NULL
                 AND (p.course_id IS NULL OR px.course_id = p.course_id)) AS paid_total,
             -- Online course progress. Daqqi attendance is a different thing
             -- entirely (daqqi_attendees.attended_lectures, per round) and is
             -- not merged in here: adding the two together would produce a
             -- number that means neither.
             --
             -- lecture_completions, not lecture_progress. The second table has
             -- the more obvious name, is empty, and nothing has ever written to
             -- it — api/lib/autoCertificate.js:26 says so in as many words, and
             -- this query read it anyway. So attended_count, the number a
             -- manager uses to judge «how much did they watch before asking for
             -- their money back», was always 0 and every refund looked fully
             -- justified.
             --
             -- Counted the same way the certificate rule counts it: a published
             -- lecture at 90% or marked complete. A player that stops two
             -- seconds short of the credits should not read as unwatched.
             (SELECT COUNT(*) FROM lecture_completions lp
                JOIN course_lectures cl ON cl.id = lp.lecture_id AND cl.is_published = 1
               WHERE lp.subscriber_id = rr.subscriber_id
                 AND (lp.progress_pct >= 90 OR lp.completed_at IS NOT NULL)
                 AND (p.course_id IS NULL OR lp.course_id = p.course_id)) AS attended_count
      FROM refund_requests rr
      LEFT JOIN subscribers s ON s.id = rr.subscriber_id AND s.tenant_id=rr.tenant_id
      LEFT JOIN staff st ON st.id = rr.resolved_by AND st.tenant_id=rr.tenant_id
      LEFT JOIN staff esc ON esc.id = rr.escalated_by AND esc.tenant_id=rr.tenant_id
      LEFT JOIN staff blame ON blame.id = rr.blamed_staff_id AND blame.tenant_id=rr.tenant_id
      LEFT JOIN payments p ON p.id = rr.payment_id AND p.tenant_id=rr.tenant_id
      LEFT JOIN courses c ON c.id = COALESCE(p.course_id, rr.course_item) AND c.tenant_id=rr.tenant_id
      LEFT JOIN bundles b ON b.id = COALESCE(p.bundle_id, IF(rr.course_item LIKE 'bundle:%', SUBSTRING(rr.course_item, 8), NULL))
                         AND b.tenant_id=rr.tenant_id
      WHERE rr.tenant_id=? AND rr.deleted_at IS NULL${scopeSql} AND rr.id IN (?)
      ORDER BY rr.created_at DESC, rr.id DESC
    `, [req.tenantId, ...scopeParams, ids]);
    // The registered boxes a refund may be paid out of (the approval asks which one: lib/boxCatalog.js).
    const catalog = await loadBoxCatalog(pool, req.tenantId);
    const boxes = catalog.entries.filter(entry => !entry.builtin).map(entry => ({ name: entry.name, currency: entry.currency }));
    res.json({
      total: Number(counted?.n) || 0, counts, facets, boxes,
      rows: rows.map(row => {
        // JSON_OBJECT comes back already parsed from MariaDB, as text elsewhere.
        const lastContact = tryJson(row.last_contact, null);
        const { ticket_history: _history, ...rest } = row;
        return { ...rest, last_contact: lastContact, contacts_count: Number(row.contacts_count) || 0, has_ticket_history: Boolean(Number(row.has_ticket_history)) };
      }),
    });
  } catch (e) {
    logger.error('[finance/refunds]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});

// The administration decides by who it is, not by a key (3 Dec 2026 live: Hazem's manager grid holds no approve_refunds, so the one account the owner named
// was refused). A key alone never decides (api/lib/administration.js).
router.put('/api/admin/finance/refunds/:id', requireAuth, requireAdminOrStaff, requireAdministration, async (req, res) => {
  const conn = await pool.getConnection();
  let boxLock = null;
  try {
    const scope = resolveFinancialScope(req, {
      requestedBranch: req.body?.branch || null,
      allowAssigned: true,
    });
    const { status, notes } = req.body;
    const normalizedStatus = String(status || '').toUpperCase();
    // HANDLING is for a request that is neither granted nor refused — moved to
    // a different course, credited, settled some other way. Before, those were
    // forced into approve or reject and the truth lived in the note.
    if (!['APPROVED', 'REJECTED', 'HANDLING'].includes(normalizedStatus))
      return res.status(400).json({ error: 'invalid status' });
    let decisionNote = String(req.body?.decision_note || '').trim().slice(0, 5000);
    if (normalizedStatus === 'REJECTED' && !decisionNote)
      return res.status(400).json({ error: 'سبب الرفض مطلوب' });
    if (normalizedStatus === 'HANDLING' && !decisionNote)
      return res.status(400).json({ error: 'اكتب ما تم عمله في الطلب' });
    const actor = req.staffRecord?.name || req.user?.email || 'admin';
    const tenantId = req.tenantId;
    // Paying a refund out takes money from a box: under the tenant's box lock, like an expense (lib/boxLock.js), so two payouts never read the same balance.
    if (normalizedStatus === 'APPROVED') {
      boxLock = await acquireBoxLock(conn, tenantId);
      if (!boxLock) return res.status(409).json(BOXES_BUSY);
    }
    await conn.beginTransaction();

    const [[rr]] = await conn.query(
      `SELECT rr.*, s.name AS subscriber_name, s.email AS subscriber_email,
              s.assigned_cs_id, s.assigned_sales_id
       FROM refund_requests rr
       LEFT JOIN subscribers s ON s.id = rr.subscriber_id AND s.tenant_id=rr.tenant_id
       WHERE rr.id = ? AND rr.tenant_id=? FOR UPDATE`,
      [req.params.id, tenantId]
    );
    if (!rr) {
      await conn.rollback();
      return res.status(404).json({ error: 'Refund request not found' });
    }
    if (!financialRecordMatches(scope, rr)) {
      await conn.rollback();
      return res.status(404).json({ error: 'Refund request not found' });
    }
    if (String(rr.status || '').toUpperCase() !== 'PENDING') {
      await conn.rollback();
      return res.status(409).json({ error: 'Refund request has already been resolved' });
    }
    // Four eyes, as on payments (PAYMENT_SELF_APPROVAL): whoever opened the request does not grant it — the owner's account and an administrator too.
    // 2 Dec 2026 live test: one person opened and approved. Refusing or handling it is not paying money out, and stays theirs.
    // 17 Dec 2026, the owner: «موضوع ان الادمن بيدخل حاجه وغيره لازم يقبلها دا سخيف افتح صلاحيات الادمن بالكامل»: the owner's powers grant what they opened.
    if (normalizedStatus === 'APPROVED' && !require('../../middleware/auth').holdsOwnerPowers(req) && rr.created_by && String(rr.created_by) === String(require('../../lib/hrLimits').actorIdOf(req))) {
      await conn.rollback();
      return res.status(403).json({ error: 'مينفعش تعتمد استرداد انت اللي فتحته — لازم حد تاني يعتمده', code: 'REFUND_SELF_APPROVAL' });
    }
    // A refund for a course with no payment behind it is approved against the
    // course (lib/refunds.js#applyUnlinkedRefund); one with neither is not.
    if (normalizedStatus === 'APPROVED' && !rr.payment_id && !rr.course_item) {
      await conn.rollback();
      return res.status(409).json({ error: 'A refund cannot be approved without a linked payment' });
    }

    // What is actually returned is a decision in its own right, and is often
    // less than the customer asked for. Defaults to the requested amount so an
    // approval with no figure behaves exactly as it always did, and cannot
    // exceed it — refunding more than was requested is not an approval.
    // 24 Nov 2026, the owner: every refund that pays money out names the box it leaves from — a registered one, in the refund's currency. The money comes out of
    // THAT box (a negative row in it, with its disbursement number: lib/refunds.js), never silently out of the box the payment came into.
    const box = String(req.body?.box || '').trim().slice(0, 100);
    if (normalizedStatus === 'APPROVED') {
      if (!box) {
        await conn.rollback();
        return res.status(400).json({ error: 'اختار الخزنة اللي فلوس الاسترداد هتطلع منها', code: 'REFUND_BOX_REQUIRED' });
      }
      await assertRegisteredBox(conn, tenantId, box, rr.currency || 'EGP', { requireList: true });
      // A refund Paymob made went back through Paymob: it leaves the Paymob box, never a cash box the card money never entered.
      if (String(rr.created_by || '') === PAYMOB_GATEWAY_ACTOR && !isPaymobMethod(box)) {
        await conn.rollback();
        return res.status(409).json({ error: `الاسترداد ده اتعمل من Paymob والفلوس رجعت من Paymob — بيتسجل على خزنة «${PAYMOB}» بس`, code: 'PAYMOB_REFUND_BOX' });
      }
    }
    let refundedAmount = null;
    if (normalizedStatus === 'APPROVED') {
      const requested = Number(rr.amount) || 0;
      refundedAmount = req.body?.refunded_amount === undefined || req.body.refunded_amount === null || req.body.refunded_amount === ''
        ? requested
        : Number(req.body.refunded_amount);
      if (!Number.isFinite(refundedAmount) || refundedAmount <= 0 || refundedAmount > requested) {
        await conn.rollback();
        return res.status(400).json({ error: `المبلغ المسترد يجب أن يكون بين 1 و ${requested}` });
      }
      // The box has to hold it (7 Dec 2026 review, B5: a refund of 5,000 from a box holding 2,000 left it at −3,000). Past the balance only on
      // purpose, with a reason — the expense's rule (lib/boxBalances.js assertBoxCovers).
      const overdrawReason = String(req.body?.forceReason || '').trim().slice(0, 300);
      const held = await assertBoxCovers(conn, {
        tenantId, method: box, currency: rr.currency || 'EGP', amount: refundedAmount, force: req.body?.force === true, reason: overdrawReason,
      });
      if (refundedAmount > held + 0.001) decisionNote = [decisionNote, `صُرف أكبر من رصيد الخزنة (${held}) — السبب: ${overdrawReason}`].filter(Boolean).join(' | ');
    }

    await conn.query(
      `UPDATE refund_requests
          SET status=?, admin_note=?, decision_note=?, refunded_amount=?,
              resolved_by=?, resolved_at=NOW()
        WHERE id=? AND tenant_id=?`,
      [normalizedStatus, notes || null, decisionNote || null, refundedAmount,
        req.staffRecord?.id || req.user?.email || null, req.params.id, tenantId]
    );
    if (normalizedStatus === 'APPROVED') await conn.query('UPDATE refund_requests SET refund_method=? WHERE id=? AND tenant_id=?', [box, req.params.id, tenantId]);
    // The rep who booked the money (the payment's own, else the client's sales owner) carries the refund: it comes off their sales in this month, and they are told.
    const [[booked]] = rr.payment_id ? await conn.query('SELECT staff_id FROM payments WHERE id=? AND tenant_id=? LIMIT 1', [rr.payment_id, tenantId]) : [[null]];
    const repId = booked?.staff_id || rr.assigned_sales_id || null;

    if (normalizedStatus === 'APPROVED' && rr.payment_id) {
      const [[refundedPayment]] = await conn.query('SELECT amount FROM payments WHERE id=? AND tenant_id=? LIMIT 1', [rr.payment_id, tenantId]);
      const reversed = await applyRefundReversal({
        paymentId: rr.payment_id,
        subscriberId: rr.subscriber_id,
        refundAmount: refundedAmount,
        refundCurrency: rr.currency,
        tenantId,
        actor,
        // A partial refund writes its own payment row, and the note on that row
        // is where anyone reading the ledger afterwards finds out what it was.
        // Without this it read «استرداد جزئي من دفعة <id>» and stopped there.
        reason: decisionNote || rr.reason || null,
        box,
        // Opened by Paymob's own callback: the money already went back to the card (lib/paymobReview.js).
        gatewayConfirmed: String(rr.created_by || '') === PAYMOB_GATEWAY_ACTOR,
      }, conn);
      // No payment to reverse (it was voided or deleted after the request was made): approving would mark the request granted with
      // nothing in the books, and the payout screen would then confirm cash that no entry accounts for.
      if (!reversed) throw Object.assign(new Error('الدفعة اللي الاسترداد عليها اتمسحت أو مش موجودة — اقفل الطلب بالرفض أو بالمعالجة'), { status: 409 });
      // The points the payment earned go back in the share refunded (QA 34).
      await takeBackPointsForRefund(conn, { tenantId, subscriberId: rr.subscriber_id, paymentId: rr.payment_id, refundId: req.params.id, paymentAmount: refundedPayment?.amount });
    } else if (normalizedStatus === 'APPROVED') {
      await applyUnlinkedRefund({
        subscriberId: rr.subscriber_id, item: rr.course_item, refundAmount: refundedAmount,
        refundCurrency: rr.currency, method: box, tenantId, actor, staffId: repId,
        reason: decisionNote || rr.reason || null,
      }, conn);
    }
    const refundTitle = rr.course_item ? await itemTitle(conn, tenantId, parseItem(rr.course_item)) : null;
    await logClientEvent(conn, {
      tenantId, subscriberId: rr.subscriber_id, actor,
      action: `refund_${normalizedStatus.toLowerCase()}`,
      label: normalizedStatus === 'APPROVED'
        ? `اتعمل استرداد ${refundedAmount} ${rr.currency || 'EGP'}${refundTitle ? ` لـ«${refundTitle}»` : ''} من خزنة «${box}»`
        : `طلب الاسترداد ${normalizedStatus === 'REJECTED' ? 'اترفض' : 'اتعالج'} — ${decisionNote}`,
    });

    await logFinancialAudit({
      entityType: 'refund_request',
      entityId: req.params.id,
      // HANDLING was written as 'rejected': the audit said a request was
      // refused when it had been settled another way.
      action: normalizedStatus.toLowerCase(),
      oldData: { status: rr.status, payment_id: rr.payment_id || null },
      newData: { status: normalizedStatus, notes: notes || null },
      amount: rr.amount,
      actor,
      tenantId,
      db: conn,
      strict: true,
    });
    await conn.commit();
    if (normalizedStatus === 'APPROVED' && repId) {
      createNotification('refund', 'اتعمل استرداد لعميل من عملائك',
        `${rr.subscriber_name || 'عميل'}: اترد ${refundedAmount} ${rr.currency || 'EGP'}${refundTitle ? ` من «${refundTitle}»` : ''} — اتخصم من مبيعاتك الشهر ده.`,
        { refundId: req.params.id, subscriberId: rr.subscriber_id }, tenantId, repId).catch(() => {});
    }
    res.json({ ok: true });
  } catch (e) {
    try { await conn.rollback(); } catch (_) {}
    logger.error('[finance/refunds PUT]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.status ? e.code : undefined });
  } finally {
    await releaseBoxLock(conn, boxLock);
    conn.release();
  }
});

// The rest of what a refund desk does, none of which fitted in a status field.
// Each is deliberately its own endpoint rather than more flags on the PUT: they
// are different authorities. Deciding a refund is one permission; raising it to
// management, attributing it to a colleague's mistake, confirming the money has
// left, and archiving the record are separate acts with separate consequences.

// Raise to senior management. Does not change the status: a request stays in
// whatever state it was in while somebody senior looks at it.
router.post('/api/admin/finance/refunds/:id/escalate', requireAuth, requireAdminOrStaff, requireAnyPermission('view_financial', 'manage_inbox'), async (req, res) => {
  try {
    const note = String(req.body?.note || '').trim().slice(0, 2000);
    const [result] = await pool.query(
      `UPDATE refund_requests
          SET escalated_at=NOW(), escalated_by=?,
              admin_note=CONCAT(COALESCE(admin_note,''), IF(admin_note IS NULL OR admin_note='','','\n'), ?)
        WHERE id=? AND tenant_id=? AND deleted_at IS NULL`,
      [req.staffRecord?.id || null, `رفع للإدارة العليا: ${note || 'بدون ملاحظة'}`, req.params.id, req.tenantId]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'الطلب غير موجود' });
    // Awaited, so management's bell holds it when the answer says it was raised (createNotification never throws).
    await createNotification('refund', '⚠️ طلب استرداد مرفوع للإدارة',
      note || 'طلب استرداد يحتاج قرار الإدارة العليا',
      { refundId: req.params.id }, req.tenantId, null);
    res.json({ ok: true, message: 'تم رفع الطلب للإدارة العليا' });
  } catch (e) { logger.error('[finance/refunds escalate]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Attribute the refund to a staff mistake. Admin only, and never inferred —
// this is a judgement about a colleague, so it is only ever set deliberately.
router.post('/api/admin/finance/refunds/:id/blame', requireAuth, requireAdmin, async (req, res) => {
  try {
    const staffId = String(req.body?.staff_id || '').trim();
    const note = String(req.body?.note || '').trim().slice(0, 2000);
    if (!staffId) {
      const [cleared] = await pool.query(
        'UPDATE refund_requests SET blamed_staff_id=NULL, blame_note=NULL WHERE id=? AND tenant_id=?',
        [req.params.id, req.tenantId]);
      if (!cleared.affectedRows) return res.status(404).json({ error: 'الطلب غير موجود' });
      return res.json({ ok: true, message: 'تم إلغاء تحديد المسؤول' });
    }
    const [[staff]] = await pool.query(
      'SELECT id, name FROM staff WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1',
      [staffId, req.tenantId]);
    if (!staff) return res.status(404).json({ error: 'الموظف غير موجود' });
    const [result] = await pool.query(
      'UPDATE refund_requests SET blamed_staff_id=?, blame_note=? WHERE id=? AND tenant_id=? AND deleted_at IS NULL',
      [staff.id, note || null, req.params.id, req.tenantId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'الطلب غير موجود' });
    res.json({ ok: true, message: `تم تسجيل المسؤولية على ${staff.name}` });
  } catch (e) { logger.error('[finance/refunds blame]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// The money has actually left the account. Separate from approval because the
// gap between the two is exactly what the refund desk is chasing.
// The money going back is confirmed by the administration (the screen shows it to them) or by whoever holds approve_refunds, the accountant.
router.post('/api/admin/finance/refunds/:id/mark-refunded', requireAuth, requireAdminOrStaff, administrationOr('approve_refunds'), async (req, res) => {
  try {
    // Not the collection desk, whatever its permissions say (6 Dec 2026, X3): an officer confirming their own client's money went back is no check at all.
    if (!req.isSuperAdmin && require('../../constants/permissions').isCollectionJob(req.staffRecord?.role)) {
      return res.status(403).json({ error: 'تأكيد إن الفلوس رجعت شغل الحسابات، مش التحصيل', code: 'COLLECTION_CANNOT_CONFIRM_REFUND' });
    }
    // The same row-level rule the decision itself (PUT above) applies: a branch
    // accountant confirmed another branch's refunds by id.
    const scope = resolveFinancialScope(req, { requestedBranch: null, allowAssigned: true });
    const [[rr]] = await pool.query(
      `SELECT rr.status, rr.branch_id, s.assigned_cs_id, s.assigned_sales_id
         FROM refund_requests rr
         LEFT JOIN subscribers s ON s.id = rr.subscriber_id AND s.tenant_id = rr.tenant_id
        WHERE rr.id=? AND rr.tenant_id=? AND rr.deleted_at IS NULL LIMIT 1`,
      [req.params.id, req.tenantId]);
    if (!rr || !financialRecordMatches(scope, rr)) return res.status(404).json({ error: 'الطلب غير موجود' });
    if (String(rr.status).toUpperCase() !== 'APPROVED') {
      return res.status(409).json({ error: 'لا يمكن تأكيد رد المبلغ قبل اعتماد الطلب' });
    }
    // Conditional, so two confirmations at once write one REFUNDED.
    const [done] = await pool.query(
      "UPDATE refund_requests SET status='REFUNDED', refunded_at=NOW() WHERE id=? AND tenant_id=? AND status='APPROVED'",
      [req.params.id, req.tenantId]);
    if (!done.affectedRows) return res.status(409).json({ error: 'الطلب اتأكد قبل كده' });
    res.json({ ok: true, message: 'تم تأكيد رد المبلغ للعميل' });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    logger.error('[finance/refunds mark-refunded]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Archive, not erase: a money decision keeps its trail.
router.delete('/api/admin/finance/refunds/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    // An approved refund is money that went back (2 Dec 2026 live test: one was deleted): it stays, and is undone by its own reversal, not by hiding the request.
    const [[request]] = await pool.query('SELECT status FROM refund_requests WHERE id=? AND tenant_id=? AND deleted_at IS NULL', [req.params.id, req.tenantId]);
    if (!request) return res.status(404).json({ error: 'الطلب غير موجود' });
    if (['APPROVED', 'REFUNDED'].includes(String(request.status).toUpperCase())) {
      return res.status(409).json({ error: 'طلب الاسترداد ده اتعتمد والفلوس رجعت — مينفعش يتمسح.', code: 'REFUND_APPROVED_KEPT' });
    }
    const [result] = await pool.query(
      "UPDATE refund_requests SET deleted_at=NOW() WHERE id=? AND tenant_id=? AND deleted_at IS NULL AND status NOT IN ('APPROVED','REFUNDED')",
      [req.params.id, req.tenantId]);
    if (!result.affectedRows) return res.status(409).json({ error: 'طلب الاسترداد ده اتعتمد والفلوس رجعت — مينفعش يتمسح.', code: 'REFUND_APPROVED_KEPT' });
    res.json({ ok: true, message: 'تم حذف طلب الاسترداد' });
  } catch (e) { logger.error('[finance/refunds delete]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

module.exports = router;
