'use strict';
// QA 56: the realtime server put every connection in a room named by the email in its token, and the API sent a client's payment and
// certificate notices to that room. An account signed up with someone's email, not yet confirmed, heard them. Rooms are the sign-in id now.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

test('the realtime server joins a connection to its own id, never to its email', () => {
  const ws = read('ws-server/server.js');
  assert.match(ws, /socket\.join\(`user:\$\{claims\.uid\}`\)/);
  assert.doesNotMatch(ws, /socket\.join\([^)]*email/i);
});

test('no API code sends a realtime event to a room named by an email', () => {
  for (const file of ['api/routes/payment-proofs.js', 'api/routes/certificates.js']) {
    assert.doesNotMatch(read(file), /room:\s*`user:\$\{String\([^)]*email/, file);
  }
});
