'use strict';
// The pure rules of the column-width mechanism of the staff panel (admin/lib/tableLayoutModel.ts), bundled and run: naming of tables and
// columns, clamping, the direction of a drag, and that nothing it produces is something the server (lib/tableLayouts.js) refuses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..', '..');
let model = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin/lib/tableLayoutModel.ts')],
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', absWorkingDir: ROOT,
    nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  model = module_.exports;
} catch (error) { if (!fs.existsSync(path.join(ROOT, 'admin', 'node_modules', 'esbuild'))) model = null; else throw error; }
const skip = !model && 'esbuild is not installed in admin/';
const server = require('../lib/tableLayouts');

test('a width is a whole number between the bounds the server keeps', { skip }, () => {
  assert.equal(model.MIN_COLUMN_WIDTH, server.MIN_WIDTH);
  assert.equal(model.MAX_COLUMN_WIDTH, server.MAX_WIDTH);
  assert.equal(model.clampWidth(10), 40);
  assert.equal(model.clampWidth(5000), 800);
  assert.equal(model.clampWidth(120.6), 121);
  assert.equal(model.clampWidth(NaN), 40);
});

test('a column is named by its header text, by its place when it has none, and a repeat is told apart', { skip }, () => {
  assert.deepEqual(model.columnKeys(['الاسم', 'السعر (ج.م)', '', 'الاسم', '  الحالة   الآن ']),
    ['الاسم', 'السعر_ج.م', '2', 'الاسم#3', 'الحالة_الآن']);
  for (const key of model.columnKeys(['a/b', '%', 'x'.repeat(200), '💰', 'مهم!'])) {
    assert.ok(server.validKey(key), `${key} must be a key the server accepts`);
  }
});

test('a table is named by its screen when it says so, else by the tab and its place', { skip }, () => {
  assert.equal(model.tableIdFor('daqqi-schedule', 'daqqi', 3), 'daqqi-schedule');
  assert.equal(model.tableIdFor(null, 'leads', 1), 'leads:1');
  assert.equal(model.tableIdFor('', 'online clients', 0), 'online_clients:0');
  assert.ok(server.validKey(model.tableIdFor('x y z', 't', 0)));
});

test('saved widths are matched to columns by key, and columns without one stay free', { skip }, () => {
  assert.deepEqual(model.widthsFor(['a', 'b', 'c'], { b: 200, z: 90 }), [null, 200, null]);
  assert.equal(model.widthsFor(['a'], { z: 90 }), null, 'nothing matches: nothing to apply');
  assert.equal(model.widthsFor(['a'], undefined), null);
  assert.deepEqual(model.widthsFor(['a'], { a: 9000 }), [800], 'a stored width is clamped, never trusted');
});

test('dragging the end edge widens a column to the left in a right-to-left table and to the right in a left-to-right one', { skip }, () => {
  assert.equal(model.draggedWidth(200, 500, 450, true), 250);
  assert.equal(model.draggedWidth(200, 500, 550, true), 150);
  assert.equal(model.draggedWidth(200, 500, 550, false), 250);
  assert.equal(model.draggedWidth(200, 500, 0, false), 40, 'never thinner than the minimum');
  assert.equal(model.draggedWidth(200, 500, 99999, false), 800);
});

test('what is saved holds every column and is accepted by the server; what is read back drops the junk', { skip }, () => {
  const keys = model.columnKeys(['الاسم', 'الدورة']);
  const columns = model.columnsOf(keys, [10, 300.4]);
  assert.deepEqual(columns, { 'الاسم': 40, 'الدورة': 300 });
  assert.deepEqual(server.parseColumns(columns), columns);
  assert.deepEqual(model.readLayouts({ a: { x: 100, y: 'wide', z: 5 }, b: [], c: null }), { a: { x: 100 } });
  assert.deepEqual(model.readLayouts(null), {});
  assert.deepEqual(model.readLayouts([1]), {});
});

test('the editing control is a small ruler: its words are the tooltip and the accessible name, and it has no text of its own', { skip }, () => {
  const idle = model.toggleFace(false);
  assert.equal(idle.title, 'تعديل مقاسات الأعمدة');
  assert.equal(idle.ariaLabel, idle.title);
  assert.equal(idle.text, '');
  const editing = model.toggleFace(true);
  assert.equal(editing.title, 'إنهاء تعديل المقاسات');
  assert.equal(editing.active, true);
  assert.ok(model.RULER_ICON_PATHS.length >= 5 && model.RULER_ICON_PATHS.every(d => /^[Mm]/.test(d)), 'lucide Ruler paths');
});

test('the ruler drawn here is the one lucide-react ships', { skip }, () => {
  const file = path.join(ROOT, 'admin', 'node_modules', 'lucide-react', 'dist', 'esm', 'icons', 'ruler.js');
  if (!fs.existsSync(file)) return;
  const shipped = [...fs.readFileSync(file, 'utf8').matchAll(/d:\s*"([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(model.RULER_ICON_PATHS, shipped);
});
