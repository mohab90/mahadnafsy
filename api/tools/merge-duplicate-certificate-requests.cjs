#!/usr/bin/env node
'use strict';

// One certificate per client, type and course (or track): the instalments of one certificate recorded before 29 Nov 2026 each opened a request of its own, so a client
// who paid 1,500 and then 500 of a 2,900 certificate shows two certificates owing 1,400 and 2,400 (10 Dec 2026, the owner: «فلوس الشهاده ... اتسجل كل قسط لوحدة بدل ما
// يتجمعو مع بعض»). Each such group becomes the one request furthest along (the earliest among equals): the others' payments, their online orders and their agreed price
// move onto it, its paid figure is what was paid on all of them, and the others are deleted. A group whose payments together pass the certificate's price is left as it
// is and listed: two certificates may really have been bought, the owner decides.
//
//   node tools/merge-duplicate-certificate-requests.cjs [--tenant=tenant-default]            dry run: what would be joined, what is left for the owner
//   node tools/merge-duplicate-certificate-requests.cjs --apply --backup-dir=/var/backups/mahad-tools

const fs = require('fs');
const path = require('path');

const STAGE = { PENDING: 0, PRICED: 1, PAID: 2, IN_PROGRESS: 3, NOT_SENT: 3, ISSUED: 4, SHIPPED: 5, AT_BRANCH: 5, DELIVERED: 6, RETURNED: 6 };
const money = value => Math.round((Number(value) || 0) * 100) / 100;

/** The groups of one client's requests for one certificate (type and course or track), and what joining each would do. */
async function planCertificateJoins(db, { tenantId }) {
  const [rows] = await db.query(
    `SELECT cr.id, cr.subscriber_id, cr.type, cr.course_id, cr.bundle_id, cr.status, cr.price, cr.paid_amount, cr.prior_paid, cr.currency, cr.requested_at,
            (SELECT COALESCE(SUM(p.amount), 0) FROM payments p WHERE p.tenant_id=cr.tenant_id AND p.certificate_request_id=cr.id AND p.status='paid' AND p.deleted_at IS NULL) AS paid_rows
       FROM certificate_requests cr
      WHERE cr.tenant_id=? AND COALESCE(cr.bundle_id, cr.course_id) IS NOT NULL
      ORDER BY cr.requested_at, cr.id`, [tenantId]);
  const groups = new Map();
  for (const row of rows) {
    const key = [row.subscriber_id, String(row.type).toUpperCase(), row.bundle_id || row.course_id, String(row.currency || 'EGP').toUpperCase()].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const plans = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const keep = [...list].sort((a, b) => (STAGE[b.status] ?? 0) - (STAGE[a.status] ?? 0) || new Date(a.requested_at) - new Date(b.requested_at))[0];
    const gone = list.filter(row => row.id !== keep.id);
    // The kept request's own price: requests of one certificate at two prices whose money passes the kept one's are left for the owner.
    const price = Number(keep.price) || Math.max(...list.map(row => Number(row.price) || 0));
    const paid = money(list.reduce((sum, row) => sum + (Number(row.paid_amount) || 0), 0));
    const prior = money(list.reduce((sum, row) => sum + (Number(row.prior_paid) || 0), 0));
    const plan = { subscriberId: keep.subscriber_id, type: keep.type, item: keep.bundle_id || keep.course_id, keep: keep.id, gone: gone.map(row => row.id), price, paid, prior,
      requests: list.map(row => ({ id: row.id, status: row.status, price: money(row.price), paid: money(row.paid_amount), at: row.requested_at })) };
    // Shipped or issued twice, or paid past one certificate's price: perhaps two certificates. Not joined.
    if (gone.some(row => (STAGE[row.status] ?? 0) >= STAGE.IN_PROGRESS)) plan.skipped = 'أكتر من شهادة اتعملت فعلا';
    else if (price > 0 && paid + prior > price + 0.5) plan.skipped = `المدفوع ${paid + prior} أكتر من سعر شهادة واحدة ${price}`;
    plans.push(plan);
  }
  return plans;
}

/** Joins one group, inside the caller's transaction. */
async function joinCertificateGroup(db, { tenantId, plan }) {
  const { keep, gone, price, paid } = plan;
  await db.query('UPDATE payments SET certificate_request_id=? WHERE tenant_id=? AND certificate_request_id IN (?)', [keep, tenantId, gone]);
  await db.query("UPDATE orders SET item_id=? WHERE tenant_id=? AND type='CERTIFICATE' AND item_id IN (?)", [keep, tenantId, gone]).catch(error => { if (error.code !== 'ER_BAD_FIELD_ERROR') throw error; });
  const [[kept]] = await db.query("SELECT item_key FROM client_item_money WHERE tenant_id=? AND item_key=? LIMIT 1", [tenantId, `cert:${keep}`]);
  for (const id of gone) {
    if (kept) await db.query('DELETE FROM client_item_money WHERE tenant_id=? AND item_key=?', [tenantId, `cert:${id}`]);
    else await db.query('UPDATE IGNORE client_item_money SET item_key=? WHERE tenant_id=? AND item_key=?', [`cert:${keep}`, tenantId, `cert:${id}`]);
  }
  await db.query('DELETE FROM certificate_requests WHERE tenant_id=? AND id IN (?)', [tenantId, gone]);
  await db.query(
    `UPDATE certificate_requests SET paid_amount=?, prior_paid=?, price=COALESCE(NULLIF(?, 0), price),
            status=CASE WHEN status NOT IN ('PENDING','PRICED','PAID') THEN status WHEN COALESCE(NULLIF(?, 0), price) IS NOT NULL AND ? >= COALESCE(NULLIF(?, 0), price) - 0.5 THEN 'PAID' ELSE 'PRICED' END
      WHERE tenant_id=? AND id=?`,
    [paid, plan.prior, price, price, paid + plan.prior, price, tenantId, keep]);
}

async function main() {
  const API = path.join(__dirname, '..');
  require(path.join(API, 'node_modules', 'dotenv')).config({ path: path.join(API, '.env') });
  const { pool } = require(path.join(API, 'lib', 'db.js'));
  const arg = name => (process.argv.find(item => item.startsWith(`--${name}=`)) || '').split('=').slice(1).join('=');
  const tenantId = arg('tenant') || 'tenant-default';
  const apply = process.argv.includes('--apply');
  const plans = await planCertificateJoins(pool, { tenantId });
  // --also=<client id>,... : the owner looked at a group paid past one certificate's price and said it is one certificate (10 Dec 2026, «ادمجهم»); the surplus stays paid on it.
  const also = arg('also').split(',').map(id => id.trim()).filter(Boolean);
  for (const plan of plans) if (/^المدفوع/.test(plan.skipped || '') && also.some(id => String(plan.subscriberId).startsWith(id))) delete plan.skipped;
  const toJoin = plans.filter(plan => !plan.skipped);
  for (const plan of plans) console.log(JSON.stringify({ subscriber: plan.subscriberId, type: plan.type, item: plan.item, keep: plan.keep, gone: plan.gone, price: plan.price, paid: plan.paid, skipped: plan.skipped || undefined }));
  console.log(`groups ${plans.length} · to join ${toJoin.length} · left for the owner ${plans.length - toJoin.length}`);
  if (apply && toJoin.length) {
    const ids = toJoin.flatMap(plan => [plan.keep, ...plan.gone]);
    const [requests] = await pool.query('SELECT * FROM certificate_requests WHERE tenant_id=? AND id IN (?)', [tenantId, ids]);
    const [payments] = await pool.query('SELECT id, certificate_request_id FROM payments WHERE tenant_id=? AND certificate_request_id IN (?)', [tenantId, ids]);
    const [money] = await pool.query('SELECT * FROM client_item_money WHERE tenant_id=? AND item_key IN (?)', [tenantId, ids.map(id => `cert:${id}`)]);
    const dir = arg('backup-dir') || '.';
    const file = path.join(dir, `merge-certificate-requests-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify({ plans: toJoin, requests, payments, money }, null, 2));
    console.log('backup', file);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const plan of toJoin) await joinCertificateGroup(conn, { tenantId, plan });
      await conn.commit();
      console.log('joined', toJoin.length);
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  }
  await pool.end();
}

if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });

module.exports = { planCertificateJoins, joinCertificateGroup };
