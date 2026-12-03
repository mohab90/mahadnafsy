'use strict';
// 3 Dec 2026, live: a client's e-mail on file ended in a direction mark and a right-to-left mark (U+202C U+200F), pasted from a right-to-left box. It looked
// right on every screen and matched no login typed by hand. Every body field named for an e-mail or a number loses those marks on the way in; a note keeps
// them; and the e-mail rule refuses an address that still carries one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { deepSanitize } = require('../middleware/sanitize');
const { EMAIL_RE } = require('../lib/helpers');

const RLM = String.fromCharCode(0x200f); const PDF = String.fromCharCode(0x202c); const ZWSP = String.fromCharCode(0x200b); const BOM = String.fromCharCode(0xfeff);

test('an e-mail or a phone in any body loses its hidden marks; a note keeps them', () => {
  const out = deepSanitize({ email: ` client@gmail.com${PDF}${RLM}`, subscriber: { loginEmail: `${BOM}x@y.com`, phone: `${RLM}01012345678${ZWSP}` }, note: `قبل${RLM}بعد` });
  assert.equal(out.email, 'client@gmail.com');
  assert.equal(out.subscriber.loginEmail, 'x@y.com');
  assert.equal(out.subscriber.phone, '01012345678');
  assert.equal(out.note, `قبل${RLM}بعد`);
});

test('the e-mail rule refuses an address that still carries a hidden mark', () => {
  assert.equal(EMAIL_RE.test(`client@gmail.com${PDF}${RLM}`), false);
  assert.equal(EMAIL_RE.test(`cli${ZWSP}ent@gmail.com`), false);
  assert.equal(EMAIL_RE.test('client.name+tag@gmail.com'), true);
});

test('the owner tool cleans an old address, and leaves one whose clean form another row holds', async () => {
  const { planEmailMarks } = require('../tools/email-hidden-marks.cjs');
  const rows = { subscribers: [{ id: 'a', email: `x@y.com${RLM}` }, { id: 'b', email: 'Q@Y.com' }, { id: 'c', email: `q@y.com${PDF}` }, { id: 'd', email: 'clean@y.com' }], users: [], leads: [] };
  const db = { query: async sql => [rows[sql.match(/FROM (\w+)/)[1]]] };
  const { changes, clashes } = await planEmailMarks(db, 't');
  assert.deepEqual(changes.map(change => [change.id, change.to]), [['a', 'x@y.com']]);
  assert.deepEqual(clashes.map(clash => [clash.id, clash.heldBy]), [['c', 'b']]);
});
