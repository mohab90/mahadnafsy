'use strict';
// admin/pages/dashboard/tabs/inbox/inboxModel.ts, the real module: what counts as waiting, overdue (a ticket's own SLA, else a full day) and how a status is read.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const nm = path.join(ROOT, 'admin', 'node_modules');
let esbuild;
try { esbuild = require(path.join(nm, 'esbuild')); } catch { /* dependencies not installed */ }
const skip = !esbuild && 'admin dependencies not installed';

function load() {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'inbox', 'inboxModel.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', nodePaths: [nm],
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
const hoursAgo = hours => new Date(Date.now() - hours * 3600000).toISOString();

test('a status of any spelling becomes one of the four', { skip }, () => {
  const { mapStatus } = load();
  assert.equal(mapStatus('RESOLVED'), 'done');
  assert.equal(mapStatus('replied'), 'done');
  assert.equal(mapStatus('closed'), 'closed');
  assert.equal(mapStatus('in_progress'), 'pending');
  assert.equal(mapStatus('read'), 'pending');
  assert.equal(mapStatus(undefined), 'open');
  assert.equal(mapStatus('anything else'), 'open');
});

test('a website message is late after a day; a ticket is late when its own SLA says so; a finished one is never late', { skip }, () => {
  const { isOverdue, isWaiting, waitedFor } = load();
  assert.equal(isOverdue({ status: 'open', createdAt: hoursAgo(25) }), true);
  assert.equal(isOverdue({ status: 'open', createdAt: hoursAgo(5) }), false);
  assert.equal(isOverdue({ status: 'open', sla: 'overdue', createdAt: hoursAgo(1) }), true, 'the ticket\'s own SLA wins');
  assert.equal(isOverdue({ status: 'open', sla: 'ok', createdAt: hoursAgo(80) }), false, 'an SLA that is fine is not overridden by the clock');
  assert.equal(isOverdue({ status: 'done', createdAt: hoursAgo(500) }), false);
  assert.equal(isWaiting({ status: 'pending' }), true);
  assert.equal(isWaiting({ status: 'closed' }), false);
  assert.match(waitedFor({ createdAt: hoursAgo(0.05) }), /دلوقتي/, 'under five minutes');
  assert.match(waitedFor({ createdAt: hoursAgo(0.5) }), /30 دقيقة/, 'under an hour it says the minutes');
  assert.match(waitedFor({ createdAt: hoursAgo(5) }), /5 ساعة/);
  assert.match(waitedFor({ createdAt: hoursAgo(50) }), /2 يوم/);
});
