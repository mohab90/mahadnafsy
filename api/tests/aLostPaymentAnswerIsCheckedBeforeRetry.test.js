'use strict';
/**
 * «مفيش اتصال بالسيرفر» on adding a payment or a booking (owner, 8 Dec 2026). The API restarts for a few seconds on a release or when its memory runs over, and
 * the desk was told «الدفعة لم تُسجَّل» whether it was saved or not. Now a lost answer is checked by the payment's own id before anything is said or sent again.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { read } = require('./support/repo');

const ROOT = path.join(__dirname, '..', '..');
let lib = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'admin', 'lib', 'api', 'savePaymentOnce.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  lib = module_.exports;
} catch { /* no esbuild here: skipped */ }
const skip = !lib && 'esbuild is not installed';
const now = { wait: async () => {} };
const restarting = () => Object.assign(new Error('HTTP 502'), { status: 502 });

test('a payment saved before the answer was lost is reported saved, and not sent again', { skip }, async () => {
  const sent = [];
  const answer = await lib.saveOnce({ amount: 500 }, async body => { sent.push(body.id); throw new TypeError('Failed to fetch'); },
    async id => ({ exists: true, subscriberId: 'sub-1', status: 'paid', id }), now);
  assert.equal(sent.length, 1);
  assert.equal(answer.recovered, true);
  assert.equal(answer.id, sent[0]);
  assert.equal(answer.subscriberId, 'sub-1');
});

test('a payment not saved is sent once more with the same id, after the server answers', { skip }, async () => {
  const sent = [];
  let asked = 0;
  const answer = await lib.saveOnce({ id: 'pay-1', amount: 500 }, async body => {
    sent.push(body.id);
    if (sent.length === 1) throw restarting();
    return { ok: true, id: body.id, subscriberId: 'sub-1', subscriberCreated: false, status: 'paid' };
  }, async () => { asked += 1; if (asked < 3) throw new TypeError('Failed to fetch'); return { exists: false }; }, now);
  assert.deepEqual(sent, ['pay-1', 'pay-1']);
  assert.equal(asked, 3, 'it waits for the server to come back');
  assert.equal(answer.ok, true);
});

test('a server that stays away says the payment is unconfirmed, never «not saved»', { skip }, async () => {
  await assert.rejects(lib.saveOnce({ id: 'pay-2' }, async () => { throw restarting(); }, async () => { throw new TypeError('Failed to fetch'); }, { ...now, tries: 3 }),
    error => error.code === 'PAYMENT_UNCONFIRMED' && /شوف المدفوعات/.test(error.message));
});

test('a refusal with a reason is the reason, not a check', { skip }, async () => {
  let asked = false;
  await assert.rejects(lib.saveOnce({ id: 'pay-3' }, async () => { throw Object.assign(new Error('رقم العملية مستخدم'), { status: 409 }); }, async () => { asked = true; return { exists: false }; }, now),
    /رقم العملية مستخدم/);
  assert.equal(asked, false);
});

test('every payment save goes through the check, and the server answers it by id', () => {
  const api = read('admin/lib/api/paymentsApi.ts');
  assert.equal((api.match(/saveOnce\(/g) || []).length, 3, 'saveSubscriberPayment, saveLeadPayment and saveReceipt (a whole receipt, 13 Dec 2026)');
  assert.match(read('api/routes/subscriber-payments.js'), /router\.get\('\/api\/admin\/payments\/:id\/saved', requireAuth, requireAdminOrStaff, requirePermission\('manage_payments'\)/);
});
