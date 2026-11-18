'use strict';
/**
 * The dashboard frame's model hook (admin/pages/dashboard/shell/useDashboardModel.tsx) carried the presence heartbeat and the bell's follow-up count inline.
 * They are hooks of their own now; their first render is pinned (no count before the server answers, a heartbeat that draws nothing).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const output = (r, hook, args) => {
  const probe = () => r.React.createElement('i', { 'data-out': JSON.stringify({ value: hook(...args) ?? null }) });
  return JSON.parse(r.markup(r.React.createElement(probe)).match(/data-out="([^"]*)"/)[1].replace(/&quot;/g, '"')).value;
};

test('the follow-up count is empty until the server answers, whether the employee may see leads or not', t => {
  const r = renderAdmin('admin/pages/dashboard/shell/useDueFollowups.ts');
  if (!r) return t.skip('admin dependencies are not installed here');
  assert.equal(output(r, r.module.useDueFollowups, [true]), null);
  assert.equal(output(r, r.module.useDueFollowups, [false]), null);
});

test('the presence heartbeat draws nothing and sends nothing on a first render', t => {
  const r = renderAdmin('admin/pages/dashboard/shell/useScreenPresence.ts');
  if (!r) return t.skip('admin dependencies are not installed here');
  assert.equal(output(r, r.module.useScreenPresence, ['overview', true]), null);
});
