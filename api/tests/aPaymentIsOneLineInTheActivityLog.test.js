'use strict';
// Live test, 7 Dec 2026: «كل دفعة بتتسجل سطرين في سجل النشاط». A payment's approval wrote its line in words under the client
// (lib/clientHistory.js) and the audit middleware wrote a second one shaped by the path («تعديل — payments/…/status») under the email.
// A request that wrote its line in words is one line now; a request that wrote none still gets the audit's.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { runInRequest } = require('../lib/performanceMonitor');
const { logClientEvent } = require('../lib/clientHistory');
const { createAdminAuditMiddleware } = require('../middleware/adminAudit');

function fakePool() {
  const inserts = [];
  return { inserts, query: async (sql, params) => { inserts.push({ sql, params }); return [{ affectedRows: 1 }]; } };
}

async function request(pool, handler) {
  const audit = createAdminAuditMiddleware({ pool, uuidv4: () => 'id', publishRealtimeEvent: null });
  const req = { method: 'PUT', originalUrl: '/api/admin/payments/p1/status', params: { id: 'p1' }, body: {}, tenantId: 't', user: { email: 'rep@example.test' } };
  const res = new EventEmitter();
  res.statusCode = 200;
  await runInRequest(async () => {
    await new Promise(resolve => audit(req, res, resolve));
    await handler();
    res.emit('finish');
  });
  await new Promise(resolve => setImmediate(resolve));
  return pool.inserts.filter(entry => /INSERT INTO activity_logs/.test(entry.sql));
}

test('a request that wrote its line in words leaves one line', async () => {
  const pool = fakePool();
  const rows = await request(pool, () => logClientEvent(pool, { tenantId: 't', subscriberId: 's1', action: 'payment_status', label: 'دفعة 435 EGP اتعتمدت', actor: 'فاطمة' }));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].params[2], 'payment_status');
});

test('a request that wrote nothing in words still gets the audit line', async () => {
  const pool = fakePool();
  const rows = await request(pool, async () => {});
  assert.equal(rows.length, 1);
  assert.equal(rows[0].params[2], 'update');
});
