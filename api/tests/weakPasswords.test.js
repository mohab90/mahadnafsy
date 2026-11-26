'use strict';
// S13 (review of 25 Nov 2026): the first-guess passwords are refused at sign-up, reset, activation and change; the 8-character minimum stays.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { isWeakPassword } = require('../lib/weakPasswords');

test('the lists every attacker tries first are weak', () => {
  for (const weak of ['12345678', '123456789', '87654321', '11111111', '00000000', 'password', 'Password', 'PASSWORD1', 'qwertyui', '23456789', 'abcd1234', 'aaaaaaaa']) {
    assert.equal(isWeakPassword(weak), true, weak);
  }
});

test('an ordinary password is not', () => {
  for (const fine of ['Perf!Local1', 'مرحبا-بالمعهد-2026', 'tr0ub4dor&3', '19283746', 'blue-horse-battery']) assert.equal(isWeakPassword(fine), false, fine);
  assert.equal(isWeakPassword(''), false);
});

test('sign-up, reset, activation and change all ask', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', 'routes', 'auth', file), 'utf8');
  for (const file of ['registration.js', 'passwordReset.js', 'siteActivation.js', 'profile.js']) assert.match(read(file), /isWeakPassword\(/, file);
});
