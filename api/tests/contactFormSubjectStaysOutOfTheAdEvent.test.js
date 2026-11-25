'use strict';
// 25 Nov 2026 (comparison report, F4): the contact form's subject — text a visitor typed (up to 200 characters, to a psychology institute) — went to Meta as the
// Lead's content_name. Only one of the form's own two sales labels, or the word «contact», is sent.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'public.js'), 'utf8');

test('the contact form tells the ads a fixed label, never the typed subject', () => {
  const at = source.indexOf("router.post('/api/contact'");
  assert.ok(at > 0);
  const handler = source.slice(at, source.indexOf('\nrouter.', at + 10));
  const call = handler.match(/metaCapi\.trackLead\([^\n]*\)/);
  assert.ok(call, 'the form still sends its Lead');
  assert.ok(call[0].includes("contentName: SALES_SUBJECTS.get(subject) || 'contact'"), call[0]);
  assert.ok(!/contentName: subject/.test(call[0]), 'the typed subject is not the content name');
});
