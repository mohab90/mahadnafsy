'use strict';
/**
 * 17 Nov 2026 sweep: a role, a permission type, a lead source and a checkout note printed as the code they are stored as («ONLINE_MANAGER», «LATE_PERMIT», «checkout_intent»,
 * {"checkout":"manual_transfer",…}). The screens read them through one function each now; this pins what each returns.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const load = relative => {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, relative)], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  return module_.exports;
};
let roles = null; let hr = null; let branches = null; let sources = null;
try {
  roles = load('admin/constants/permissions.ts');
  hr = load('admin/pages/dashboard/tabs/hr-sections/hrLabels.ts');
  branches = load('admin/constants/branches.ts');
  sources = load('shared/leadSourceLabel.ts');
} catch { /* no esbuild here: skipped */ }
const skip = !roles && 'esbuild is not installed';
const arabic = /[؀-ۿ]/;

test('a role reads as its name whatever the case, and an unknown one never as its code', { skip }, () => {
  for (const code of ['ONLINE_MANAGER', 'online_manager', 'reception_daqqi', 'RECEPTION_TAGAMOA', 'sales_collection_manager', 'HR']) assert.match(roles.roleLabel(code), arabic, code);
  assert.equal(roles.roleLabel('some_new_role'), roles.ROLE_LABELS.other);
  assert.equal(roles.roleLabel(null), roles.ROLE_LABELS.other);
  assert.equal(roles.roleLabel('OWNER'), 'المالك');
});

test('a leave or permit type reads as its name', { skip }, () => {
  for (const code of ['LATE_PERMIT', 'late_permit', 'EARLY_LEAVE', 'ANNUAL', 'SICK']) assert.match(hr.leaveTypeLabel(code), arabic, code);
  assert.doesNotMatch(hr.leaveTypeLabel('MORNING_PERMIT'), /[A-Z_]{4,}/);
  assert.doesNotMatch(hr.leaveTypeLabel(undefined), /[A-Z_]{4,}/);
});

test('the lead sources the site and the integrations write read as names', { skip }, () => {
  for (const code of ['checkout_intent', 'contact_form', 'messenger_inbound', 'instagram_inbound', 'whatsapp_reply', 'lead_import']) {
    assert.match(sources.leadSourceLabel(code), arabic, code);
    assert.notEqual(sources.leadSourceLabel(code), sources.LEAD_SOURCE_NAMES.other, code);
  }
});

test('an order note that is the checkout details leaves the note empty, a typed note keeps its branch written as a name', { skip }, () => {
  assert.equal(branches.plainNote('{"checkout":"manual_transfer","therapistId":null}'), '');
  assert.equal(branches.plainNote('  [1,2] '), '');
  assert.equal(branches.plainNote(null), '');
  assert.match(branches.plainNote('تحويل لفرع DAQQI'), /فرع الدقي/);
});
