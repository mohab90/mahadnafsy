#!/usr/bin/env node
'use strict';
/**
 * Instalment plans still asking for money the client no longer owes (18 Dec 2026 live test): a plan of a client deleted for good (purge), or of a course or
 * track the client no longer holds (its payments deleted, or taken off at the desk before lib/itemOffClient.js closed plans with it). Either kind read as late
 * debt on the late lists and the collections targets.
 *
 *   node tools/close-orphan-instalment-plans.cjs                          report: every open plan of that kind, and why (changes nothing)
 *   node tools/close-orphan-instalment-plans.cjs --apply --id=plan-1,...   close exactly these, after a backup file
 *
 * A plan closes the way lib/planFollowsMoney.js closeItemPlans closes one: what was paid stays as history, the open instalments go, the plan is 'cancelled'.
 * Only a purged client's plan, or a plan whose item the client holds by no enrolment (any but 'removed') and no live payment, is a candidate. A client in the
 * archive (not purged) can come back, so their plans are listed as SKIP and never touched. Run twice, it changes nothing the second time.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { pool } = require('../lib/db');
const { ITEM_PAYMENT_SQL } = require('../lib/agreedPrice');
const { closePlansById } = require('../lib/planFollowsMoney');

const OPEN = "ip.status IN ('active','overdue')";

/** What one open plan calls for: { action: 'close', reason } or { action: 'skip', reason }. */
async function decide(db, tenantId, plan) {
  const [[client]] = await db.query('SELECT id, deleted_at, purged_at FROM subscribers WHERE id=? AND tenant_id=?', [plan.subscriber_id, tenantId]);
  if (!client) return { action: 'close', reason: 'مفيش ملف عميل للخطة' };
  if (client.purged_at) return { action: 'close', reason: 'العميل اتمسح نهائي' };
  if (client.deleted_at) return { action: 'skip', reason: 'العميل في الأرشيف (ممكن يرجع) — مش بنقفل خطته' };
  if (!plan.course_id && !plan.bundle_id) return { action: 'skip', reason: 'الخطة مش مربوطة بكورس أو مسار' };
  const [[held]] = await db.query(
    `SELECT COUNT(*) AS n FROM enrollments WHERE tenant_id=? AND subscriber_id=? AND status<>'removed' AND ${plan.bundle_id ? 'bundle_id=?' : 'course_id=?'}`,
    [tenantId, plan.subscriber_id, plan.bundle_id || plan.course_id]);
  if (Number(held.n) > 0) return { action: 'skip', reason: 'العميل لسه عنده الكورس' };
  const [[paid]] = await db.query(
    `SELECT COUNT(*) AS n FROM payments p WHERE p.tenant_id=? AND p.subscriber_id=? AND p.deleted_at IS NULL AND p.status IN ('paid','confirmed') AND ${ITEM_PAYMENT_SQL}
        AND p.course_id <=> ? AND p.bundle_id <=> ?`,
    [tenantId, plan.subscriber_id, plan.bundle_id ? null : plan.course_id, plan.bundle_id || null]);
  if (Number(paid.n) > 0) return { action: 'skip', reason: 'عليه دفعة شغالة للكورس — محتاج قرار' };
  return { action: 'close', reason: 'العميل مبقاش عنده الكورس ولا عليه دفعة له' };
}

async function plan(db, tenantId, ids = null) {
  const [rows] = await db.query(
    `SELECT ip.id, ip.subscriber_id, ip.course_id, ip.bundle_id, ip.title, ip.currency, ip.total_amount, ip.status FROM installment_plans ip
      WHERE ip.tenant_id=? AND ${OPEN}
        AND (EXISTS (SELECT 1 FROM subscribers s WHERE s.id=ip.subscriber_id AND s.tenant_id=ip.tenant_id AND (s.purged_at IS NOT NULL OR s.deleted_at IS NOT NULL))
          OR NOT EXISTS (SELECT 1 FROM subscribers s WHERE s.id=ip.subscriber_id AND s.tenant_id=ip.tenant_id)
          OR NOT EXISTS (SELECT 1 FROM enrollments en WHERE en.tenant_id=ip.tenant_id AND en.subscriber_id=ip.subscriber_id AND en.status<>'removed'
                           AND (en.course_id=ip.course_id OR en.bundle_id=ip.bundle_id)))
        ${ids ? `AND ip.id IN (${ids.map(() => '?').join(',')})` : ''} ORDER BY ip.created_at`, [tenantId, ...(ids || [])]);
  const out = [];
  for (const row of rows) out.push({ plan: row, ...await decide(db, tenantId, row) });
  return out;
}

/** Each plan in a transaction of its own, decided again with it locked. */
async function apply(tenantId, ids, { backupDir = process.cwd(), log = console.log } = {}) {
  const planned = (await plan(pool, tenantId, ids)).filter(row => row.action === 'close');
  if (!planned.length) return [];
  const file = path.join(backupDir, `orphan-instalment-plans-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const marks = planned.map(() => '?').join(',');
  const [plans] = await pool.query(`SELECT * FROM installment_plans WHERE tenant_id=? AND id IN (${marks})`, [tenantId, ...planned.map(row => row.plan.id)]);
  const [entries] = await pool.query(`SELECT * FROM installment_entries WHERE tenant_id=? AND plan_id IN (${marks})`, [tenantId, ...planned.map(row => row.plan.id)]);
  fs.writeFileSync(file, JSON.stringify({ planned, plans, entries }, null, 2));
  log(`backup: ${file}`);
  const done = [];
  for (const { plan: row } of planned) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[locked]] = await conn.query(`SELECT ip.id, ip.subscriber_id, ip.course_id, ip.bundle_id FROM installment_plans ip WHERE ip.id=? AND ip.tenant_id=? AND ${OPEN} FOR UPDATE`, [row.id, tenantId]);
      const now = locked ? await decide(conn, tenantId, locked) : { action: 'skip', reason: 'الخطة اتقفلت خلاص' };
      if (now.action !== 'close') { await conn.rollback(); log(`${row.id}: ${now.reason}`); continue; }
      const closed = await closePlansById(conn, { tenantId, planIds: [row.id] });
      await conn.commit();
      done.push(row.id);
      log(`${row.id}: closed (${closed.length} open instalment(s) removed)`);
    } catch (error) { await conn.rollback().catch(() => {}); log(`${row.id}: FAILED ${error.message}`); } finally { conn.release(); }
  }
  return done;
}

module.exports = { plan, apply, decide };

if (require.main === module) {
  const arg = name => (process.argv.find(value => value.startsWith(`--${name}=`)) || '').slice(name.length + 3);
  const tenantId = arg('tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const ids = arg('id').split(',').map(value => value.trim()).filter(Boolean);
  const writing = process.argv.includes('--apply');
  (async () => {
    if (writing && !ids.length) throw new Error('--apply needs --id=...');
    if (writing) { console.log(`closed ${(await apply(tenantId, ids)).length} of ${ids.length}`); return; }
    const rows = await plan(pool, tenantId, ids.length ? ids : null);
    for (const row of rows) {
      console.log(`${row.plan.id}\t${row.plan.subscriber_id}\t${row.plan.bundle_id ? `bundle:${row.plan.bundle_id}` : row.plan.course_id || '—'}\t${row.plan.total_amount} ${row.plan.currency}\t`
        + `${row.action === 'close' ? 'CLOSE' : 'SKIP'} ${row.reason}`);
    }
    console.log(`${rows.length} plan(s), ${rows.filter(row => row.action === 'close').length} to close. Dry run: --apply --id=... writes.`);
  })().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end().catch(() => {}));
}
