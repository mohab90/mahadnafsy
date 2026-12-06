'use strict';
/**
 * 6 Dec 2026 review (B5): a campaign brings five leads in one second; each is created in its own transaction and asks whose turn it is before any of the
 * others has committed. They all read the same order and all went to the same rep. Real MariaDB: three reps, three leads picked at once, each on its own
 * connection inside an open transaction — three different reps; and the turn goes on from there. Runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';

const T = 'tenant-leads-together-it';
let pool; let assignment;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  assignment = require('../../lib/leadAssignment');
  for (const [id, name] of [['st-lt-a', 'أمل'], ['st-lt-b', 'بسمة'], ['st-lt-c', 'تقى']]) {
    await pool.query("INSERT INTO staff (id, tenant_id, name, email, phone, role, is_active, joined_at) VALUES (?, ?, ?, ?, '', 'SALES', 1, NOW())", [id, T, name, `${id}@example.test`]);
  }
});
after(async () => {
  if (!ENABLED) return;
  await pool.query('DELETE FROM staff WHERE tenant_id=?', [T]).catch(() => {});
  await pool.end().catch(() => {});
});

async function pickInOpenTransaction() {
  const conn = await pool.getConnection();
  await conn.beginTransaction();
  // The caller has already read something, as a lead's own insert does: its snapshot is older than the others' turns.
  await conn.query('SELECT COUNT(*) FROM staff WHERE tenant_id=?', [T]);
  const rep = await assignment.getNextSalesRep(T, conn, {});
  return { conn, rep };
}

test('three leads at once go to three reps, and the next one starts the round again', { skip }, async () => {
  const picks = await Promise.all([pickInOpenTransaction(), pickInOpenTransaction(), pickInOpenTransaction()]);
  const ids = picks.map(pick => pick.rep?.id);
  for (const { conn } of picks) { await conn.rollback(); conn.release(); }
  assert.equal(new Set(ids).size, 3, `each lead its own rep: ${ids}`);
  const next = await pickInOpenTransaction();
  await next.conn.rollback(); next.conn.release();
  assert.equal(next.rep.id, ids[0], 'the fourth is the first one\'s turn again');
});
