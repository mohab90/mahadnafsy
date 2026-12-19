'use strict';

// 18 Dec 2026 live test: on «الشهادات الخارجية» the tab said 203 while the status filter's «كل الحالات» said 315 (the server's counts also carry the payment
// states of the waiting requests, pay_*, and they were summed in); the heading read «0 طلب» and the filter «(0)» before the list loaded; and the client's side
// card counted 0 certificates while their certificates tab listed a request.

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

test('«كل الحالات» counts requests by status, not their payment states on top', t => {
  const model = load('admin/pages/dashboard/tabs/cert-requests/certRequestModel.ts');
  if (!model) return t.skip('admin dependencies not installed');
  assert.equal(model.statusTotal({ pending: 50, priced: 120, paid: 33, pay_partial: 80, pay_none: 32 }), 203);
  assert.equal(model.statusTotal({}), 0);
});

test('nothing reads 0 before the first answer', () => {
  const hook = read('admin/pages/dashboard/tabs/cert-requests/useCertRequests.ts');
  assert.match(hook, /const everything = loaded \? statusTotal\(serverCounts\) : null;/);
  const filters = read('admin/pages/dashboard/tabs/cert-requests/CertRequestFilters.tsx');
  assert.match(filters, /كل الحالات \(\{p\.everything \?\? '…'\}\)/);
  const desk = read('admin/pages/dashboard/tabs/cert-requests/ExternalCertificatesDesk.tsx');
  assert.match(desk, /desk\.loaded \? `\$\{paging\.total/);
});

test('the client\'s side card and certificates tab count the same', t => {
  const derived = load('admin/pages/unified-client/clientDerived.ts');
  if (!derived) return t.skip('admin dependencies not installed');
  assert.equal(derived.clientCertificateCount([], [{ status: 'priced' }]), 1, 'a waiting request counts');
  for (const file of ['admin/pages/unified-client/UnifiedClientSidebarCards.tsx', 'admin/pages/unified-client/UnifiedClientCertificatesPanel.tsx']) {
    assert.match(read(file), /clientCertificateCount\(certificates, extraRequests\)/, file);
  }
  assert.doesNotMatch(read('admin/pages/unified-client/UnifiedClientSidebarCards.tsx'), /extraRequests\.filter\(r => r\.status === 'issued'\)\.length/);
});
