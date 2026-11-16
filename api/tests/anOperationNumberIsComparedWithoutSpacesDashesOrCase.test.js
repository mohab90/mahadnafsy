'use strict';
/**
 * 16 Nov 2026 full test: «QA-OP-161101» was refused, but « qa-op 161101» was taken as a new payment, and the refusal itself said «أو سيبه فاضي». An operation number is
 * compared with spaces, dashes and case taken out (as the incoming transfers already did), and a transfer or wallet payment has to carry one.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { referenceKey, referenceRequiredFor, referenceInUseMessage } = require('../lib/transactionReference');
const fs = require('node:fs');
const path = require('node:path');

test('the same number typed with other spaces, dashes or case is the same key', () => {
  assert.equal(referenceKey('QA-OP-161101'), referenceKey(' qa-op 161101'));
  assert.equal(referenceKey('QA-OP-161101'), 'qaop161101');
  assert.equal(referenceKey('0'), null, 'zero is no number');
});

test('the stored key (migration 397) strips dashes the way the code does', () => {
  const migration = fs.readdirSync(path.join(__dirname, '..', 'migrations')).filter(name => /^397_.*payment.*key.*\.sql$/i.test(name));
  assert.equal(migration.length, 1, 'one migration re-defines payments.transaction_key');
  const sql = fs.readFileSync(path.join(__dirname, '..', 'migrations', migration[0]), 'utf8');
  assert.match(sql, /'-'/, 'the dash is taken out of the stored key');
});

test('a transfer, a wallet or InstaPay needs an operation number; cash and the card do not', () => {
  for (const method of ['تحويل بنكي', 'فودافون كاش', 'فودافون كاش 7722', 'انستا باي', 'instapay', 'اورانج كاش', 'وي باي', 'محفظة إلكترونية', 'تحويل لأحمد السعودية']) {
    assert.equal(referenceRequiredFor(method), true, method);
  }
  for (const method of ['كاش', 'نقدي', 'خزنة الدقي - كاش', '', null, 'أونلاين']) {
    assert.equal(referenceRequiredFor(method), false, String(method));
  }
});

test('the refusal no longer tells the desk to leave the number empty', () => {
  assert.doesNotMatch(referenceInUseMessage('AB-1', null), /سيبه فاضي/);
  assert.doesNotMatch(referenceInUseMessage('AB-1', { id: 'p', amount: 5, currency: 'EGP', date: '2026-11-01', client_name: 'س' }), /سيبه فاضي/);
});
