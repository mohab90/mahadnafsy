'use strict';
/**
 * Scheduled jobs against a real MariaDB: one process runs a job at a time, for the one institute, and a failing job is logged, not thrown.
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { runScheduled } = require('../../lib/scheduledJob');
const { DEFAULT_TENANT } = require('../../middleware/tenantContext');
const { pool } = require('../../lib/db');
after(() => pool.end().catch(() => {}));

test('two processes firing the same job at the same minute run it once, for the institute', { skip }, async () => {
  const seen = [];
  async function reminderJob(tenantId) { seen.push(tenantId); await new Promise(resolve => setTimeout(resolve, 300)); }
  // A second pool stands in for the second process: GET_LOCK is per connection.
  const mysql = require('mysql2/promise');
  const other = mysql.createPool({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  try {
    await Promise.all([runScheduled(reminderJob), runScheduled(reminderJob, other)]);
  } finally { await other.end(); }
  assert.deepEqual(seen, [DEFAULT_TENANT], 'the second process skipped the run');
  await runScheduled(reminderJob);
  assert.equal(seen.length, 2, 'the lock is released once the run ends');
});

test('a failing job is logged and does not throw', { skip }, async () => {
  async function dailyReport() { throw new Error('boom'); }
  await runScheduled(dailyReport);
});

test('a timer job runs once when two processes fire it together, and again after', { skip }, async () => {
  const { withJobLock } = require('../../lib/jobLock');
  let runs = 0;
  const reminders = async () => { runs++; await new Promise(resolve => setTimeout(resolve, 300)); return 'sent'; };
  const mysql = require('mysql2/promise');
  const other = mysql.createPool({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
  let results;
  try {
    results = await Promise.all([withJobLock('it-reminders', reminders), withJobLock('it-reminders', reminders, other)]);
  } finally { await other.end(); }
  assert.equal(runs, 1, 'the second process skipped the overlapping run');
  assert.deepEqual(results.map(r => (r === 'sent' ? 'ran' : r?.skipped ? 'skipped' : r)).sort(), ['ran', 'skipped']);
  await withJobLock('it-reminders', reminders);
  assert.equal(runs, 2, 'the lock is released once the run ends');
  await assert.rejects(withJobLock('it-reminders', async () => { throw new Error('boom'); }), /boom/);
  await withJobLock('it-reminders', reminders);
  assert.equal(runs, 3, 'a failed run releases the lock too');
});
