'use strict';
// 16 Dec 2026, the owner on the review list of client groups: «ادمجه» for some groups, «سيبه» for others.
// --owner-groups merges exactly the groups he named, by client code, and nothing else.
const test = require('node:test');
const assert = require('node:assert');
const { ownerPlans, parseOwnerGroups } = require('../tools/merge-duplicate-clients.cjs');

const file = (id, code, extra = {}) => ({ id, code, name: `n ${id}`, branch: 'ONLINE_EGYPT', paid: 0, pays: 0, courses: 0, login: false, phone: '', created_at: new Date('2026-01-01'), ...extra });

test('the codes he named become groups, in order', () => {
  assert.deepStrictEqual(parseOwnerGroups('C1+C2, C3+C4+C5'), [['C1', 'C2'], ['C3', 'C4', 'C5']]);
  assert.deepStrictEqual(parseOwnerGroups(''), []);
});

test('every file of a named group goes into the one with the most money', () => {
  const clients = [file('a', 'C1', { paid: 100 }), file('b', 'C2', { paid: 900, branch: 'ONLINE_SAUDI' }), file('c', 'C3'), file('d', 'C4')];
  const [plan] = ownerPlans(clients, [['C1', 'C2']]);
  assert.strictEqual(plan.skipped, undefined);
  assert.strictEqual(plan.keep, 'b');
  assert.deepStrictEqual(plan.merge.map(item => item.id), ['a']);
  assert.ok(plan.notes.some(note => note.includes('فروع مختلفة')));
});

test('a code that is not a live file, a code named twice, or two site logins stop that group only', () => {
  const clients = [file('a', 'C1'), file('b', 'C2', { login: true }), file('c', 'C3', { login: true }), file('d', 'C4'), file('e', 'C5')];
  const plans = ownerPlans(clients, [['C1', 'C9'], ['C2', 'C3'], ['C4', 'C5'], ['C5', 'C1']]);
  assert.strictEqual(plans[0].kind, 'missing');
  assert.strictEqual(plans[1].kind, 'logins');
  assert.strictEqual(plans[2].skipped, undefined);
  assert.strictEqual(plans[3].kind, 'twice');
});

test('three files of one person: two of them merge into the kept one', () => {
  const clients = [file('a', 'C1', { paid: 5 }), file('b', 'C2', { paid: 7, login: true }), file('c', 'C3', { paid: 1 })];
  const [plan] = ownerPlans(clients, [['C1', 'C2', 'C3']]);
  assert.strictEqual(plan.keep, 'b');
  assert.deepStrictEqual(plan.merge.map(item => item.id).sort(), ['a', 'c']);
});

test('--keep-first: the first code he named is the file kept, even with less money (16 Dec: the file whose owner signs in stays)', () => {
  const clients = [file('salma', 'C143202', { paid: 990, courses: 2 }), file('yasmin', 'C108014', { login: true, courses: 2 })];
  const [ranked] = ownerPlans(clients, [['C108014', 'C143202']]);
  assert.strictEqual(ranked.keep, 'salma', 'without the flag the money decides');
  const [plan] = ownerPlans(clients, [['C108014', 'C143202']], { keepFirst: true });
  assert.strictEqual(plan.skipped, undefined);
  assert.strictEqual(plan.keep, 'yasmin');
  assert.deepStrictEqual(plan.merge.map(item => item.id), ['salma']);
});
