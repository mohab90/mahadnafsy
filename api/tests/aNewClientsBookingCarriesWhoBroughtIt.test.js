'use strict';

// 2 Dec 2026 live test: a new client's first payment, booked from «عميل جديد», was the owner's — the dialog's answer to «الدفعة دي جت عن طريق مين؟» was
// never sent (admin/lib/createClientWithPayment.ts). It goes now the way saveSubscriberPayment sends it (admin/lib/api/paymentsApi.ts), on the booking and on
// every item booked with it.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { ROOT } = require('./support/repo');

function load() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const calls = [];
  const stub = {
    name: 'stub-api',
    setup(build) {
      build.onResolve({ filter: /^\.\/mysqlapi$/ }, () => ({ path: 'mysqlapi', namespace: 'stub' }));
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        contents: `const calls = globalThis.__calls;
          export const mysqlAdmin = {
            adminPost: async (url, body) => { calls.push({ url, body }); return { ok: true, subscriberId: 's-new' }; },
            saveSubscriberPayment: async (id, payment) => { calls.push({ url: 'extra', id, payment }); return { ok: true }; },
          };`,
        loader: 'js',
      }));
    },
  };
  return { esbuild, stub, calls };
}

test('the staff named in the dialog goes with a new client\'s booking and with what is booked beside it', async (t) => {
  const env = load();
  if (!env) return t.skip('admin packages not installed');
  const built = await env.esbuild.build({
    stdin: {
      contents: `export { createClientWithPayment } from './lib/createClientWithPayment'; export { attributeNextPayment } from './lib/paymentAttribution';`,
      resolveDir: path.join(ROOT, 'admin'), loader: 'ts',
    },
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent',
    nodePaths: [path.join(ROOT, 'admin', 'node_modules')],
    define: { 'import.meta.env': '{}' },
    plugins: [env.stub],
    external: ['react', 'react-dom'],
  });
  globalThis.__calls = env.calls;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(module, module.exports, require);
  const { createClientWithPayment, attributeNextPayment } = module.exports;

  attributeNextPayment('staff-seller-1');
  await createClientWithPayment({
    name: 'عميل', phone: '01000000000', amount: 500, currency: 'EGP', paymentType: 'course', courseId: 'c1', paymentMethod: 'cash', bookingType: 'installment',
    extraItems: [{ type: 'carnet', amount: 100, label: 'كارنيه' }],
  }, { branch: 'online', source: 'test' });
  const booking = env.calls.find(call => call.url === '/admin/subscriber-payments');
  assert.equal(booking.body.payment.staffId, 'staff-seller-1');
  const extra = env.calls.find(call => call.url === 'extra');
  assert.equal(extra.payment.staffId, 'staff-seller-1');

  // Read once: the next booking, with no answer, carries none.
  env.calls.length = 0;
  await createClientWithPayment({ name: 'عميل', phone: '01000000001', amount: 500, currency: 'EGP', paymentType: 'course', courseId: 'c1', paymentMethod: 'cash' },
    { branch: 'online', source: 'test' });
  assert.equal(env.calls[0].body.payment.staffId, undefined);
});
