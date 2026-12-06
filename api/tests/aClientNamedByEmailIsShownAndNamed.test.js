'use strict';
/**
 * 6 Dec 2026 report, U17: clients whose name was their e-mail («…@mahad.com») were listed by it in the reports, the late payers among them. The screens show such a name
 * as «عميل بدون اسم», and a tool gives the client the name of their lead — the one with the same phone, never a guess between two.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle, read, codeOnly } = require('./support/repo');
const { plan } = require('../tools/name-email-clients.cjs');

const m = bundle('shared/nameDisplay.ts');
test('an e-mail where the name goes reads as a client with no name; a real name is untouched', { skip: !m && 'esbuild is not installed here' }, () => {
  assert.equal(m.nameShown('ahmed.k@mahad.com'), 'عميل بدون اسم (ahmed.k)');
  assert.equal(m.nameShown('  منى علي  '), 'منى علي');
  assert.equal(m.nameShown('Mona @ home'), 'Mona @ home', 'an @ inside words is not a mailbox');
  assert.equal(m.nameShown(null), '');
});

test('the tool takes the one name the lead carries, and leaves a disagreement or no lead to a person', () => {
  const clients = [
    { id: 's1', name: 'a@mahad.com', phone_digits: '1011111111' },
    { id: 's2', name: 'b@mahad.com', phone_digits: '1022222222' },
    { id: 's3', name: 'c@mahad.com', phone_digits: '1033333333' },
    { id: 's4', name: 'منى', phone_digits: '1011111111' },
  ];
  const leads = [
    { name: 'أحمد  كمال', phone_digits: '1011111111' }, { name: 'أحمد كمال', phone_digits: '1011111111' }, { name: 'x@mahad.com', phone_digits: '1011111111' },
    { name: 'سارة', phone_digits: '1022222222' }, { name: 'سارة محمد', phone_digits: '1022222222' },
  ];
  const { rename, unsure } = plan(clients, leads);
  assert.deepEqual(rename, [{ id: 's1', was: 'a@mahad.com', now: 'أحمد كمال' }], 'one name, spaces aside; an e-mail lead name is no name');
  assert.deepEqual(unsure.map(row => [row.id, row.names.length]), [['s2', 2], ['s3', 0]]);
});

test('the late-payment lists show the name through it', () => {
  for (const rel of ['admin/pages/dashboard/tabs/management/LateInstalmentsCard.tsx', 'admin/pages/dashboard/tabs/online-team/UnpaidClientsSection.tsx', 'admin/pages/dashboard/tabs/daqqi/team-reports/DokkiLateClients.tsx']) {
    assert.ok(/\{nameShown\((row|client)\.name\)\}/.test(codeOnly(read(rel))), rel);
  }
});
