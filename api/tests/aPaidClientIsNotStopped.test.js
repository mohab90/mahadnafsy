'use strict';
/**
 * 17 Nov 2026 (Daqqi): the client's file said «● متوقف» for a client who had paid and was seated in a round. The profile opened through /client/<code> gets `clientStatus`
 * and no `status`, and the badge asked for `status === 'active'`. A client is stopped only when the record says so.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let standing = null;
try {
  const esbuild = require(path.join(__dirname, '..', '..', 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', '..', 'admin', 'pages', 'unified-client', 'constants.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  standing = module_.exports.clientStanding;
} catch { /* no esbuild here: skipped */ }
const skip = !standing && 'esbuild is not installed';

test('a client the record does not stop is active, whichever field carries it', { skip }, () => {
  assert.deepEqual(standing({ clientStatus: 'active' }), { active: true, label: 'مشترك نشط' });
  assert.equal(standing({}).active, true);
  assert.equal(standing({ status: 'active' }).active, true);
  assert.equal(standing({ status: 'active_paid' }).active, true);
  assert.equal(standing({ clientStatus: 'old_local' }).active, true);
});

test('a client the record stops is named for why', { skip }, () => {
  assert.equal(standing({ clientStatus: 'paused' }).label, 'متوقف');
  assert.equal(standing({ clientStatus: 'finished' }).label, 'منتهي');
  assert.equal(standing({ status: 'refunded' }).label, 'مسترد');
  assert.equal(standing({ isActive: false }).active, false);
});

test('the stop/start button wins over the lifecycle field it does not write', { skip }, () => {
  assert.equal(standing({ status: 'active', clientStatus: 'paused' }).active, true, 'restarted by hand');
  assert.equal(standing({ status: 'paused', clientStatus: 'active' }).label, 'متوقف', 'stopped by hand');
});

test('a client saved with no course and no payment is not «مشترك نشط» (7 Dec 2026)', { skip }, () => {
  assert.deepEqual(standing({ clientStatus: 'active', enrolledCourseIds: [], paymentHistory: [] }), { active: true, label: 'مسجّل بدون اشتراك' });
  assert.equal(standing({ enrolledCourseIds: ['c1'] }).label, 'مشترك نشط');
  assert.equal(standing({ enrolledCourseIds: [], paymentHistory: [{}] }).label, 'مشترك نشط', 'a payment waiting for its course');
  assert.equal(standing({ enrolledCourseIds: [], clientStatus: 'paused' }).label, 'متوقف');
});
