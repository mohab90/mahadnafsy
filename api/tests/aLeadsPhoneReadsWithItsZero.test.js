'use strict';
// 6 Dec 2026, U2: the leads' screens printed the number as the system keeps it (1203651005), and a number typed one digit short was saved without a word.
// Every screen of the leads shows it with its zero, and the add form says when an Egyptian mobile is the wrong length (without stopping the save).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderAdmin } = require('./_renderAdmin');

test('the length warning: right is silent, short or long is said, a foreign number is left alone', async () => {
  const { phoneLengthWarning, phoneShown } = renderAdmin('shared/phoneDisplay.ts').module;
  for (const ok of ['01012345678', '1012345678', '+201012345678', '00201012345678', '', '+966512345678', '0227654321']) assert.equal(phoneLengthWarning(ok), '', ok);
  assert.match(phoneLengthWarning('0101234567'), /11 رقم/);
  assert.match(phoneLengthWarning('010123456789'), /11 رقم/);
  assert.match(phoneLengthWarning('101234567'), /ناقصه الصفر/);
  assert.equal(phoneShown('1203651005'), '01203651005');
});

test('no leads screen prints a raw phone', () => {
  const dir = path.join(__dirname, '../../admin/pages/dashboard/tabs/leads');
  const raw = [];
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.tsx'))) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const pattern of [/\{(?:lead|l|draft|waMenuRow)\.phone \|\| '—'\}/, />\{(?:lead|l)\.phone\}</, /— \$\{(?:lead|waMenuRow)\.phone\}/]) if (pattern.test(source)) raw.push(file);
  }
  assert.deepEqual(raw, []);
});

// And every other screen: «عملاء في خطر», the attendance, the certificates, the HR cards… (6 Dec 2026, U2 — the same number with and without its zero on two pages).
test('no admin screen prints a phone field raw between tags', () => {
  const root = path.join(__dirname, '../../admin');
  const raw = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.tsx') && /> ?\{[a-zA-Z]+\.(?:phone|subscriberPhone)(?: \|\| '—')?\}</.test(fs.readFileSync(full, 'utf8'))) raw.push(path.relative(root, full));
    }
  };
  walk(root);
  assert.deepEqual(raw, []);
});
