'use strict';
/**
 * The client's one file (9 Dec 2026): what was shipped to them, and when it arrived, is on «رحلة العميل» with the batch's company — and only on the staff's view,
 * not the client's own timeline. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-shiptimeline-it';
let pool;

async function clean() {
  for (const table of ['shipment_batch_items', 'shipment_batches', 'imported_shipments', 'subscribers']) await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query("INSERT IGNORE INTO tenants (id, slug, name, status) VALUES (?, ?, 'IT', 'active')", [T, T]);
  await pool.query("INSERT INTO subscribers (id, tenant_id, name, phone) VALUES ('st-1', ?, 'عميلة الشحن', '01022220001')", [T]);
  await pool.query(`INSERT INTO imported_shipments (id, tenant_id, source, source_row, subscriber_id, item, status, shipped_at, delivered_at)
                    VALUES ('ship-1', ?, 'cs', 1, 'st-1', 'كارنيه', 'DELIVERED', '2026-12-01', '2026-12-03 12:00:00')`, [T]);
  await pool.query("INSERT INTO shipment_batches (id, tenant_id, shipped_on, company) VALUES ('b-1', ?, '2026-12-01', 'بوسطة')", [T]);
  await pool.query("INSERT INTO shipment_batch_items (tenant_id, kind, item_id, batch_id) VALUES (?, 'imported', 'ship-1', 'b-1')", [T]);
});
after(async () => { if (ENABLED) { await clean(); await pool.end?.().catch(() => {}); } });

test('the staff see the parcel go out with its company and arrive; the client does not see it on their own timeline', { skip }, async () => {
  const { listCustomerTimeline } = require('../../lib/customerTimeline');
  const staff = (await listCustomerTimeline(T, 'st-1', pool, { staff: true })).filter(e => e.category === 'shipping');
  assert.deepEqual(staff.map(e => e.event_type), ['shipping_delivered', 'shipping_shipped']);
  assert.equal(staff[1].title, 'كارنيه');
  assert.equal(staff[1].detail.company, 'بوسطة');
  const own = await listCustomerTimeline(T, 'st-1', pool);
  assert.equal(own.filter(e => e.category === 'shipping').length, 0);
});
