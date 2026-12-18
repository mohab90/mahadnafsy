'use strict';
/**
 * Clients who paid for a course or a track and can open nothing (the reconcile check paid_course_no_access_at_all, and the tracks it does not count).
 *
 * One logic for the two doors that repair them: the admin screen («المالية ← المطابقة», routes/integrity-repair.js: a preview, then the cases the admin
 * ticks) and the command line (tools/fix-paid-without-access.cjs: a report, then --apply --id=...). It lived in the tool alone, so a repair needed the
 * server's shell, and the daily alert «10 دفعوا ومش قادرين يفتحوا حاجة» had nothing on the screen to act with (17 Dec 2026).
 *
 * It opens only what nobody decided about. A payment whose money went back, whose client was deleted, or whose client has any course taken off or closed
 * (a refund, a transfer, a lock, the distribution of 21 Oct) is listed with the reason and never touched. The access is the one every payment gives: whole
 * when the price is covered, its share when it is not (lib/paymentEntitlementAccess.js), through lib/entitlements.js. Run twice, it changes nothing the
 * second time: each case is decided again, its client locked, inside its own transaction.
 */
const fs = require('fs');
const path = require('path');
const { ITEM_PAYMENT_SQL, agreedPrice } = require('./agreedPrice');
const { grantCourseSelections } = require('./entitlements');
const { resolvePaymentAccess, accessModeOf, paidRatioOf } = require('./paymentEntitlementAccess');

const PAID = `p.deleted_at IS NULL AND p.status='paid' AND p.amount > 0 AND COALESCE(p.source,'') <> 'refund' AND ${ITEM_PAYMENT_SQL}
  AND (p.course_id IS NOT NULL OR p.bundle_id IS NOT NULL)`;
const COLUMNS = 'p.id, p.subscriber_id, p.course_id, p.bundle_id, p.amount, p.currency, p.course_expected, p.is_installment, p.payment_type, p.note, p.branch_id, p.date';

/** What one payment calls for: { action: 'grant', access, paidRatio, courses, branchId, client } or { action: 'skip', reason }. */
async function decide(db, tenantId, pay) {
  const skip = reason => ({ action: 'skip', reason });
  const [[client]] = await db.query('SELECT id, name, client_code, branch_id, deleted_at FROM subscribers WHERE id=? AND tenant_id=?', [pay.subscriber_id, tenantId]);
  if (!client) return skip('مفيش ملف عميل للدفعة');
  if (client.deleted_at) return skip('ملف العميل ممسوح');
  const [enrolments] = await db.query('SELECT course_id, status FROM enrollments WHERE tenant_id=? AND subscriber_id=?', [tenantId, pay.subscriber_id]);
  if (enrolments.some(row => row.status === 'active')) return skip('العميل عنده كورس مفتوح');
  const [[net]] = await db.query(
    `SELECT COALESCE(SUM(p.amount),0) AS n FROM payments p WHERE p.tenant_id=? AND p.subscriber_id=? AND p.deleted_at IS NULL AND p.status='paid' AND ${ITEM_PAYMENT_SQL}
      AND p.course_id <=> ? AND p.bundle_id <=> ? AND p.currency <=> ?`, [tenantId, pay.subscriber_id, pay.course_id, pay.bundle_id, pay.currency]);
  if (Number(net.n) <= 0.01) return skip('الفلوس اترجعت للعميل');
  const [[refund]] = await db.query(
    "SELECT status FROM refund_requests WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL AND status IN ('PENDING','APPROVED','HANDLING','REFUNDED') LIMIT 1", [tenantId, pay.subscriber_id]);
  if (refund) return skip(`عليه طلب استرداد (${refund.status})`);
  const [[closed]] = await db.query(
    "SELECT source, actor, created_at FROM entitlement_events WHERE tenant_id=? AND subscriber_id=? AND event_type='revoked' ORDER BY created_at DESC LIMIT 1", [tenantId, pay.subscriber_id]);
  if (closed) return skip(`اتقفل له كورس بقرار (${closed.source || '—'} / ${closed.actor || '—'} / ${new Date(closed.created_at).toISOString().slice(0, 10)})`);
  if (enrolments.length) return skip(`عنده كورسات مقفولة أو متشالة (${[...new Set(enrolments.map(row => row.status))].join('، ')}) — محتاج قرار`);
  if (/إعادة (مسار|كورس)/.test(String(pay.note || ''))) return skip('دفعة إعادة — مش بتفتح كورس لوحدها');
  const [courses] = pay.bundle_id
    ? await db.query('SELECT c.id FROM bundle_courses bc JOIN courses c ON c.id=bc.course_id AND c.tenant_id=bc.tenant_id AND c.deleted_at IS NULL WHERE bc.tenant_id=? AND bc.bundle_id=?', [tenantId, pay.bundle_id])
    : await db.query('SELECT id FROM courses WHERE tenant_id=? AND id=? AND deleted_at IS NULL', [tenantId, pay.course_id]);
  if (!courses.length) return skip('الكورس أو المسار مش موجود دلوقتي');
  const item = { tenantId, subscriberId: pay.subscriber_id, courseId: pay.course_id || null, bundleId: pay.bundle_id || null };
  const expected = Number(pay.course_expected) > 0 ? Number(pay.course_expected) : Number(await agreedPrice(db, { ...item, currency: pay.currency })) || 0;
  if (!(expected > 0)) return skip('مفيش سعر متفق عليه نقيس عليه');
  let resolved;
  try {
    resolved = await resolvePaymentAccess({ db, ...item, currentPaymentId: pay.id, currentAmount: pay.amount, currency: pay.currency, expectedAmount: expected, lenient: !pay.is_installment });
  } catch (error) { return skip(`السعر أو العملة مختلفين بين الدفعات (${error.code || error.message})`); }
  return { action: 'grant', access: accessModeOf(resolved), paidRatio: paidRatioOf(resolved), courses: courses.map(row => row.id), branchId: pay.branch_id || client.branch_id, client };
}

/** Every paid course/track payment whose client has no open course, each with what it calls for. `ids` narrows to those payments. */
async function plan(db, tenantId, ids = null) {
  const [rows] = await db.query(
    `SELECT ${COLUMNS}, (SELECT s.name FROM subscribers s WHERE s.id=p.subscriber_id AND s.tenant_id=p.tenant_id) AS client_name,
            (SELECT s.client_code FROM subscribers s WHERE s.id=p.subscriber_id AND s.tenant_id=p.tenant_id) AS client_code
       FROM payments p WHERE p.tenant_id=? AND ${PAID}
      AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.tenant_id=p.tenant_id AND e.subscriber_id=p.subscriber_id AND e.status='active')
      ${ids ? `AND p.id IN (${ids.map(() => '?').join(',')})` : ''} ORDER BY p.date`, [tenantId, ...(ids || [])]);
  const out = [];
  for (const pay of rows) out.push({ pay, ...await decide(db, tenantId, pay) });
  return out;
}

/** The plan as the screen shows it: one line per payment, in words, with no more of the client than the desk already sees. */
function describe(rows) {
  return rows.map(row => ({
    paymentId: row.pay.id,
    subscriberId: row.pay.subscriber_id,
    clientName: row.pay.client_name || null,
    clientCode: row.pay.client_code || null,
    item: row.pay.bundle_id ? `bundle:${row.pay.bundle_id}` : row.pay.course_id,
    amount: Number(row.pay.amount) || 0,
    currency: row.pay.currency || 'EGP',
    date: row.pay.date || null,
    action: row.action,
    access: row.action === 'grant' ? row.access : null,
    paidPercent: row.action === 'grant' && row.paidRatio ? Math.round(row.paidRatio * 100) : null,
    courses: row.action === 'grant' ? row.courses.length : 0,
    reason: row.action === 'skip' ? row.reason : null,
  }));
}

/**
 * Opens exactly the given payments' courses, after a backup file of the plan and of the clients' enrolments; each payment in a transaction of its own,
 * decided again with its client locked, so a run beside the desk's own work, or a second run, opens nothing twice. Refuses without `ids`, and without a
 * backup written. Returns { done: [paymentId], skipped: [{ paymentId, reason }], backup }.
 */
async function apply(pool, tenantId, ids, { backupDir = process.cwd(), log = () => {}, actor = 'fix-paid-without-access' } = {}) {
  if (!Array.isArray(ids) || !ids.length) throw Object.assign(new Error('حدد الدفعات اللي هتتفتح'), { statusCode: 400 });
  const planned = (await plan(pool, tenantId, ids)).filter(row => row.action === 'grant');
  if (!planned.length) return { done: [], skipped: [], backup: null };
  fs.mkdirSync(backupDir, { recursive: true });
  const file = path.join(backupDir, `paid-without-access-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const [enrolments] = await pool.query(`SELECT * FROM enrollments WHERE tenant_id=? AND subscriber_id IN (${planned.map(() => '?').join(',')})`, [tenantId, ...planned.map(row => row.pay.subscriber_id)]);
  fs.writeFileSync(file, JSON.stringify({ planned, enrolments }, null, 2));
  log(`backup: ${file}`);
  const done = [];
  const skipped = [];
  for (const { pay } of planned) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('SELECT id FROM subscribers WHERE id=? AND tenant_id=? FOR UPDATE', [pay.subscriber_id, tenantId]);
      const now = await decide(conn, tenantId, pay);
      if (now.action !== 'grant') { await conn.rollback(); skipped.push({ paymentId: pay.id, reason: now.reason }); log(`${pay.id}: ${now.reason}`); continue; }
      await grantCourseSelections({
        tenantId, subscriberId: pay.subscriber_id, branchId: now.branchId || 'branch-other', source: 'paid_without_access', actor,
        selections: [{ courseId: pay.bundle_id ? `bundle:${pay.bundle_id}` : pay.course_id, accessType: now.access, lectureLimit: null, paidRatio: now.paidRatio }],
      }, conn);
      await conn.commit();
      done.push(pay.id);
      log(`${pay.id}: opened (${now.access})`);
    } catch (error) {
      await conn.rollback().catch(() => {});
      skipped.push({ paymentId: pay.id, reason: `فشل: ${error.message}` });
      log(`${pay.id}: FAILED ${error.message}`);
    } finally { conn.release(); }
  }
  return { done, skipped, backup: file };
}

module.exports = { decide, plan, describe, apply };
