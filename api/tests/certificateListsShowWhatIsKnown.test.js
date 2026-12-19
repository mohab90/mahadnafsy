'use strict';

// 18 Dec 2026 live test, the certificates and extra requests lists:
//   - a client whose nationality was never set read «غير مصري مقيم في مصر»: an unset one now says it is not set;
//   - every client's full national ID showed in the list to everyone: a list shows its last four, the whole on a press for the certificate managers;
//   - a book or card bought with no item named read «—» with the item only in the note: the note's first part (where the desk writes it) names it;
//   - a client who paid 200 ر.س read «أونلاين محلي (مصر)»: the market follows the money's currency.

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
    entryPoints: [path.join(ROOT, file)], bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic',
    logLevel: 'silent', nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
    external: ['react', 'react-dom', 'lucide-react', 'react-router-dom'],
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, id => require(path.join(ROOT, 'admin', 'node_modules', id)));
  return module.exports;
}

test('an unset nationality says so', () => {
  const panel = read('admin/pages/unified-client/UnifiedClientCertificatesPanel.tsx');
  assert.match(panel, /return 'الجنسية: غير محدد';/);
  const card = read('admin/pages/dashboard/tabs/cert-requests/CertRequestCard.tsx');
  assert.match(card, /row\.nationality \? NATIONALITIES\[row\.nationality\] \|\| row\.nationality : 'الجنسية غير محددة'/);
});

test('a list shows an ID\'s last four; the managers may reveal it', t => {
  const lib = load('admin/components/MaskedId.tsx');
  if (!lib) return t.skip('admin dependencies not installed');
  assert.equal(lib.idTail('29901011234567'), '••••4567');
  assert.equal(lib.idTail('AB12'), 'AB12');
  assert.equal(lib.idTail(''), '');
  assert.match(read('admin/pages/dashboard/tabs/cert-requests/CertRequestCard.tsx'), /<MaskedId value=\{row\.idNumber\} canReveal=\{canManage\} \/>/);
  assert.match(read('admin/pages/unified-client/UnifiedClientCertificatesPanel.tsx'), /<MaskedId value=\{request\.idNumber\} canReveal=\{canDeleteRequests\} \/>/);
});

test('an extra request with no item named takes it from the note; the market follows the currency', t => {
  const { titleOfNote } = require('../lib/extraRequestTitle');
  assert.equal(titleOfNote('كارنيه العضوية | مسار تعليمي: x'), 'كارنيه العضوية');
  assert.equal(titleOfNote(''), null);
  assert.equal(titleOfNote(null), null);
  assert.match(read('api/routes/extra-requests.js'), /title: row\.item_label \|\| row\.item_title \|\| titleOfNote\(row\.note\)/);
  const lib = load('admin/pages/dashboard/tabs/ExtraRequestsPanel.tsx');
  if (!lib) return t.skip('admin dependencies not installed');
  assert.equal(lib.extraBranchLabel({ branch: 'ONLINE_EGYPT', currency: 'SAR' }), 'أونلاين سعودي');
  assert.equal(lib.extraBranchLabel({ branch: 'ONLINE_EGYPT', currency: 'USD' }), 'أونلاين دولي');
  assert.equal(lib.extraBranchLabel({ branch: 'DAQQI', currency: 'EGP' }), 'فرع الدقي');
  assert.equal(lib.extraBranchLabel({ branch: 'ONLINE_EGYPT', currency: 'EGP' }), 'أونلاين محلي (مصر)');
});
