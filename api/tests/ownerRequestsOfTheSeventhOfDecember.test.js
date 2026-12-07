'use strict';
// The owner's requests of 7 Dec 2026, each where it is kept.
const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('«زر دفع وحجز متاح داخل طلبات اضافيه»: the extras desk opens the dashboard\'s one booking window on a book or a carnet', () => {
  const panel = read('admin/pages/dashboard/tabs/ExtraRequestsPanel.tsx');
  assert.ok(panel.includes("openQuickBooking({ paymentType: 'book', title: 'كتاب' })"));
  assert.ok(panel.includes("openQuickBooking({ paymentType: 'carneh', title: 'كارنيه' })"));
  const booking = read('admin/pages/dashboard/DashboardQuickBooking.tsx');
  assert.ok(booking.includes('window.addEventListener(QUICK_BOOKING_EVENT, onOpen)'), 'the one booking window listens');
  assert.ok(booking.includes("paymentType: preset.paymentType, bookingType: 'new_booking', courseId: ''"), 'the payment is the item, not the client\'s course');
});
