'use strict';

// Logic sweep, second pass (26 Nov 2026): «الحملات ← واتساب» asked the signed-in account's own WhatsApp and the owner (no staff row) got 403 on every opening.
// No staff row means no channel of its own: «none». Connecting one still needs a staff account.

const test = require('node:test');
const assert = require('node:assert/strict');
process.env.ADMIN_EMAILS = process.env.ADMIN_EMAILS || 'owner@unit.test';
const harness = require('./_routeHarness');

const h = harness.install({ answer: () => [] });
const routes = require('../routes/messaging-channels');

test('the owner reads «no channel of my own» instead of an error', async () => {
  const res = await harness.run(routes, 'GET', '/api/staff/me/whatsapp-channel', { as: 'owner', harness: h });
  assert.equal(res.status, 200);
  assert.equal(res.body, null);
});
