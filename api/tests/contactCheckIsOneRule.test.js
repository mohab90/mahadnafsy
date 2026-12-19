'use strict';
// The door check on a phone and an email (17 Dec 2026 live test: /join-us took «+20 999 000 0002», «+999 …» and «…@example.com»), made by the
// server (lib/phoneNumber.js phoneProblem, lib/emailAddress.js emailProblem) and said before sending by the site (shared/contactCheck.ts).
// The two copies are one rule: the same numbers and addresses pass and fail on both. The branches a public form may not pick
// (shared/branchLabels.ts BRANCHES_NOT_OPEN) are the ones the server refuses (lib/enabledBranches.js STOPPED).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
let esbuild = null;
try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { /* not installed */ }

function bundle(rel) {
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, rel)], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent' });
  const module = { exports: {} };
  new Function('module', 'exports', out.outputFiles[0].text)(module, module.exports);
  return module.exports;
}

const server = { ...require('../lib/phoneNumber'), ...require('../lib/emailAddress') };

const PHONES = {
  ok: ['01012345678', '01112345678', '01212345678', '01512345678', '1012345678', '+201012345678', '00201012345678', '+20 101 234 5678',
    '٠١٠١٢٣٤٥٦٧٨', '+966512345678', '00966512345678', '+44 7911 123456', '+1 415 555 2671', '+971 50 123 4567', '+49 1512 3456789'],
  bad: ['+20 999 000 0002', '+201312345678', '+999 123 456 789', '+999123456789', '23456', '0102', '01000000000', '01312345678',
    '+20 10 1234 567', '+1 23', 'abc'],
};
const EMAILS = {
  ok: ['mona.ahmed@gmail.com', 'A.B+c@Yahoo.COM', 'hr@mahadnafsy.com', 'x@sub.domain.eg'],
  bad: ['name@example.com', 'a@example.org', 'a@example.net', 'x@site.test', 'x@mahad.local', 'x@localhost', 'no-at.com', 'a@b', 'a@gmail.c',
    'a..b@gmail.com', 'a b@gmail.com', 'a@@gmail.com'],
};

test('the server refuses a number no one can be reached on and takes real ones, foreign ones too', () => {
  for (const phone of PHONES.ok) assert.equal(server.phoneProblem(phone), null, phone);
  for (const phone of PHONES.bad) assert.equal(server.phoneProblem(phone)?.code, 'PHONE_INVALID', phone);
  // A Saudi client's local 05… is a number for the Saudi branch.
  assert.equal(server.phoneProblem('0512345678', 'ONLINE_SAUDI'), null);
  assert.equal(server.countryCallingCode('966512345678'), '966');
  assert.equal(server.countryCallingCode('999123456789'), '');
});

test('the server refuses a placeholder or malformed address', () => {
  for (const email of EMAILS.ok) assert.equal(server.emailProblem(email), null, email);
  for (const email of EMAILS.bad) assert.ok(server.emailProblem(email), email);
  assert.equal(server.emailProblem(''), null, 'whether one is required is the form\'s rule');
});

test('the site says the same before sending', { skip: !esbuild && 'esbuild not installed' }, () => {
  const site = bundle('shared/contactCheck.ts');
  for (const phone of [...PHONES.ok, ...PHONES.bad]) {
    assert.equal(Boolean(site.phoneProblem(phone)), Boolean(server.phoneProblem(phone)), phone);
  }
  assert.equal(site.phoneProblem('0512345678', 'online-saudi'), '');
  for (const email of [...EMAILS.ok, ...EMAILS.bad]) {
    assert.equal(Boolean(site.emailProblem(email)), Boolean(server.emailProblem(email)), email);
  }
  assert.deepEqual([...site.COUNTRY_CALLING_CODES].sort(), [...server.COUNTRY_CALLING_CODES].sort());
});

test('a branch the server does not take is not one a public form lets anyone pick', { skip: !esbuild && 'esbuild not installed' }, () => {
  const labels = bundle('shared/branchLabels.ts');
  const { STOPPED } = require('../lib/enabledBranches');
  assert.deepEqual([...labels.BRANCHES_NOT_OPEN].sort(), [...STOPPED].sort());
  for (const list of [labels.CUSTOMER_BRANCH_CHOICES, labels.JOB_BRANCH_CHOICES]) {
    const tagamoa = list.find(choice => choice.id === 'tagamoa');
    assert.equal(tagamoa.open, false);
    assert.match(tagamoa.label, /قريبًا/);
    assert.ok(list.filter(choice => choice.id !== 'tagamoa').every(choice => choice.open));
  }
});
