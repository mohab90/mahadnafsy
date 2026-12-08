'use strict';

// «هل ممكن نقسم السلفة على كذا شهر ويظهر قسط كل شهر والباقي كام» (owner, 8 Dec 2026). An advance split over N months gives the payroll run one instalment a
// month from its deduction month; an instalment the salary could not carry comes round the month after; one month = the whole advance, as before.

const test = require('node:test');
const assert = require('node:assert/strict');
const { dueBy, installmentOf, owedEgp, allocateAdvances } = require('../lib/salaryAdvances');

const advance = { id: 'a1', amount: 3000, recovered_amount: 0, installments: 3, currency: 'EGP', deduct_month: 12, deduct_year: 2026 };

test('a split advance is due one instalment a month, from its deduction month', () => {
  assert.equal(installmentOf(advance), 1000);
  assert.equal(dueBy(advance, 2026, 11), 0, 'not before its month');
  assert.equal(dueBy(advance, 2026, 12), 1000);
  assert.equal(dueBy({ ...advance, recovered_amount: 1000 }, 2027, 1), 1000, 'January takes the second');
  assert.equal(dueBy({ ...advance, recovered_amount: 2000 }, 2027, 2), 1000, 'February the last');
  assert.equal(dueBy({ ...advance, recovered_amount: 3000 }, 2027, 3), 0, 'nothing after it is paid');
});

test('a month the salary could not carry is taken up the month after', () => {
  assert.equal(dueBy({ ...advance, recovered_amount: 400 }, 2027, 1), 1600, 'two instalments due, 400 paid');
});

test('the last instalment takes the cents the split leaves', () => {
  const odd = { ...advance, amount: 1000 };
  assert.equal(installmentOf(odd), 333.33);
  assert.equal(dueBy({ ...odd, recovered_amount: 666.66 }, 2027, 2), 333.34);
});

test('one instalment is the whole advance, as before', () => {
  assert.equal(dueBy({ ...advance, installments: 1 }, 2026, 12), 3000);
  assert.equal(dueBy({ ...advance, installments: null }, 2027, 4), 3000, 'an old row without the column');
});

test('the run takes only this month\'s instalment and keeps the rest owed', () => {
  const rows = [{ ...advance, due_now: dueBy(advance, 2026, 12) }];
  assert.equal(owedEgp(rows), 1000);
  const split = allocateAdvances(rows, 1000);
  assert.equal(split.lines[0].applied, 1000);
  assert.equal(split.lines[0].owedAfter, 2000, 'what is left to pay');
  assert.equal(split.lines[0].installments, 3);
  assert.equal(split.lines[0].installment, 1000);
  assert.equal(split.owedAfter, 2000);
});

test('a salary short of the instalment takes what it carries, and the rest is carried', () => {
  const rows = [{ ...advance, due_now: 1000 }];
  const split = allocateAdvances(rows, 600);
  assert.equal(split.lines[0].applied, 600);
  assert.equal(split.lines[0].owedAfter, 2400);
});
