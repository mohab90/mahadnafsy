'use strict';
// حسابي's three hooks (client/components/student-dashboard/useStudentAccountSettings.ts, useStudentPaymentProof.ts, useReferralCode.ts), the real modules, drawn through a probe component:
// each starts with empty fields and hands the screen every handler it calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const nm = path.join(ROOT, 'client', 'node_modules');
let esbuild; let React; let server;
try {
  esbuild = require(path.join(nm, 'esbuild'));
  React = require(path.join(nm, 'react'));
  server = require(path.join(nm, 'react-dom', 'server'));
} catch { /* dependencies not installed */ }
const skip = !server && 'client dependencies not installed';

function load(file) {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'client', 'components', 'student-dashboard', file)], bundle: true, write: false, format: 'cjs', platform: 'node',
    jsx: 'automatic', logLevel: 'silent', nodePaths: [nm], define: { 'import.meta.env': '{}' }, external: ['react', 'react-dom', 'react/jsx-runtime'],
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, id => (id === 'react/jsx-runtime' ? require(path.join(nm, 'react', 'jsx-runtime')) : id === 'react' ? React : require(path.join(nm, id))));
  return module.exports;
}
function probe(useIt) {
  let seen;
  const Probe = () => { seen = useIt(); return null; };
  server.renderToStaticMarkup(React.createElement(Probe));
  return seen;
}

test('the account settings start empty and offer the three handlers', { skip }, () => {
  const { useStudentAccountSettings } = load('useStudentAccountSettings.ts');
  const hook = probe(() => useStudentAccountSettings({ authUser: { displayName: 'منى' }, subscribers: [], findMine: () => undefined, refreshMySubscriber: () => {} }));
  assert.deepEqual([hook.pwCurrent, hook.pwNew, hook.pwConfirm, hook.pwMsg, hook.nameMsg, hook.editingName, hook.showPw], ['', '', '', '', '', false, false]);
  for (const name of ['handleSaveName', 'handleSaveNameEn', 'handleChangePassword', 'setNewName', 'setPwNew']) assert.equal(typeof hook[name], 'function', name);
});

test('the payment-proof form starts closed with nothing sent, and the referral code starts unknown', { skip }, () => {
  const proof = probe(load('useStudentPaymentProof.ts').useStudentPaymentProof);
  assert.deepEqual([proof.showProofForm, proof.proofAmount, proof.proofCurrency, proof.proofSuccess, proof.proofsLoaded, proof.myProofs.length], [false, '', 'EGP', false, false, 0]);
  for (const name of ['loadMyProofs', 'handleProofImageChange', 'handleSubmitProof']) assert.equal(typeof proof[name], 'function', name);
  const referral = probe(() => load('useReferralCode.ts').useReferralCode(undefined, null, () => false));
  assert.deepEqual([referral.referralCode, referral.referralStats, referral.referralCopied], [null, null, false]);
});
