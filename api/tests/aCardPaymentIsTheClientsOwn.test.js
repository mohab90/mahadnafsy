'use strict';
// 17 Dec 2026, the owner: «اوقات بتيجي دفعه بدون اسم موظف ولا مسئول وبتيجي بتصميم غريب عن الباقي». They were the client's own card payments on the
// site (Paymob): listed by their order, which read «TRANSFER» and nobody. The order row now carries its payment's method and «who», and a card
// payment nobody recorded names the client (lib/paymentExecutor.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { resolvePaymentExecutors, ONLINE_BY_CLIENT } = require('../lib/paymentExecutor');

const fakeDb = { query: async () => [[]] };

test('a card payment nobody recorded is the client\'s, one with a staff name keeps it, a desk payment with none says nothing', async () => {
  const names = await resolvePaymentExecutors(fakeDb, 't1', [
    { id: 'paymob-1', staff_id: null, staff_name: null, source: 'paymob', payment_method: 'online_paymob' },
    { id: 'p-2', staff_id: null, staff_name: 'منى', source: 'staff', payment_method: 'انستا باي' },
    { id: 'p-3', staff_id: null, staff_name: null, source: 'staff', payment_method: 'انستا باي' },
  ]);
  assert.equal(names.get('paymob-1'), ONLINE_BY_CLIENT);
  assert.equal(names.get('p-2'), 'منى');
  assert.equal(names.get('p-3'), null);
});

test('a paid site order is drawn with its payment\'s method and who', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', 'routes', 'orders-page.js'), 'utf8');
  assert.match(page, /payment_method: money\?\.payment_method \|\| row\.payment_method/);
  assert.match(page, /orderPaymentExecutors\.get\(String\(money\.id\)\)/);
});
