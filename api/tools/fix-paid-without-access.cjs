#!/usr/bin/env node
'use strict';
/**
 * Clients who paid for a course or a track and can open nothing (the reconcile check paid_course_no_access_at_all, and the tracks it does not count).
 *
 *   node tools/fix-paid-without-access.cjs                         report: every payment, its state and what would be done
 *   node tools/fix-paid-without-access.cjs --apply --id=pay-1,pay-2 open exactly these, after a backup file
 *
 * It opens only what nobody decided about. A payment whose money went back, whose client was deleted, or whose client has any course taken off or closed (a refund,
 * a transfer, a lock, the distribution of 21 Oct) is listed with the reason and never touched. The access is the one every payment gives: whole when the price is
 * covered, its share when it is not (lib/paymentEntitlementAccess.js), through lib/entitlements.js. Run twice, it changes nothing the second time.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('../lib/db');
const { ITEM_PAYMENT_SQL, agreedPrice } = require('../lib/agreedPrice');
const { grantCourseSelections } = require('../lib/entitlements');
const { resolvePaymentAccess, accessModeOf, paidRatioOf } = require('../lib/paymentEntitlementAccess');

const PAID = `p.deleted_at IS NULL AND p.status='paid' AND p.amount > 0 AND COALESCE(p.source,'') <> 'refund' AND ${ITEM_PAYMENT_SQL}
  AND (p.course_id IS NOT NULL OR p.bundle_id IS NOT NULL)`;
const COLUMNS = 'p.id, p.subscriber_id, p.course_id, p.bundle_id, p.amount, p.currency, p.course_expected, p.is_installment, p.payment_type, p.note, p.branch_id, p.date';

/** What one payment calls for: { action: 'grant', access, paidRatio } or { action: 'skip', reason }. */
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

async function plan(db, tenantId, ids = null) {
  const [rows] = await db.query(
    `SELECT ${COLUMNS} FROM payments p WHERE p.tenant_id=? AND ${PAID}
      AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.tenant_id=p.tenant_id AND e.subscriber_id=p.subscriber_id AND e.status='active')
      ${ids ? `AND p.id IN (${ids.map(() => '?').join(',')})` : ''} ORDER BY p.date`, [tenantId, ...(ids || [])]);
  const out = [];
  for (const pay of rows) out.push({ pay, ...await decide(db, tenantId, pay) });
  return out;
}

/** Each payment in a transaction of its own, decided again with its client locked: a run beside the desk's own work, or a second run, opens nothing twice. */
async function apply(tenantId, ids, { backupDir = process.cwd(), log = console.log } = {}) {
  const planned = (await plan(pool, tenantId, ids)).filter(row => row.action === 'grant');
  if (!planned.length) return [];
  const file = path.join(backupDir, `paid-without-access-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const [enrolments] = await pool.query(`SELECT * FROM enrollments WHERE tenant_id=? AND subscriber_id IN (${planned.map(() => '?').join(',')})`, [tenantId, ...planned.map(row => row.pay.subscriber_id)]);
  fs.writeFileSync(file, JSON.stringify({ planned, enrolments }, null, 2));
  log(`backup: ${file}`);
  const done = [];
  for (const { pay } of planned) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('SELECT id FROM subscribers WHERE id=? AND tenant_id=? FOR UPDATE', [pay.subscriber_id, tenantId]);
      const now = await decide(conn, tenantId, pay);
      if (now.action !== 'grant') { await conn.rollback(); log(`${pay.id}: ${now.reason}`); continue; }
      await grantCourseSelections({
        tenantId, subscriberId: pay.subscriber_id, branchId: now.branchId || 'branch-other', source: 'paid_without_access', actor: 'fix-paid-without-access',
        selections: [{ courseId: pay.bundle_id ? `bundle:${pay.bundle_id}` : pay.course_id, accessType: now.access, lectureLimit: null, paidRatio: now.paidRatio }],
      }, conn);
      await conn.commit();
      done.push(pay.id);
      log(`${pay.id}: opened (${now.access})`);
    } catch (error) { await conn.rollback().catch(() => {}); log(`${pay.id}: FAILED ${error.message}`); } finally { conn.release(); }
  }
  return done;
}

module.exports = { plan, apply };

if (require.main === module) {
  const arg = name => (process.argv.find(value => value.startsWith(`--${name}=`)) || '').slice(name.length + 3);
  const tenantId = arg('tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const ids = arg('id').split(',').map(value => value.trim()).filter(Boolean);
  const writing = process.argv.includes('--apply');
  (async () => {
    if (writing && !ids.length) throw new Error('--apply needs --id=...');
    if (writing) { console.log(`opened ${(await apply(tenantId, ids)).length} of ${ids.length}`); return; }
    const rows = await plan(pool, tenantId, ids.length ? ids : null);
    for (const row of rows) {
      console.log(`${row.pay.id}\t${row.pay.bundle_id ? `bundle:${row.pay.bundle_id}` : row.pay.course_id}\t${row.pay.amount} ${row.pay.currency}\t`
        + (row.action === 'grant' ? `GRANT ${row.access}${row.paidRatio ? ` ${Math.round(row.paidRatio * 100)}%` : ''} (${row.courses.length})` : `SKIP ${row.reason}`));
    }
    console.log(`${rows.length} payment(s), ${rows.filter(row => row.action === 'grant').length} to open. Dry run: --apply --id=... writes.`);
  })().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end().catch(() => {}));
}
