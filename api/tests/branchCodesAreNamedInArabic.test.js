'use strict';
/**
 * 16 Nov 2026 full test: «DAQQI / ONLINE_EGYPT / TAGAMOA» in the client base's branch column, «ONLINE_EGYPT: 52» in the branch statistics and «فرع: ONLINE_EGYPT» in an accountant's
 * payments note. One function names a branch for whatever spelling the data carries (admin/constants/branches.ts).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
let rule = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'admin', 'constants', 'branches.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  rule = module_.exports;
} catch { /* no esbuild here: skipped */ }
const skip = !rule && 'esbuild is not installed';

test('every spelling of a branch is named in Arabic', { skip }, () => {
  for (const raw of ['DAQQI', 'daqqi', 'branch-daqqi', 'Branch_Daqqi', 'ONLINE_EGYPT', 'online-egypt', 'branch-online-egypt', 'TAGAMOA', 'ONLINE_SAUDI', 'ONLINE_ABROAD']) {
    const name = rule.branchNameAr(raw);
    assert.match(name, /[ء-ي]/, `${raw} → ${name}`);
    assert.doesNotMatch(name, /[A-Za-z_]/, `${raw} → ${name}`);
  }
});

test('a name somebody typed stays as it is, and nothing is a dash', { skip }, () => {
  assert.equal(rule.branchNameAr('فرع المعادي'), 'فرع المعادي');
  assert.equal(rule.branchNameAr(''), '—');
  assert.equal(rule.branchNameAr(null, 'غير محدد'), 'غير محدد');
});

test('a note quoting the codes is written in names', { skip }, () => {
  assert.equal(rule.withoutBranchCodes('qa-op 161101 | فرع: ONLINE_EGYPT'), `qa-op 161101 | فرع: ${rule.branchNameAr('ONLINE_EGYPT')}`);
  assert.equal(rule.withoutBranchCodes('بدون كود'), 'بدون كود');
  assert.equal(rule.withoutBranchCodes(null), '');
});
