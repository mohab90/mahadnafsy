'use strict';
// 6 Dec 2026, X1: the Dokki reception holds manage_subscribers for its own clients, and «فريق الأونلاين والتحصيل» opened on that — every online employee's clients
// and what they paid. A physical branch's desk is refused the summary, and is not offered the page; the online team and its manager still read it.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { install, run } = require('./_routeHarness');

const h = install();
const router = require('../routes/admin/stafflists');
after(() => setTimeout(() => process.exit(), 300).unref());

const staff = (role, extra = {}) => ({ id: `st-${role}`, role, name: role, permissions_json: JSON.stringify(['view_dashboard', 'view_subscribers', 'manage_subscribers']), ...extra });
const summary = as => run(router, 'GET', '/api/admin/online-team-summary', { as, query: { range: 'month' }, harness: h });

test('a branch desk is refused the online team summary', async () => {
  h.state.answer = () => [];
  for (const role of ['RECEPTION_DAQQI', 'DAQQI_MANAGER', 'RECEPTION_TAGAMOA']) {
    h.calls.length = 0;
    const res = await summary(staff(role));
    assert.equal(res.status, 403, role);
    assert.equal(res.body.code, 'ONLINE_TEAM_NOT_FOR_BRANCH');
    assert.equal(h.calls.filter(call => /FROM payments|FROM subscribers/.test(call.sql)).length, 0, `${role}: no client or payment read`);
  }
});

test('the online team and its manager still pass the gate', async () => {
  h.state.answer = () => [];
  for (const role of ['COLLECTION', 'ONLINE_MANAGER']) {
    const res = await summary(staff(role));
    assert.notEqual(res.body?.code, 'ONLINE_TEAM_NOT_FOR_BRANCH', role);
  }
});

test('the panel does not offer the page to a branch desk', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../admin/lib/access.ts'), 'utf8');
  assert.ok(source.includes("if (tab === 'online_hub' && viewer.dataScope.startsWith('branch:')) return false;"));
});
