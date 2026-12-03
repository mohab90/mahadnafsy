'use strict';
// 3 Dec 2026: the old Google shipping sheet as tools/import-shipping-sheet-3dec.cjs reads it — numbers Excel turned into «1.027256609E9», runs marked by a line,
// governorates written every which way, and the international tab whose columns move about.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { customerServiceRows, internationalRows, phonesIn, dayIn, governorateOf } = require('../tools/import-shipping-sheet-3dec.cjs');

test('a number Excel wrote in science notation, in Arabic digits or with marks around it, is the number', () => {
  assert.deepEqual(phonesIn('1.027256609E9'), ['01027256609']);
  assert.deepEqual(phonesIn('٠١٠٢٤٦٩٦٧٤٥ '), ['01024696745']);
  assert.deepEqual(phonesIn('⁦+966 50 294 0357⁩'), ['966502940357']);
  assert.deepEqual(phonesIn('01092803993 / 01144603909'), ['01092803993', '01144603909']);
});

test('a run\'s day: «شحن يوم 28 /11/2026», «15/7» in the last year seen, an Excel day number', () => {
  assert.equal(dayIn('شحن يوم 28 /11/2026', '2026'), '2026-11-28');
  assert.equal(dayIn('15/7', '2026'), '2026-07-15');
  assert.equal(dayIn('46256.0', '2026'), '2026-08-22');
  assert.equal(dayIn('متكامل', '2026'), null);
});

test('a governorate however it was typed is one of the 27; a note is not', () => {
  assert.equal(governorateOf('القاهره'), 'القاهرة');
  assert.equal(governorateOf('االقاهره'), 'القاهرة');
  assert.equal(governorateOf('محافظة الجيزة'), 'الجيزة');
  assert.equal(governorateOf('الاسكندريه'), 'الإسكندرية');
  assert.equal(governorateOf('القاهره / مش هتدفع الشحن'), 'القاهرة');
  assert.equal(governorateOf('عنده مشكله مع الكارنيهات'), null);
});

test('the rows under a run\'s line carry its day; only the last ones are taken', () => {
  const sheet = [['', 'الكورس', 'الموبيل', 'العنوان', 'محافظة'], ['شحن يوم 9/11/2026'], ['منى علي', 'معهد', '1.027256609E9', 'شارع النصر', 'الجيزه'],
    ['', 'شحن 21/11/2026'], ['سارة حسن', 'كارنيه', '01001112223', 'شارع الهرم', 'القاهره'], ['هدى سمير', 'كتاب', '01001112224', 'شارع فيصل', 'الجيزه']];
  const rows = customerServiceRows(sheet, 2);
  assert.deepEqual(rows.map(row => [row.name, row.day, row.governorate, row.phones[0]]), [['سارة حسن', '2026-11-21', 'القاهرة', '01001112223'], ['هدى سمير', '2026-11-21', 'الجيزة', '01001112224']]);
});

test('an international row finds its number, its day and its country wherever the columns put them', () => {
  const sheet = [['الاسم', 'الكورس', 'العنوان', 'رقم'], ['ريم علي', 'تضامن 25', '9.66503157847E11', 'مكة المكرمة - حي الروضة', '46252.0']];
  const [row] = internationalRows(sheet);
  assert.deepEqual([row.name, row.item, row.phones[0], row.day, row.country, row.address], ['ريم علي', 'تضامن 25', '966503157847', '2026-08-18', 'السعودية', 'مكة المكرمة - حي الروضة']);
});
