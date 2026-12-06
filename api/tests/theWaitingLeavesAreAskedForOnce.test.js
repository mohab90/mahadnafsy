'use strict';
/**
 * 6 Dec 2026 report, U14: «الطلبات والإجازات» asked the server for the waiting leaves twice on every visit — its requests inbox and its leaves panel each fetched
 * /api/admin/hr/leaves?status=PENDING — and a leave decided in one panel stayed waiting in the other until the page was reopened.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { read, codeOnly } = require('./support/repo');
const esbuild = (() => { try { return require('../../admin/node_modules/esbuild'); } catch { return null; } })();

test('two askers of the same leaves list at once share one request', { skip: !esbuild && 'admin dependencies are not installed here' }, async () => {
  const calls = [];
  const out = await esbuild.build({
    entryPoints: [require.resolve('../../admin/pages/dashboard/tabs/hr-sections/leavesRequest.ts')], bundle: true, write: false, format: 'cjs', platform: 'node',
    plugins: [{ name: 'stub', setup(b) { b.onResolve({ filter: /mysqlapi$/ }, () => ({ path: 'stub', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const mysqlAdmin = { adminGet: (p) => { globalThis.__calls.push(p); return new Promise(r => setTimeout(() => r([p]), 5)); } };', loader: 'js' })); } }],
  });
  globalThis.__calls = calls;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  const { getLeaves } = module.exports;
  const [a, b, c] = await Promise.all([getLeaves('?status=PENDING'), getLeaves('?status=PENDING'), getLeaves('')]);
  assert.deepEqual(calls, ['/admin/hr/leaves?status=PENDING', '/admin/hr/leaves'], 'the same question went to the server twice');
  assert.equal(a, b);
  assert.deepEqual(c, ['/admin/hr/leaves']);
  await getLeaves('?status=PENDING');
  assert.equal(calls.length, 3, 'a later visit asks again — only requests on their way are shared');
});

test('both panels read through it and a change in either reloads both', () => {
  const inbox = codeOnly(read('admin/pages/dashboard/tabs/hr-sections/HrRequestsInbox.tsx'));
  const panel = codeOnly(read('admin/pages/dashboard/tabs/hr-sections/HrLeavesPanel.tsx'));
  const tab = codeOnly(read('admin/pages/dashboard/tabs/HrRequestsTab.tsx'));
  assert.ok(inbox.includes('getLeaves<LeaveRow[]>(scope)') && !inbox.includes('/api/admin/hr/leaves${scope}'));
  assert.ok(panel.includes('getLeaves<LeaveRecord[]>(') && !panel.includes("fetch(url, {"));
  assert.ok(tab.includes('version={version} onChanged={changed} />'));
  assert.equal(tab.split('onChanged={changed}').length - 1, 2, 'both panels listen to the one cue');
});
