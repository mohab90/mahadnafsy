'use strict';
/**
 * 9 Dec 2026 report, items 46 and 47: the lead from /enroll carried no amount. Real MariaDB, over HTTP. Only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp } = require('./support/http');
const T = 'tenant-default';
let pool; let app;
const send = (phone, quotedTotal, quotedCurrency) => app.call('POST', '/api/registrations', { body: { name: 'زائر', phone, source: 'صفحة التسجيل في البرامج', quotedTotal, quotedCurrency } });
const value = async phone => (await pool.query('SELECT deal_value AS v FROM leads WHERE tenant_id=? AND phone=?', [T, phone]))[0][0]?.v;

before(async () => { if (!ENABLED) return; ({ pool } = require('../../lib/db')); app = await startApp(pool); });
after(async () => { if (!ENABLED) return; if (app) await app.close(); await pool.end().catch(() => {}); });

test('pounds are kept on a new lead; another currency is not; a second send changes nothing', { skip }, async () => {
  assert.equal((await send('01066612001', 3400, 'EGP')).status, 200);
  assert.equal(Number(await value('1066612001')), 3400);
  assert.equal((await send('01066612001', 10, 'EGP')).status, 200);
  assert.equal(Number(await value('1066612001')), 3400);
  assert.equal((await send('01066612002', 220, 'USD')).status, 200);
  assert.equal(await value('1066612002'), null);
});
