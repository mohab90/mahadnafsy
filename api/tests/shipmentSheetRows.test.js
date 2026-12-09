'use strict';
/** 9 Dec 2026, the owner: the shipping sheet comes out like the one he attached — one line per thing, each client's things together, the type as the sheet words it. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { shippingTypeLabel, SHEET_COLUMNS, sheetLines } = require('../lib/shipmentSheetRows');

test('the columns are the attached sheet\'s, in its order', () => {
  assert.deepEqual(SHEET_COLUMNS.map(column => column.header), ['اسم العميل', 'كود العميل', 'التليفون', 'نوع الشهادة', 'الكورس', 'المحافظة', 'العنوان']);
});

test('the type: board, national council, external, the institute\'s own, and a carnet or book by its name', () => {
  assert.equal(shippingTypeLabel({ kind: 'request', certType: 'AMERICAN_BOARD' }), 'بورد');
  assert.equal(shippingTypeLabel({ kind: 'request', certType: 'NATIONAL_COUNCIL' }), 'مجلس وطني');
  for (const type of ['AIN_SHAMS', 'SOCIAL_SOLIDARITY', 'EXPERIENCE_EXTERNAL', 'PRACTICE_EXTERNAL', 'OTHER', null]) assert.equal(shippingTypeLabel({ kind: 'request', certType: type }), 'خارجية', String(type));
  assert.equal(shippingTypeLabel({ kind: 'institute' }), 'شهادة معهد');
  assert.equal(shippingTypeLabel({ kind: 'extra', course: 'كارنيه' }), 'كارنيه');
  assert.equal(shippingTypeLabel({ kind: 'extra', course: 'كتاب' }), 'كتاب');
});

test('every client\'s things are one under the other, clients in the order they first appear, one line per thing', () => {
  const lines = sheetLines([
    { id: '1', kind: 'request', certType: 'AMERICAN_BOARD', clientName: 'أ', clientCode: 'C1', phone: '0101', course: 'كورس ١', governorate: 'القاهرة', address: 'عنوان أ', parcel: 'sub-a' },
    { id: '2', kind: 'request', certType: 'AIN_SHAMS', clientName: 'ب', clientCode: 'C2', phone: '0102', course: 'كورس ٢', governorate: 'الجيزة', address: 'عنوان ب', parcel: 'sub-b' },
    { id: '3', kind: 'institute', clientName: 'أ', clientCode: 'C1', phone: '0101', course: 'كورس ٣', governorate: 'القاهرة', address: 'عنوان أ', parcel: 'sub-a' },
    { id: '4', kind: 'extra', course: 'كارنيه', clientName: 'أ', clientCode: 'C1', phone: '0101', governorate: 'القاهرة', address: 'عنوان أ', parcel: 'sub-a' },
  ]);
  assert.deepEqual(lines.map(line => `${line.clientCode}:${line.type}`), ['C1:بورد', 'C1:شهادة معهد', 'C1:كارنيه', 'C2:خارجية']);
  assert.equal(lines[2].course, '', 'a carnet names itself in the type column');
  assert.deepEqual(Object.keys(lines[0]), ['clientName', 'clientCode', 'phone', 'type', 'course', 'governorate', 'address']);
});

test('an international row names its country where the governorate goes', () => {
  assert.equal(sheetLines([{ id: '9', kind: 'imported', clientName: 'ج', country: 'السعودية', address: 'الرياض', parcel: 'p' }])[0].governorate, 'السعودية');
});
