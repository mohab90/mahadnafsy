'use strict';
// The HR staff cards after the live test of 17 Dec 2026:
//  - WhatsApp: 01019386248, kept as 1019386248, went to wa.me/1019386248 without Egypt's 20 — the customers' builder is used now;
//  - the search box was filled by the browser with the login email («1 من 26»): admin search boxes take no autofill;
//  - service length read «2 سنة و12 شهر» on one screen and «سنتين و11 شهور» on another — one function, calendar months, Arabic counting;
//  - «رقم 10» among 6 sales reps: the place is counted within the team measured the same way.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let esbuild = null;
try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { /* not installed */ }
function bundle(rel) {
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, rel)], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent' });
  const module = { exports: {} };
  new Function('module', 'exports', out.outputFiles[0].text)(module, module.exports);
  return module.exports;
}

test('the HR cards build WhatsApp links with the customers\' builder, Egypt\'s 20 included', { skip: !esbuild && 'esbuild not installed' }, () => {
  const { waLink } = bundle('shared/links/whatsappLink.ts');
  for (const phone of ['01019386248', '1019386248', '+201019386248', '00201019386248']) {
    assert.equal(waLink(phone), 'https://wa.me/201019386248', phone);
  }
  assert.equal(waLink('23456'), null, 'a number WhatsApp cannot take gets no button');
  for (const rel of ['admin/pages/dashboard/tabs/hr-sections/HrStaffCard.tsx', 'admin/pages/dashboard/tabs/BranchHrTab.tsx']) {
    const source = read(rel);
    assert.match(source, /waLink\(/, rel);
    assert.doesNotMatch(source, /wa\.me\/\$\{/, `${rel} builds no wa.me address of its own`);
  }
});

test('admin search boxes take no browser autofill', () => {
  const hr = read('admin/pages/dashboard/tabs/HRTab.tsx');
  assert.match(hr, /<input type="search" name="hr-staff-search" autoComplete="off"/);
  // Every admin search box (a «بحث» / «ابحث» / «دوّر» placeholder) says autoComplete="off".
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.tsx')) files.push(full);
    }
  };
  walk(path.join(ROOT, 'admin'));
  const missing = [];
  for (const file of files) {
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
      if (/<input/.test(line) && /placeholder=\{?['"`](بحث|ابحث|دوّر|دور|🔍)|aria-label="بحث"/.test(line) && !/autoComplete=/.test(line)) {
        missing.push(`${path.relative(ROOT, file)}:${index + 1}`);
      }
    });
  }
  assert.deepEqual(missing, []);
});

test('service length is counted on the calendar and said in Arabic, the same on every screen', { skip: !esbuild && 'esbuild not installed' }, () => {
  const { serviceLengthLabel, serviceSpan } = bundle('shared/serviceLength.ts');
  const now = '2026-12-17T10:00:00Z';
  assert.equal(serviceLengthLabel('2024-01-01', now), 'سنتين و11 شهر', 'not «2 سنة و12 شهر»');
  assert.deepEqual(serviceSpan('2024-01-01', now), { years: 2, months: 11, days: 16 });
  assert.equal(serviceLengthLabel('2025-12-17', now), 'سنة');
  assert.equal(serviceLengthLabel('2025-10-17', now), 'سنة وشهرين');
  assert.equal(serviceLengthLabel('2026-09-01', now), '3 شهور');
  assert.equal(serviceLengthLabel('2026-11-17', now), 'شهر');
  assert.equal(serviceLengthLabel('2026-12-15', now), 'يومين');
  assert.equal(serviceLengthLabel('2026-12-10', now), '7 أيام');
  assert.equal(serviceLengthLabel('2013-06-01', now), '13 سنة و6 شهور');
  assert.equal(serviceLengthLabel('2015-01-01', now), '11 سنة و11 شهر');
  assert.equal(serviceLengthLabel('2027-01-01', now), '', 'a date still to come says nothing');
  assert.equal(serviceLengthLabel(null, now), '');
  for (const rel of ['admin/pages/dashboard/tabs/hr-sections/HrStaffCard.tsx', 'admin/pages/staff-profile/StaffProfileHero.tsx', 'admin/pages/dashboard/my-profile/MyProfilePage.tsx']) {
    const source = read(rel);
    assert.match(source, /serviceLengthLabel\(/, rel);
    assert.doesNotMatch(source, /30\.4\d? \* 86400000/, `${rel} keeps no month arithmetic of its own`);
  }
});

test('the performance place is counted within the team measured the same way', async () => {
  const staff = [
    ...['s1', 's2', 's3', 's4', 's5', 's6'].map((id, i) => ({ id, name: `rep ${i}`, role: 'sales', monthly_target: 1000 + i, monthly_target_type: 'egp' })),
    { id: 'c1', name: 'coll', role: 'collection', monthly_target: 500, monthly_target_type: 'egp' },
    { id: 'r1', name: 'rec', role: 'reception_daqqi', monthly_target: 10, monthly_target_type: 'bookings' },
    { id: 'r2', name: 'rec2', role: 'reception_daqqi', monthly_target: 12, monthly_target_type: 'bookings' },
    { id: 'n1', name: 'no target', role: 'support', monthly_target: 0 },
  ];
  const db = { query: async sql => (/FROM staff s LEFT JOIN branches/.test(sql) ? [staff] : [[]]) };
  const { buildStaffTargetBoard } = require('../lib/staffTargetBoard');
  const board = await buildStaffTargetBoard('tenant-default', { month: '2026-12' }, db);
  const byId = new Map(board.rows.map(row => [row.id, row]));
  const salesRanks = ['s1', 's2', 's3', 's4', 's5', 's6'].map(id => byId.get(id).rank).sort((a, b) => a - b);
  assert.deepEqual(salesRanks, [1, 2, 3, 4, 5, 6], 'six reps, places 1 to 6');
  assert.ok(['s1', 's2', 's3', 's4', 's5', 's6'].every(id => byId.get(id).rankOf === 6));
  assert.equal(byId.get('c1').rank, 1);
  assert.equal(byId.get('c1').rankOf, 1);
  assert.deepEqual(['r1', 'r2'].map(id => byId.get(id).rank).sort(), [1, 2]);
  assert.equal(byId.get('n1').rank, null, 'no target, no place');
  assert.match(read('admin/pages/dashboard/tabs/hr-sections/HrStaffCard.tsx'), /رقم \$\{board\.rank\}\$\{board\.rankOf \? ` من \$\{board\.rankOf\}` : ''\}/);
});

test('a card says what an employee\'s record lacks; the saves refuse a phone or address no one can be reached on', () => {
  if (esbuild) {
    const out = esbuild.buildSync({
      entryPoints: [path.join(ROOT, 'admin/pages/dashboard/tabs/hr-sections/HrStaffCard.tsx')], bundle: true, write: false, format: 'cjs', platform: 'node',
      logLevel: 'silent', jsx: 'automatic', nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
    });
    const module = { exports: {} };
    new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
    const { missingStaffData } = module.exports;
    assert.deepEqual(missingStaffData({ phone: '23456', branchId: null, salary: 0, biometricNo: '', basicsKnown: true }), ['موبايل', 'فرع', 'مرتب', 'رقم بصمة']);
    assert.deepEqual(missingStaffData({ phone: '01019386248', branchId: 'branch-daqqi', salary: 6000, biometricNo: '17', basicsKnown: true }), []);
    assert.deepEqual(missingStaffData({ phone: '01019386248', branchId: 'branch-other', salary: null, biometricNo: '17', basicsKnown: true, payKnown: false }), ['فرع'],
      'a salary hidden from the reader is not reported missing');
    assert.deepEqual(missingStaffData({ phone: '', basicsKnown: false }), ['موبايل'], 'the HR basics not loaded yet: only what the card has');
  }
  const { staffContactProblem } = require('../lib/staffContact');
  assert.equal(staffContactProblem({ phone: '23456' })?.code, 'PHONE_INVALID');
  assert.equal(staffContactProblem({ email: 'shahinda@example.com' })?.code, 'EMAIL_PLACEHOLDER');
  assert.equal(staffContactProblem({ phone: '01019386248', email: 'staff@mahadnafsy.com' }), null);
  // A bad value already on the record is not a new one: the record can still be saved while someone corrects it.
  assert.equal(staffContactProblem({ phone: '23456', email: 'x@example.com' }, { phone: '23456', email: 'x@example.com' }), null);
  for (const rel of ['api/routes/staff.js', 'api/routes/hr/employees.js']) assert.match(read(rel), /staffContactProblem\(/, rel);
});
