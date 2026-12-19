'use strict';
const { insertPayment } = require('../../../lib/paymentRows');
const { isSalesJob, isCollectionJob } = require('../../../constants/permissions');
// Importing «دقي» leads from a sheet.
// One part of routes/admin/leads.js, which puts the parts back together in order.
const { Router } = require('express');
const {
  uuidv4,
  pool,
  sanitize,
  sendRouteError,
  grantCourseEntitlement,
  requireAuth,
  requireAdminOrStaff,
  requirePermission,
  cairoToday,
  cairoDayOf,
  branchIdForBranch,
  postPaymentJournal,
  logPaymentAudit,
  assertWritable,
  logger,
} = require('./_shared');
const { toIdentity, cleanImportedPhone } = require('../../../lib/phoneNumber');
const { assertBranchCurrency } = require('../../../lib/branchCurrency');
const { spellingsOf } = require('../../../lib/phoneDuplicates');
const { entryStatus } = require('../../../lib/paymentApprovalPolicy');
const { assertReferenceFree } = require('../../../lib/transactionReference');

const router = Router();

router.post('/api/admin/import/daqqi', requireAuth, requireAdminOrStaff, requirePermission('import_leads'), requirePermission('manage_payments'), async (req, res) => {
  try {
    // Desk work: a rep or a collection officer edits their own leads, not the pool.
    if ((isSalesJob(req.staffRecord?.role) || isCollectionJob(req.staffRecord?.role))) return res.status(403).json({ error: 'غير مصرح' });
    const { rows, dryRun } = req.body || {};
    if (!Array.isArray(rows) || !rows.length) return res.status(400).json({ error: 'لا توجد بيانات للاستيراد' });
    // Every row costs ~5 queries and the whole import runs in ONE transaction, so an
    // uncapped array holds the connection and the subscriber row locks for as long as
    // it takes to chew through it. The 10mb body limit alone allows ~40k rows, which
    // is minutes of blocked writes for everyone else. Cap it and make the caller split.
    const IMPORT_MAX_ROWS = Number(process.env.IMPORT_MAX_ROWS || 2000);
    if (rows.length > IMPORT_MAX_ROWS) {
      return res.status(413).json({
        error: `الاستيراد محدود بـ ${IMPORT_MAX_ROWS} صف في المرة الواحدة (أرسلت ${rows.length}). قسّم الملف على دفعات.`,
        maxRows: IMPORT_MAX_ROWS,
        received: rows.length,
      });
    }

    const VALID_NATIONALITY = ['EGYPTIAN','NON_EGYPTIAN_EGYPT','SAUDI_RESIDENT','INTERNATIONAL'];
    const VALID_CURRENCY    = ['EGP','SAR','USD'];
    const VALID_METHOD      = ['CASH','VODAFONE_CASH','INSTAPAY','BANK_TRANSFER','ONLINE','PAYMOB','CHECK','OTHER'];

    // Helper: get next client code for DAQQI (DQ-XXXX)
    const getNextDaqqiCode = async (conn, tenantId) => {
      const [[row]] = await conn.query(
        `SELECT client_code FROM subscribers WHERE tenant_id=? AND client_code REGEXP '^DQ-[0-9]+$'
         ORDER BY CAST(SUBSTRING(client_code,4) AS UNSIGNED) DESC LIMIT 1`,
        [tenantId]
      );
      if (row?.client_code) {
        const num = parseInt(row.client_code.replace('DQ-',''), 10);
        return `DQ-${String(num+1).padStart(4,'0')}`;
      }
      return 'DQ-0001';
    };

    const stats    = { total: rows.length, newSubscribers: 0, existingSubscribers: 0, newEnrollments: 0, newPayments: 0, errors: [] };
    const results  = [];
    const conn     = await pool.getConnection();
    let transactionStarted = false;

    try {
      if (!dryRun) { await conn.beginTransaction(); transactionStarted = true; }
      for (const r of rows) {
        // Every row with anything in it comes in; what is wrong with it is written on the client's notes
        // («لازم ترفع كل العملاء ماعدا المكرر ولو في غلط اكتب»). Only an empty row is left out.
        const typedName = sanitize(String(r.name || '').trim(), 255);
        const typedEmail = String(r.email || '').toLowerCase().trim().substring(0,255);
        const cleanedPhone = cleanImportedPhone(String(r.phone || '').trim());
        if (!typedName && !typedEmail && !cleanedPhone.phone) {
          stats.errors.push('سطر فاضي');
          results.push({ ...r, _status: 'error', _msg: 'سطر فاضي' });
          continue;
        }
        const problems = [
          cleanedPhone.problem,
          !typedName ? 'الاسم ناقص' : '',
          !typedEmail ? 'مفيش إيميل' : (!typedEmail.includes('@') ? `الإيميل غلط: ${typedEmail}` : ''),
        ].filter(Boolean);
        const name = typedName || 'بدون اسم';
        const email = typedEmail.includes('@') ? typedEmail : '';
        const phone = cleanedPhone.phone.substring(0,30) || null;
        if (problems.length) stats.errors.push(`سطر "${name}": ${problems.join(' ، ')}`);

        const nationalId  = r.national_id ? String(r.national_id).substring(0,50) : null;
        const whatsapp    = r.whatsapp ? cleanImportedPhone(String(r.whatsapp)).phone.substring(0,30) || null : phone;
        const natRaw      = String(r.nationality || '').toUpperCase();
        const nationality = VALID_NATIONALITY.includes(natRaw) ? natRaw : 'EGYPTIAN';
        const notes       = [problems.length ? `⚠ مشاكل في الاستيراد: ${problems.join(' ، ')}` : '', r.notes ? sanitize(String(r.notes),1000) : '']
          .filter(Boolean).join(' | ').slice(0, 1000) || null;
        const discount    = r.discount ? parseFloat(r.discount) : null;
        const createdAt   = r.enrollment_date || r.created_at || cairoToday();

        const courseId      = r.course_id     ? String(r.course_id).trim()     : null;
        const payAmount     = r.payment_amount ? parseFloat(r.payment_amount) : 0;
        const payCurRaw     = String(r.payment_currency || 'EGP').toUpperCase();
        const payCurrency   = VALID_CURRENCY.includes(payCurRaw) ? payCurRaw : 'EGP';
        const payMethodRaw  = String(r.payment_method || 'CASH').toUpperCase();
        const payMethod     = VALID_METHOD.includes(payMethodRaw) ? payMethodRaw : 'CASH';
        const payDate       = cairoDayOf(r.payment_date || createdAt);
        const transactionId = r.transaction_id ? String(r.transaction_id).substring(0,255) : null;
        const isInstallment = r.is_installment === '1' || r.is_installment === 1 ? 1 : 0;
        const payNote       = r.payment_note ? sanitize(String(r.payment_note),500) : notes;
        const courseExpected= r.course_expected ? parseFloat(r.course_expected) : payAmount;

        // Find or create subscriber
        let subscriberId, clientCode, isNew = false;
        const [[existing]] = await conn.query(
          'SELECT id, client_code, tenant_id, branch, branch_id FROM subscribers WHERE tenant_id=? AND ((? <> \'\' AND email=?) OR phone IN (?) OR phone2 IN (?)) LIMIT 1',
          [req.tenantId, email, email, spellingsOf(phone).length ? spellingsOf(phone) : [''], spellingsOf(phone).length ? spellingsOf(phone) : ['']]
        );

        let subscriberTenantId = req.tenantId || 'tenant-default';
        let subscriberBranch = 'DAQQI';
        let subscriberBranchId = branchIdForBranch(subscriberBranch);
        if (existing) {
          subscriberId = existing.id;
          clientCode   = existing.client_code;
          subscriberTenantId = existing.tenant_id || subscriberTenantId;
          subscriberBranch = existing.branch || subscriberBranch;
          subscriberBranchId = existing.branch_id || branchIdForBranch(subscriberBranch);
          stats.existingSubscribers++;
        }
        if (payAmount > 0) assertBranchCurrency(subscriberBranch, payCurrency);
        if (!existing) {
          subscriberId = uuidv4();
          clientCode   = await getNextDaqqiCode(conn, subscriberTenantId);
          isNew        = true;
          if (!dryRun) {
            await conn.query(
              `INSERT INTO subscribers (id,client_code,name,email,phone,national_id,whatsapp,nationality,branch,branch_id,discount,is_active,notes,created_at,tenant_id)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
              [subscriberId,clientCode,name,email || null,toIdentity(phone) || null,nationalId,whatsapp,nationality,subscriberBranch,subscriberBranchId,discount,notes,createdAt,subscriberTenantId]
            );
          }
          stats.newSubscribers++;
        }

        // Enrollment
        let enrollStatus = 'skipped';
        let courseKnown = false;
        if (courseId) {
          const [[courseExists]] = await conn.query('SELECT id FROM courses WHERE id=? AND tenant_id=? AND deleted_at IS NULL LIMIT 1',[courseId, subscriberTenantId]);
          courseKnown = Boolean(courseExists);
          if (!courseExists) {
            stats.errors.push(`سطر "${name}": course_id="${courseId}" غير موجود`);
            // The client is in; the course that was asked for is written on them for someone to give.
            if (!dryRun) {
              await conn.query(
                "UPDATE subscribers SET notes=CONCAT(COALESCE(notes,''), IF(COALESCE(notes,'')='','',' | '), ?) WHERE id=? AND tenant_id=?",
                [`⚠ الكورس ${courseId} مش موجود في السيستم`, subscriberId, subscriberTenantId]);
            }
          } else {
            if (!dryRun) {
              await grantCourseEntitlement({
                tenantId: subscriberTenantId, subscriberId, courseId, accessType: 'full',
                branchId: subscriberBranchId, enrolledAt: createdAt,
                source: 'lead_import', actor: req.user?.email || 'admin',
              }, conn);
            }
            stats.newEnrollments++;
            enrollStatus = 'ok';
          }
        }

        // Payment
        let payStatus = 'skipped';
        // Money is of a course (1 Dec 2026): written with none, or on a course that does not exist, it was counted on no page of the client's.
        if (payAmount > 0 && !courseKnown) stats.errors.push(`سطر "${name}": الدفعة (${payAmount}) ما اتسجلتش — حدد كورس موجود في السيستم`);
        else if (payAmount > 0) {
          await assertReferenceFree(conn, { tenantId: subscriberTenantId, reference: transactionId });
          if (!dryRun) {
            await assertWritable(payDate, conn, subscriberTenantId);
            const paymentId = uuidv4();
            const importedStatus = entryStatus(req, payMethod, 'paid');
            await insertPayment(conn, {
              id: paymentId,
              subscriber_id: subscriberId,
              course_id: courseId||null,
              amount: payAmount,
              currency: payCurrency,
              payment_type: 'COURSE',
              payment_method: payMethod,
              transaction_id: transactionId,
              is_installment: isInstallment,
              course_expected: courseExpected,
              date: payDate,
              note: payNote,
              status: importedStatus,
              tenant_id: subscriberTenantId,
              branch: subscriberBranch,
              branch_id: subscriberBranchId,
            });
            // Only cash into the Dokki box is booked as it is imported; any other payment waits for the accounts, who confirm it and post it (lib/paymentApprovalPolicy.js).
            if (importedStatus === 'paid') {
              const journalId = await postPaymentJournal({
                paymentId, amount: payAmount, currency: payCurrency, payType: 'COURSE',
                date: payDate, actor: req.user?.email || 'daqqi-import', tenantId: subscriberTenantId,
              }, conn);
              if (!journalId) throw new Error(`Payment journal failed for imported subscriber ${subscriberId}`);
            }
            // Imported money gets a trail like any other. A CSV is the least traceable way a payment can enter the system, so it is the last place the audit row should be optional.
            await logPaymentAudit(paymentId, 'create', null, importedStatus, payAmount, subscriberId,
              req.user?.email || 'daqqi-import', subscriberTenantId, conn, true);
          }
          stats.newPayments++;
          payStatus = 'ok';
        }

        results.push({
          name, email, phone, clientCode,
          _status: 'ok',
          _isNew: isNew,
          _enrollStatus: enrollStatus,
          _payStatus: payStatus,
          _payAmount: payAmount,
          _payCurrency: payCurrency,
        });
      }
      if (transactionStarted) { await conn.commit(); transactionStarted = false; }
    } catch (error) {
      if (transactionStarted) await conn.rollback().catch(() => {});
      throw error;
    } finally {
      conn.release();
    }

    res.json({ ok: true, dryRun: !!dryRun, stats, results });
  } catch (e) { logger.error('[import/daqqi]', e.message); sendRouteError(res, e); }
});

module.exports = router;
