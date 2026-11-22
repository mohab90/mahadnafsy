'use strict';
/**
 * 21 Nov 2026 (lab, opened as the Dokki manager and the online manager): «حجوزات ومدفوعات بانتظار مراجعتك» printed the method as it is stored —
 * «TRANSFER», «CASH» — beside the Arabic. It goes through paymentMethodLabel (shared/paymentMethods.ts) like every other payment list.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'pages', 'dashboard', 'tabs', 'orders', 'CollectionBookingsReview.tsx'), 'utf8');

test('the waiting bookings and payments show the method through paymentMethodLabel, never the stored code', () => {
  assert.match(source, /paymentMethodLabel\(row\.paymentMethod\)/);
  assert.match(source, /paymentMethodLabel\(row\.payment\.paymentMethod\)/);
  assert.doesNotMatch(source, /\{row\.(payment\.)?paymentMethod \|\|/);
});
