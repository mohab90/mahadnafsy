'use strict';

// «جدول الدقي»: next to «إخفاء المنتهية», a button that shows the NEW rounds only —
// a round not started yet, or with at most its first two lectures held (24 Nov 2026).
// The flag comes from the server; the button counts it and is remembered like the filters.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { roundFigures } = require('../lib/daqqiLecture');
const { ROOT } = require('./support/repo');

const row = (start, extra = {}) => ({ status: 'ACTIVE', start_date: start, current_lecture: 1, postponed_weeks_json: '[]', ...extra });
const TODAY = '2026-10-13'; // a Tuesday

test('new = not started, or at most two lectures held', () => {
  assert.equal(roundFigures(row('2026-10-20', { status: 'NEW' }), TODAY).isNew, true, 'starts next week');
  assert.equal(roundFigures(row('2026-10-13'), TODAY).isNew, true, 'its first lecture today');
  assert.equal(roundFigures(row('2026-10-06'), TODAY).isNew, true, 'two held');
  assert.equal(roundFigures(row('2026-09-29'), TODAY).isNew, false, 'three held');
});

test('a postponed week does not make a round old', () => {
  // Sessions 29/9, 6/10, 13/10 — the week of 6/10 postponed: two held, still new.
  const figures = roundFigures(row('2026-09-29', { postponed_weeks_json: '["2026-10-05"]' }), TODAY);
  const { lecture, heldLectures, postponedLectures, postponedCount, isNew } = figures;
  assert.deepEqual({ lecture, heldLectures, postponedLectures, postponedCount, isNew }, { lecture: 2, heldLectures: 2, postponedLectures: 1, postponedCount: 1, isNew: true });
});

test('a finished or cancelled round is never new', () => {
  assert.equal(roundFigures(row('2026-10-13', { status: 'FINISHED', current_lecture: 1 }), TODAY).isNew, false);
  assert.equal(roundFigures(row('2026-10-20', { status: 'CANCELLED' }), TODAY).isNew, false);
});

test('the schedule route sends the flag, the button reads it and is remembered', () => {
  const route = fs.readFileSync(path.join(ROOT, 'api', 'routes', 'daqqi-rounds.js'), 'utf8');
  assert.match(route, /const result = rounds\.map\(r => \(\{ \.\.\.roundFigures\(r, today\),/);
  const tab = fs.readFileSync(path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'DaqqiScheduleTab.tsx'), 'utf8');
  assert.match(tab, /الجديدة بس \(\$\{daqqiRounds\.filter\(roundIsNew\)\.length\}\)/);
  assert.match(tab, /\(!daqqiOnlyNew \|\| roundIsNew\(r\)\)/);
  const filters = fs.readFileSync(path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'daqqi', 'useDaqqiViewFilters.ts'), 'utf8');
  assert.match(filters, /useRememberedState\('dokki\.onlyNew', false\)/);
});

function adminUtils() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'daqqi', 'daqqiScheduleUtils.ts')],
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent',
    nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

test('the admin takes the server flag, and counts the same for a row without it', { skip: !adminUtils() }, () => {
  const { roundIsNew } = adminUtils();
  assert.equal(roundIsNew({ startDate: '2020-01-01', postponedWeeks: [], status: 'active', isNew: true }), true, 'the server decides');
  assert.equal(roundIsNew({ startDate: '2020-01-01', postponedWeeks: [], status: 'active' }), false, 'years in');
  assert.equal(roundIsNew({ startDate: '2099-01-01', postponedWeeks: [], status: 'new' }), true, 'not started');
  assert.equal(roundIsNew({ startDate: '2099-01-01', postponedWeeks: [], status: 'finished' }), false);
});
