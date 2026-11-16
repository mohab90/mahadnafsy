'use strict';

// 17 Nov 2026, the owner: the department report pages (sales, online, customer service, Dokki, Tagamoa) take the management page's period buttons, so a button means the same
// days everywhere. admin/pages/dashboard/tabs/management/rangeDates.ts is run (bundled) against the server's own resolveRange for each button, on several «today»s.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT } = require('./support/repo');
const { resolveRange } = require('../lib/managementHub');

function loadRangeDates() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin/pages/dashboard/tabs/management/rangeDates.ts')], bundle: true, write: false, format: 'cjs', platform: 'node',
    logLevel: 'silent', nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports.rangeDates;
}

test('every period button on a department page is the same days the management page asks the server for', () => {
  const rangeDates = loadRangeDates();
  if (!rangeDates) return;
  for (const today of ['2026-11-16', '2026-12-01', '2027-01-05', '2026-03-01']) {
    for (const range of ['today', 'yesterday', 'week', '15', 'month']) {
      const server = resolveRange({ range }, today);
      assert.deepEqual(rangeDates({ range, from: '', to: '' }, today), { from: server.from, to: server.to }, `${range} on ${today}`);
    }
    const custom = resolveRange({ range: 'custom', from: '2026-10-03', to: '2026-10-20' }, today);
    assert.deepEqual(rangeDates({ range: 'custom', from: '2026-10-03', to: '2026-10-20' }, today), { from: custom.from, to: custom.to });
  }
});
