'use strict';
// 21 Nov 2026: a write marks the kept client-list facts stale (the next list waits for a refresh) only when it can change what a client's list row shows:
// anything a signed-in staff or admin account does, and the client-side payment entry points. A student's login, a community post or a chat do not.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { changesClientFacts } = require('../lib/clientListFacts');

const req = (url, extra = {}) => ({ method: 'POST', originalUrl: url, ...extra });

test('a staff or admin account\'s write marks the facts', () => {
  assert.equal(changesClientFacts(req('/api/admin/payments', { staffRecord: { id: 's1' } })), true);
  assert.equal(changesClientFacts(req('/api/whatever', { isSuperAdmin: true })), true);
  assert.equal(changesClientFacts(req('/api/admin/subscribers/x/communications')), true);
  assert.equal(changesClientFacts(req('/api/staff/subscribers/x', { method: 'PATCH' })), true);
});

test('the client-side payment entry points mark the facts', () => {
  for (const url of ['/api/orders/reserve', '/api/payments/paymob-init', '/api/paymob/verify', '/api/webhooks/paymob?hmac=x',
    '/api/me/payment-proof', '/api/me/installments/p1/entries/2/checkout']) {
    assert.equal(changesClientFacts(req(url)), true, url);
  }
});

test('a student\'s login and the writes that are not payments do not', () => {
  for (const url of ['/api/auth/login', '/api/me/profile', '/api/community/posts', '/api/me/quiz/attempts', '/api/customer-assistant/chat', '/api/lectures/l1/comments']) {
    assert.equal(changesClientFacts(req(url, { user: { uid: 'u-student' } })), false, url);
  }
});
