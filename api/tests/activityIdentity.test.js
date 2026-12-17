'use strict';
// 17 Dec 2026: a line in «سجل النظام» is by the account being served — its email as the actor, the staff record's name and department — whatever
// name the caller passes; a job keeps the actor it names. Lines written in words stored the employee's name as the actor, and could not be matched
// to anyone (3,287 in thirty days), and the Dokki manager's lines answered none of the log's «who» filter.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runInRequest } = require('../lib/performanceMonitor');
const { activityIdentity, writeActivity } = require('../lib/activityIdentity');

const recorder = () => {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return [{}]; } };
};

test('inside a request: the account\'s email, the staff record\'s name and department — not the name the caller passed', async () => {
  const req = { user: { email: 'na076182@gmail.com' }, staffRecord: { name: 'Nashwa Ahmed', role: 'DAQQI_MANAGER' } };
  const db = recorder();
  await runInRequest(async store => {
    store.auditReq = req;
    assert.deepEqual(activityIdentity('nashwa'), { actor: 'na076182@gmail.com', actorName: 'Nashwa Ahmed', department: 'فرع الدقي' });
    await writeActivity(db, { tenantId: 't', action: 'certificate_data', entity: 'subscriber', entityId: 's-1', label: 'سجّلت بيانات الشهادة', actor: 'nashwa' });
  });
  const [{ sql, params }] = db.calls;
  assert.match(sql, /actor, actor_name, department/);
  assert.deepEqual(params.slice(1, 9), ['t', 'certificate_data', 'subscriber', 's-1', 'سجّلت بيانات الشهادة', 'na076182@gmail.com', 'Nashwa Ahmed', 'فرع الدقي']);
});

test('the owner with no staff record is «المالك» in «الإدارة»', async () => {
  await runInRequest(async store => {
    store.auditReq = { user: { email: 'owner@unit.test' }, isSuperAdmin: true };
    assert.deepEqual(activityIdentity(null), { actor: 'owner@unit.test', actorName: 'المالك', department: 'الإدارة' });
  });
});

test('outside a request (a job) the actor it names is kept, with no name or department', () => {
  assert.deepEqual(activityIdentity('النظام'), { actor: 'النظام', actorName: null, department: null });
  assert.deepEqual(activityIdentity(null), { actor: null, actorName: null, department: null });
});
