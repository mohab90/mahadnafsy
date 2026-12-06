'use strict';
/**
 * 6 Dec 2026 review (L22): Dokki's books said «14274 مشترك — مفلترة على مشتركين الدقي» while Dokki has 4,660 — the banner drew the whole company's count. It is the
 * branch's own now, the server's per-branch count whatever the spelling of the branch.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

test('the branch books show the branch\'s clients, the main books everyone', t => {
  let r;
  try { r = renderAdmin('admin/pages/dashboard/tabs/FinancialTab.tsx', { automaticJsx: true, external: ['react-router-dom'] }); } catch (error) { if (!/Cannot find module/.test(String(error))) throw error; return t.skip('the admin dependencies are not installed'); }
  const { branchClients } = r.module;
  const stats = { total: 14274, byBranch: { DAQQI: 4600, daqqi: 60, ONLINE_EGYPT: 9000, '': 614 } };
  assert.equal(branchClients(stats, 'daqqi'), 4660);
  assert.equal(branchClients(stats, undefined), 14274);
  assert.equal(branchClients(null, 'daqqi'), undefined, 'a dash until the server answers');
  assert.equal(branchClients({ total: 5, byBranch: {} }, 'daqqi'), 0);
});
