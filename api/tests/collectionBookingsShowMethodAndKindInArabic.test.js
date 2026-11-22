'use strict';

// «حجوزات التحصيل» (the pending list of the orders screen) printed the payment method and, with no title, the payment kind as the
// database stores them: «TRANSFER», «CASH», «COURSE». Found by the role sweep of 21 Nov 2026 as the Dokki manager and the
// sales-collection manager. The desk reads paymentMethodLabel and paymentTypeLabels everywhere else.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

const source = read('admin/pages/dashboard/tabs/orders/CollectionBookingsReview.tsx')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

test('the booking and payment rows name the method and the kind in Arabic', () => {
  assert.match(source, /paymentMethodLabel\(row\.payment\.paymentMethod\)/);
  assert.match(source, /paymentMethodLabel\(row\.paymentMethod\)/);
  assert.match(source, /paymentTypeLabels\[/);
});

test('no row prints the raw method or the raw kind', () => {
  assert.doesNotMatch(source, /\{row\.paymentMethod \|\|/);
  assert.doesNotMatch(source, /\{row\.payment\.paymentMethod \|\|/);
  assert.doesNotMatch(source, /row\.courseTitle \|\| row\.paymentType\}/);
});
