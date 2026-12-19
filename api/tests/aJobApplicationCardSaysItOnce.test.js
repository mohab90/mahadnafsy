'use strict';
// «طلبات انضمام الموظفين» cards (admin join-us/ApplicationCard.tsx), after the live test of 17 Dec 2026: the posting's title was printed
// twice («تيلي سيلز طنطا · تيلي سيلز طنطا»), because the staff page fills the specialty with it; and an application sent with
// «مش لاقي وظيفتي، سجّلني في قاعدة المتقدمين» says plainly that it is for the talent pool, not a posting.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
let esbuild = null;
try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { /* not installed */ }

function loadAdmin(rel) {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, rel)], bundle: true, write: false, format: 'cjs', platform: 'node',
    logLevel: 'silent', jsx: 'automatic', nodePaths: [path.join(ROOT, 'admin', 'node_modules')],
    define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

test('the card says the posting once, and a talent-pool application says what it is', { skip: !esbuild && 'esbuild not installed' }, () => {
  const card = loadAdmin('admin/pages/dashboard/tabs/join-us/ApplicationCard.tsx');
  const server = require('../lib/joinApplication');
  assert.equal(card.GENERAL_POOL_SPECIALTY, server.GENERAL_POOL_SPECIALTY, 'the admin reads the words the server writes');

  assert.deepEqual(card.applicationHeadline({ specialty: 'تيلي سيلز طنطا', jobId: 'job-1', jobTitle: 'تيلي سيلز طنطا' }),
    { specialty: '', job: 'تيلي سيلز طنطا' });
  assert.deepEqual(card.applicationHeadline({ specialty: 'محاسب', jobId: 'job-1', jobTitle: 'تيلي سيلز طنطا' }),
    { specialty: 'محاسب', job: 'تيلي سيلز طنطا' });
  // «مش لاقي وظيفتي» with nothing typed: the pool, said once.
  assert.deepEqual(card.applicationHeadline({ specialty: server.GENERAL_POOL_SPECIALTY, jobId: 'talent-tenant-default' }),
    { specialty: '', job: card.GENERAL_POOL_LABEL });
  // … and with the job they look for typed: that, and the pool.
  assert.deepEqual(card.applicationHeadline({ specialty: 'مصمم جرافيك', jobId: 'talent-tenant-default' }),
    { specialty: 'مصمم جرافيك', job: card.GENERAL_POOL_LABEL });
  assert.match(card.GENERAL_POOL_LABEL, /قاعدة المتقدمين/);
});
