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

test('«طلب الاسترداد لفلوس كورس ولا شهاده ولا استشارة ولا اخري لازم يتحدد ويكون بناءا علي حجزة»: the kind is picked first and sent', () => {
  const modal = read('admin/pages/dashboard/tabs/financial/AddRefundModal.tsx');
  assert.ok(modal.includes('الاسترداد لفلوس إيه'), 'the chooser is on the form');
  assert.ok(modal.includes('refund_type: refundType'), 'the kind goes to the server');
  assert.ok(modal.includes('!!refundType && refundTypeOfPayment(payment.paymentType) === refundType'), 'only the payments of that kind are offered');
  assert.ok(modal.includes("!forCourse && !payment"), 'anything but a course needs its payment');
  const server = read('api/routes/admin-utils.js');
  assert.ok(server.includes("if (!balance) return answer(400"), 'a course refund rests on a booking');
  assert.ok(read('api/migrations/476_v26_refund_type.sql').includes('ADD COLUMN IF NOT EXISTS refund_type'));
  assert.ok(read('admin/pages/dashboard/tabs/financial/FinancialRefundsPanel.tsx').includes('{refundFor(row)}'), 'the list says what it was for');
});
