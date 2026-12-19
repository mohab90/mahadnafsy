'use strict';
// What every payment must be, whichever door adds it (lib/paymentRows.js, 19 Dec 2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const { insertPayment } = require('../lib/paymentRows');
const { addDaysToDateOnly, cairoToday } = require('../lib/dates');

function db({ affectedRows = 1, status = 'paid' } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push(sql);
      if (/^INSERT (IGNORE )?INTO payments/.test(sql)) return [{ affectedRows }];
      if (/SELECT status, income_no/.test(sql)) return [[{ status, income_no: null, disbursement_no: null }]];
      if (/SELECT last_no/.test(sql)) return [[{ last_no: 6 }]];
      if (/SELECT MAX\(income_no\)/.test(sql)) return [[{ top: 6 }]];
      return [{ affectedRows: 1 }, params];
    },
  };
}
const row = extra => ({ id: 'p1', tenant_id: 't1', subscriber_id: 's1', amount: 100, currency: 'EGP', payment_type: 'COURSE', date: cairoToday(), status: 'paid', ...extra });

test('a paid payment is added with its number in the institute\'s sequence; a waiting one is numbered when it is confirmed', async () => {
  assert.deepEqual(await insertPayment(db(), row()), { id: 'p1', number: 7 });
  assert.deepEqual(await insertPayment(db({ status: 'pending' }), row({ status: 'pending' })), { id: 'p1', number: null });
});

test('a wrong amount, currency or day is refused before anything is written', async () => {
  for (const [extra, code] of [
    [{ amount: 0 }, 'PAYMENT_AMOUNT_INVALID'], [{ amount: -5 }, 'PAYMENT_AMOUNT_INVALID'], [{ amount: 'x' }, 'PAYMENT_AMOUNT_INVALID'],
    [{ amount: 5, source: 'refund' }, 'PAYMENT_AMOUNT_INVALID'], [{ currency: 'EUR' }, 'PAYMENT_CURRENCY_INVALID'],
    [{ date: '2026-13-40' }, 'PAYMENT_DATE_INVALID'], [{ date: addDaysToDateOnly(cairoToday(), 1) }, 'PAYMENT_DATE_IN_FUTURE'],
  ]) {
    const conn = db();
    await assert.rejects(insertPayment(conn, row(extra)), error => error.code === code && error.statusCode === 400, JSON.stringify(extra));
    assert.equal(conn.calls.length, 0);
  }
});

test('a renewal already billed is left, and the answer says nothing was added', async () => {
  assert.equal(await insertPayment(db({ affectedRows: 0 }), row({ status: 'pending' }), { onceByReference: true }), null);
});
