'use strict';
// 29 Nov 2026: tools/import-live-attendance.cjs records a row only when its number is one client's and the first names agree; everything else is a person's to decide.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { matchTab } = require('../tools/import-live-attendance.cjs');

const clients = [
  { id: 'a', name: 'أمينة حسن', name_ar: null, phone: '1017900001', phone2: null },
  { id: 'b', name: 'علي', name_ar: null, phone: '1017900002', phone2: null },
  { id: 'c', name: 'اخوه', name_ar: null, phone: '1017900003', phone2: '1017900002' },
  { id: 'd', name: 'Mona Ali', name_ar: 'منى علي', phone: '1017900004', phone2: null },
];
const run = (...rows) => matchTab(rows.map(([A, B]) => ({ A, B })), clients);
const why = result => result.review.map(item => item.why);

test('the number in any spelling and the first name in any spelling are the client, once however often the sheet repeats them', () => {
  const result = run(['امينه حسن محمد', '01017900001'], ['أمينة', '⁦+20 101 790 0001⁩'], ['منى علي', '0 101 790 0004']);
  assert.deepEqual(result.matched.map(item => item.client.id), ['a', 'd']);
  assert.deepEqual(result.review, []);
});

test('a shared number, another name on the number, an unknown number and no number are left for a person', () => {
  const result = run(['علي', '01017900002'], ['سعاد', '01017900001'], ['منى', '01017999999'], ['هدى', '']);
  assert.deepEqual(result.matched, []);
  assert.deepEqual(why(result), ['الرقم لأكتر من عميل', 'الرقم مطابق والاسم مختلف', 'الرقم مش لعميل على السيستم', 'من غير رقم صالح']);
});

test('a number the sheet kept in exponent form, with or without its country code, and two numbers in one cell', () => {
  const result = run(['أمينة', '1.017900001E9'], ['منى', '2.01017900004E11'], ['أمينة', '01017900001 / 01017900001']);
  assert.deepEqual(result.matched.map(item => item.client.id).sort(), ['a', 'd']);
  // two numbers of two different clients are not one person's
  assert.deepEqual(why(run(['أمينة', '01017900001 / 01017900004'])), ['الرقم لأكتر من عميل']);
});
