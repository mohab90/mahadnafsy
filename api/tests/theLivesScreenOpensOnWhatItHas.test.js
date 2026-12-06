'use strict';
/**
 * 6 Dec 2026 report, U11: «اللايفات» opened on «الجاية 0», empty, and every live brought from the owner's attendance sheet read 30/11 02:38 — the moment of the import,
 * not of the live. With none coming the screen opens on those that were, and a sheet's live says its day is not known.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { read, codeOnly } = require('./support/repo');

test('the screen opens on the past lives when none is coming, once', () => {
  const tab = codeOnly(read('admin/pages/dashboard/tabs/CsLivesTab.tsx'));
  assert.ok(tab.includes("if (!list.some(live => ['upcoming', 'live'].includes(live.status)) && list.some(live => live.status === 'ended')) setView('past');"));
  assert.ok(tab.includes('if (!openedOn.current) {'), 'only the first load picks the view, never a reload under someone who chose one');
});

test('a sheet\'s live is told by the mark the import tool writes, and its day is not shown', () => {
  const tab = codeOnly(read('admin/pages/dashboard/tabs/CsLivesTab.tsx'));
  const mark = tab.match(/startsWith\('([^']+)'\)/)[1];
  assert.ok(read('api/tools/import-live-attendance.cjs').includes(`'${mark}`), 'the screen looks for a mark the tool does not write');
  assert.ok(tab.includes('{fromSheet(live) ? <span'));
});
