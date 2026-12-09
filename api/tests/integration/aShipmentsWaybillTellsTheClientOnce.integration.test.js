'use strict';
/**
 * «رقم البوليصة على كل شحنة، ورسالة للعميل لما شحنته تخرج (بعدد قليل)» (9 Dec 2026): the waybill is kept on the parcel's things in its run, and the client is
 * queued one «الشحن» message per run — saving it again, or for another thing of theirs in the same run, queues nothing more. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-waybill-it';
let pool;

async function clean() {
  for (const table of ['message_outbox', 'shipment_batch_items', 'shipment_batches', 'imported_shipments', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone) VALUES ('wb-1', ?, 'سارة أحمد', '01033330001')", [T]);
  for (const [id, row] of [['wb-s1', 1], ['wb-s2', 2]]) {
    await pool.query(`INSERT INTO imported_shipments (id, tenant_id, source, source_row, subscriber_id, item, status, shipped_at) VALUES (?, ?, 'cs', ?, 'wb-1', 'كارنيه', 'SHIPPED', '2026-12-08')`, [id, T, row]);
  }
  await pool.query("INSERT INTO shipment_batches (id, tenant_id, shipped_on, company) VALUES ('wb-b', ?, '2026-12-08', 'بوسطة')", [T]);
  await pool.query("INSERT INTO shipment_batch_items (tenant_id, kind, item_id, batch_id) VALUES (?, 'imported', 'wb-s1', 'wb-b'), (?, 'imported', 'wb-s2', 'wb-b')", [T, T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end?.().catch(() => {}); } });

test('the waybill is kept on the parcel and the client gets one message for the run', { skip }, async () => {
  const { setWaybill } = require('../../lib/shipmentWaybill');
  const items = [{ kind: 'imported', id: 'wb-s1' }, { kind: 'imported', id: 'wb-s2' }];
  const done = await setWaybill(pool, { tenantId: T, batchId: 'wb-b', items, waybill: ' BS-777 ' });
  assert.equal(done.updated, 2);
  const [kept] = await pool.query("SELECT DISTINCT waybill FROM shipment_batch_items WHERE tenant_id=? AND batch_id='wb-b'", [T]);
  assert.deepEqual(kept.map(row => row.waybill), ['BS-777']);
  await setWaybill(pool, { tenantId: T, batchId: 'wb-b', items: items.slice(1), waybill: 'BS-778' });
  const [sent] = await pool.query("SELECT payload_json AS payload FROM message_outbox WHERE tenant_id=? AND ref_id='wb-1'", [T]);
  assert.equal(sent.length, 1);
  const text = typeof sent[0].payload === 'string' ? sent[0].payload : JSON.stringify(sent[0].payload);
  assert.match(text, /BS-777/);
  assert.match(text, /بوسطة/);
  assert.match(text, /"category":"shipping"/);
});

test('an empty number clears it and sends nothing; an unknown run is refused', { skip }, async () => {
  const { setWaybill } = require('../../lib/shipmentWaybill');
  const done = await setWaybill(pool, { tenantId: T, batchId: 'wb-b', items: [{ kind: 'imported', id: 'wb-s1' }], waybill: '' });
  assert.deepEqual(done, { updated: 1, messaged: 0 });
  await assert.rejects(setWaybill(pool, { tenantId: T, batchId: 'nope', items: [{ kind: 'imported', id: 'wb-s1' }], waybill: 'X' }), { status: 404 });
});
