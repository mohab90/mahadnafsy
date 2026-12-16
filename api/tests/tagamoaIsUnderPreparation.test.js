'use strict';
// «فرع التجمع تحت التجهيز» (the owner, 13 Dec 2026, decision 10; QA 59). The branch takes no client or booking (lib/enabledBranches.js STOPPED), but the
// public site offered «فرع التجمع» in five forms and named it beside Dokki on the home page as an open branch. Every public mention now says it is not open yet.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
let esbuild = null;
try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { /* not installed */ }

function sharedLabels() {
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'shared', 'branchLabels.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent' });
  const module = { exports: {} };
  new Function('module', 'exports', out.outputFiles[0].text)(module, module.exports);
  return module.exports;
}

test('the site names the Tagamoa branch as under preparation', { skip: !esbuild && 'esbuild not installed' }, () => {
  const { TAGAMOA_PUBLIC_LABEL, underPreparation, BRANCH_LABELS_AR } = sharedLabels();
  assert.equal(TAGAMOA_PUBLIC_LABEL, 'فرع التجمع (تحت التجهيز)');
  // A wording the institute set itself in المحتوى keeps its words and gains the note once.
  assert.equal(underPreparation('القاهرة - مصر الجديدة'), 'القاهرة - مصر الجديدة (تحت التجهيز)');
  assert.equal(underPreparation('فرع التجمع (تحت التجهيز)'), 'فرع التجمع (تحت التجهيز)');
  // The admin and the server's reports keep the plain name: the note is for visitors.
  assert.equal(BRANCH_LABELS_AR.TAGAMOA, 'فرع التجمع');
});

test('the branch is still stopped for clients, so the note is true', () => {
  const { isStoppedBranch } = require('../lib/enabledBranches');
  assert.equal(isStoppedBranch('TAGAMOA'), true);
});
