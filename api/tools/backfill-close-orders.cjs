#!/usr/bin/env node
'use strict';

// One-off (17 Dec 2026): what still hangs on orders that were deleted or refused before lib/orderClosure.js closed it with them — receipts and
// payment intents «تحت المراجعة», consultations waiting, certificate requests «PRICED» nothing was paid for (a test client's three certificates,
// each with its own English name and national ID). Idempotent: once closed, an order lists nothing, so a second run writes nothing.
//
//   node tools/backfill-close-orders.cjs            # lists what it would close, writes nothing
//   node tools/backfill-close-orders.cjs --apply    # closes it, one transaction per order

require('dotenv').config();
const { pool } = require('../lib/db');
const { closeWhatHangsOnOrders } = require('../lib/orderClosure');

const APPLY = process.argv.includes('--apply');

async function main() {
  const [orders] = await pool.query(
    `SELECT o.id, o.tenant_id, o.type, o.status, o.deleted_at, o.customer_name,
            (SELECT COUNT(*) FROM payment_proofs pp WHERE pp.tenant_id=o.tenant_id AND pp.order_id=o.id AND pp.status='PENDING') AS proofs,
            (SELECT COUNT(*) FROM payment_intents pi WHERE pi.tenant_id=o.tenant_id AND pi.order_id=o.id AND pi.status IN ('created','under_review')) AS intents,
            (SELECT COUNT(*) FROM consultations c WHERE c.tenant_id=o.tenant_id AND c.order_id=o.id AND c.deleted_at IS NULL AND c.status='PENDING') AS consultations,
            (SELECT COUNT(*) FROM certificate_requests cr WHERE cr.tenant_id=o.tenant_id AND o.type='certificate' AND cr.id=o.item_id AND cr.status IN ('PENDING','PRICED')) AS certificates
       FROM orders o
      WHERE o.deleted_at IS NOT NULL OR o.status IN ('failed', 'cancelled')
     HAVING proofs + intents + consultations + certificates > 0
      ORDER BY o.created_at`);
  console.log(`${orders.length} closed order(s) with something still hanging on them${APPLY ? '' : ' (dry run: nothing is written; --apply closes it)'}`);
  for (const order of orders) {
    const line = `${order.deleted_at ? 'deleted' : order.status}  ${order.type}  ${order.id}  ${order.customer_name || ''} — receipts ${order.proofs}, intents ${order.intents}, consultations ${order.consultations}, certificates ${order.certificates}`;
    if (!APPLY) { console.log(`  would close  ${line}`); continue; }
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const closed = await closeWhatHangsOnOrders(conn, { tenantId: order.tenant_id, orderIds: [order.id], reason: order.deleted_at ? 'الطلب اتمسح' : 'الطلب اترفض' });
      await conn.commit();
      console.log(`  closed  ${line}  → certificates removed: ${closed.certificates.length}`);
    } catch (error) {
      await conn.rollback().catch(() => {});
      console.error(`  FAILED  ${line}: ${error.message}`);
    } finally { conn.release(); }
  }
  await pool.end();
}

main().catch(error => { console.error(error); process.exit(1); });
