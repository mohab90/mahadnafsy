'use strict';

// «تكملة» (3 Dec 2026, the owner): a Dokki round goes on to the next course of its path with the clients chosen; the old one is finished.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./support/repo');

function load() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'daqqi', 'ContinueRoundModal.tsx')],
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', jsx: 'automatic',
    nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

const course = id => ({ id, title: id });
const bundles = [
  { id: 'p1', title: 'مسار ١', courses: [course('mental'), course('family'), course('child')] },
  { id: 'p2', title: 'مسار ٢', courses: [course('mental'), course('addiction')] },
];

test('the next course is the one after it in the chosen path', { skip: !load() }, () => {
  const { nextCoursesInPath } = load();
  assert.deepEqual(nextCoursesInPath(bundles, 'mental').map(c => c.id), ['family', 'child']);
  assert.deepEqual(nextCoursesInPath(bundles, 'mental', 'p2').map(c => c.id), ['addiction']);
  assert.deepEqual(nextCoursesInPath(bundles, 'child'), []);
  assert.deepEqual(nextCoursesInPath(bundles, 'none'), []);
});

test('the new round starts on the round\u2019s next weekly slot', { skip: !load() }, () => {
  const { nextSlotAfterToday } = load();
  assert.equal(nextSlotAfterToday('2026-09-22', '2026-10-13'), '2026-10-20', 'a session today: the next week');
  assert.equal(nextSlotAfterToday('2026-09-22', '2026-10-14'), '2026-10-20');
  assert.equal(nextSlotAfterToday('2026-12-01', '2026-11-20'), '2026-12-01', 'not started yet: its own start');
});

test('the row offers it to who can finish a round, and the modal finishes the old one after making the new', () => {
  const row = fs.readFileSync(path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'daqqi', 'DaqqiRoundRow.tsx'), 'utf8');
  assert.match(row, /canChangeStatus && status === 'active' && nextCoursesInPath\(bundles, round\.courseId, coursePath\)\.length > 0/);
  const modal = fs.readFileSync(path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'daqqi', 'ContinueRoundModal.tsx'), 'utf8');
  assert.ok(modal.indexOf('await addRound(fresh)') < modal.indexOf('await updateRound(finished)'));
  assert.match(modal, /status: 'finished' as const/);
});
