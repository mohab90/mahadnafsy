'use strict';
/** The rules of «العملاء الأونلاين» / «عملاء الدقي» that are not drawing: the open view, the page size, the housing map, the distribution plan, the convert answers. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const rules = t => { const r = renderAdmin('admin/pages/dashboard/tabs/online-clients-sections/clientsScreenRules.ts'); if (!r) t.skip('admin dependencies are not installed here'); return r && r.module; };

test('an unknown view in the address is the active clients; a known one is kept', t => {
  const m = rules(t); if (!m) return;
  assert.equal(m.viewTabFromUrl(null), 'active');
  assert.equal(m.viewTabFromUrl('nope'), 'active');
  for (const tab of ['real-saudi', 'old_local', 'booked2025']) assert.equal(m.viewTabFromUrl(tab), tab);
  assert.equal(m.pageSizeFor('cards'), 24);
  assert.equal(m.pageSizeFor('table'), 50);
});

test('a client in several rounds follows the latest booking, a running round over a finished one', t => {
  const m = rules(t); if (!m) return;
  const rounds = [
    { id: 'r1', code: 'A', status: 'finished', receptionId: 'x', receptionName: 'X', attendees: [{ subscriberId: 's1', bookedAt: '2026-11-01' }] },
    { id: 'r2-long-id', code: '', status: 'running', receptionId: 'y', receptionName: 'Y', attendees: [{ subscriberId: 's1', bookedAt: '2026-10-01' }, { subscriberId: 's2', bookedAt: '2026-10-02' }] },
    { id: 'r3', code: 'C', status: 'running', receptionId: 'z', receptionName: 'Z', attendees: [{ subscriberId: 's1', bookedAt: '2026-09-01' }] },
  ];
  const map = m.buildHousingMap(rounds);
  assert.equal(map.get('s1').roundId, 'r2-long-id', 'running beats finished, then the later booking');
  assert.equal(map.get('s2').roundCode, 'r2-lon', 'no code: the first six letters of the id');
  assert.equal(m.buildHousingMap(null).size, 0);
});

test('the distribution takes the next clients in order, never more than are left, skipping empty entries', t => {
  const m = rules(t); if (!m) return;
  const people = ['a', 'b', 'c', 'd', 'e'];
  const plan = [{ staffId: 's1', count: '2' }, { staffId: '', count: '9' }, { staffId: 's2', count: '' }, { staffId: 's3', count: '9' }, { staffId: 's4', count: '1' }];
  assert.deepEqual(m.planDistribution(plan, people), [{ staffId: 's1', clients: ['a', 'b'] }, { staffId: 's3', clients: ['c', 'd', 'e'] }]);
  assert.deepEqual(m.planDistribution([{ staffId: 's1', count: 'x' }], people), []);
});

test('the convert answers: only the type\'s own questions are saved', t => {
  const r = renderAdmin('admin/pages/dashboard/tabs/online-clients-sections/convertClient.ts');
  if (!r) return t.skip('admin dependencies are not installed here');
  const { convertAnswers, convertStatusLabel, BLANK_CONVERT_FORM } = r.module;
  const form = { ...BLANK_CONVERT_FORM, attendedLive: true, gotCert: true, pauseReason: 'سفر', refundReason: 'ظروف', refundAmount: '100', refundMethod: 'CASH' };
  assert.deepEqual(convertAnswers({ ...form, type: 'finished' }), { attendedLive: true, gotCert: true });
  assert.deepEqual(convertAnswers({ ...form, type: 'paused' }), { pauseReason: 'سفر' });
  assert.deepEqual(convertAnswers({ ...form, type: 'refunded' }), { refundReason: 'ظروف', refundAmount: '100', refundMethod: 'CASH' });
  assert.deepEqual(convertAnswers({ ...form, type: 'daqqi' }), { transferToDaqqi: true });
  assert.deepEqual(convertAnswers({ ...form, type: 'active' }), {});
  assert.equal(convertStatusLabel('finished', 'الدقي'), 'منتهي');
  assert.equal(convertStatusLabel('daqqi', 'التجمع'), 'فرع التجمع');
});
