'use strict';

// 18 Dec 2026 live test, «مدخل إلى علم النفس الإيجابي» at Dokki: the dashboard said 3,800, the plan 3,700, and the payment dialog's «سعر الموقع» 4,800 list
// (4,320 cash / 4,560 instalments); the new subscriber form showed no price until after the save.
//   - 3,800 is the course's Egyptian price, 4,800 its non-Egyptian residents' price (the Egypt site's two prices, lib/egyptianPricing.js): the desk's «سعر الموقع» asked
//     with no audience and got the non-Egyptian one. It now asks for its client's (audience=foreign only for a non-Egyptian resident) and says whose it is.
//   - 3,700 is the plan: what was left after the 100 booking; the plans panel says so beside the course's whole price.
//   - «مشترك جديد» shows the price the save books at, from the rule the save sends (admin/lib/newSubscriberPrice.ts).
// And a certificate's Arabic and English names carry a separator («تجربة كلود الأولTEST QA Claude One»).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

function load(file) {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, file)], bundle: true, write: false, format: 'cjs', platform: 'node',
    logLevel: 'silent', nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

test('the desk\'s «سعر الموقع» is quoted for its client\'s audience and says whose it is', () => {
  const route = read('api/routes/public-pricing.js');
  assert.match(route, /const egyptian = String\(req\.query\.audience \|\| 'egyptian'\)\.toLowerCase\(\) !== 'foreign';/);
  assert.match(route, /resolveEffectivePrice\(pool, \{ type, itemId, currency, tenantId, payMode: mode, context, egyptian \}\)/);
  assert.match(read('admin/lib/useSitePrice.ts'), /&audience=\$\{audience\}/);
  assert.match(read('admin/components/payment-modal/usePaymentModalModel.tsx'), /useSitePrice\(d\.paymentType === 'course' \? d\.courseId : '', d\.currency, siteAudience\)/);
  assert.match(read('admin/components/PaymentModal.tsx'), /لغير المصريين المقيمين في مصر/);
});

test('«مشترك جديد» shows the price the save books at, by the rule the save sends', t => {
  const lib = load('admin/lib/newSubscriberPrice.ts');
  if (!lib) return t.skip('admin dependencies not installed');
  const course = { price: { EGP: 3800, SAR: 0, USD: 0 } };
  assert.deepEqual(lib.newSubscriberPrice(course, 'EGP', {}), { list: 3800, price: 3800, source: 'catalogue' });
  assert.deepEqual(lib.newSubscriberPrice(course, 'EGP', { discount: '10' }), { list: 3800, price: 3420, source: 'discount' });
  assert.deepEqual(lib.newSubscriberPrice(course, 'EGP', { customPrice: '3000' }), { list: 3800, price: 3000, source: 'custom' });
  assert.equal(lib.newSubscriberPrice(course, 'SAR', {}).source, 'none');
  assert.match(read('admin/pages/dashboard/tabs/NewSubscriberModal.tsx'), /data-testid="new-subscriber-price"/);
  assert.match(read('admin/pages/dashboard/tabs/online-clients-sections/useNewClientForm.ts'), /newSubscriberPrice\(item, d\.currency, first\)/);
});

test('a certificate\'s two names are separated in the text itself', () => {
  assert.match(read('admin/pages/dashboard/tabs/cert-requests/CertRequestCard.tsx'), /\{row\.nameEn && <span className="text-gray-300"> · <\/span>\}/);
  assert.match(read('admin/pages/unified-client/UnifiedClientCertificatesPanel.tsx'), /<span className="text-gray-300"> · <\/span><span dir="ltr"/);
});
