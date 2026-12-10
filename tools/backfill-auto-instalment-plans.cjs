// «عمود الاقساط مش مفعل لكل العملاء» (10 Dec 2026, the owner). The system sets a client's instalment plan at the booking (lib/installmentAuto.js, since 9 Dec), so every
// client booked before that had none: live held one plan for 14,000 clients and the instalments column read «—» everywhere. This gives every live client the plan each of
// their owing items would have had at the booking — the same rule, the same amounts (1,000 a month, 1,300 above 8,000, 300 SAR, 90 USD), the first instalment a month from
// today. An item that has or ever had a plan, a course inside a track, an item nothing was paid for, an archived or refunded client: left alone.
//
//   node tools/backfill-auto-instalment-plans.cjs            # dry run: counts and a sample, nothing written
//   node tools/backfill-auto-instalment-plans.cjs --apply    # writes; the list it is about to write goes to /var/backups/mahad-tools first
//
// Undo: the backup's result file lists every plan id made; `DELETE FROM installment_entries WHERE plan_id IN (...)` then the same on installment_plans.
require('dotenv').config({ path: '/var/www/mahad-api/.env' });
const fs = require('fs');
const path = require('path');

const apiDir = fs.existsSync('/var/www/mahad-api/lib') ? '/var/www/mahad-api' : path.join(__dirname, '..', 'api');
const { pool } = require(path.join(apiDir, 'lib', 'db.js'));
const { planOwingItems } = require(path.join(apiDir, 'lib', 'installmentAuto.js'));
const { cairoToday } = require(path.join(apiDir, 'lib', 'dates.js'));
const APPLY = process.argv.includes('--apply');

(async () => {
  const today = cairoToday();
  const [clients] = await pool.query(
    `SELECT s.id, s.tenant_id, s.name FROM subscribers s
      WHERE s.deleted_at IS NULL AND COALESCE(s.client_status_shown, '') NOT IN ('refunded', 'refund_pending')
        AND EXISTS (SELECT 1 FROM payments p WHERE p.tenant_id=s.tenant_id AND p.subscriber_id=s.id AND p.deleted_at IS NULL AND p.status='paid'
                    UNION ALL SELECT 1 FROM client_item_money m WHERE m.tenant_id=s.tenant_id AND m.subscriber_id=s.id AND m.prior_paid > 0)
      ORDER BY s.created_at`);
  console.log(`clients with money taken: ${clients.length} (today ${today})`);

  const planned = [];
  const db = await pool.getConnection();
  try {
    for (const client of clients) {
      const items = await planOwingItems(db, { tenantId: client.tenant_id, subscriberId: client.id, today, dryRun: true });
      for (const item of items) planned.push({ tenantId: client.tenant_id, subscriberId: client.id, name: String(client.name || '').slice(0, 30), ...item });
    }
  } finally { db.release(); }

  const byCurrency = {};
  for (const plan of planned) {
    byCurrency[plan.currency] = byCurrency[plan.currency] || { plans: 0, total: 0 };
    byCurrency[plan.currency].plans += 1;
    byCurrency[plan.currency].total += plan.total;
  }
  console.log(`plans to make: ${planned.length} for ${new Set(planned.map(plan => plan.subscriberId)).size} clients`);
  console.table(byCurrency);
  console.table(planned.slice(0, 15).map(plan => ({ client: plan.name, item: plan.item, total: plan.total, currency: plan.currency, monthly: plan.monthly })));
  if (!planned.length || !APPLY) {
    if (planned.length) console.log('\ndry run -- nothing written. re-run with --apply');
    await pool.end();
    return;
  }

  const dir = '/var/backups/mahad-tools'; // outside the release folder: a deploy wipes /var/www/mahad-api
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = `${dir}/auto-instalment-plans-${stamp}.json`;
  fs.writeFileSync(backup, JSON.stringify({ today, planned }, null, 2));
  console.log('\nbackup (the list about to be written):', backup);

  const made = [];
  const clientsToPlan = [...new Map(planned.map(plan => [plan.subscriberId, plan.tenantId])).entries()];
  for (const [subscriberId, tenantId] of clientsToPlan) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const plans = await planOwingItems(conn, { tenantId, subscriberId, today });
      await conn.commit();
      for (const plan of plans) made.push({ tenantId, subscriberId, ...plan });
    } catch (error) {
      await conn.rollback().catch(() => {});
      console.error(`client ${subscriberId}: ${error.message}`);
    } finally { conn.release(); }
  }
  const result = `${dir}/auto-instalment-plans-${stamp}.made.json`;
  fs.writeFileSync(result, JSON.stringify(made, null, 2));
  console.log(`plans made: ${made.length} — ids in ${result}`);
  await pool.end();
})().catch(error => { console.error('ERR', error.message); process.exit(1); });
