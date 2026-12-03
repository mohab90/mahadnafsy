'use strict';
// 3 Dec 2026, the owner: «ليه بيظهر اسم الكورس بالشكل دا b-1774353052042 … عالج المشكله دي في اي مكان علي السيستم». A diploma (a bundle) was looked up among the courses
// only, and the screen fell back to its id. admin/lib/itemTitle.ts names it from the bundles too, and never shows an id; every screen that named an item that way uses it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./support/repo');

test('a diploma\'s id, bare or «bundle:», is its name; a course its Arabic name; an unknown id or an id stored as a name reads «—»', () => {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin/lib/itemTitle.ts')], bundle: true, write: false, format: 'cjs', platform: 'node',
    logLevel: 'silent', nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  const { itemTitle, setItemCatalog } = module.exports;
  setItemCatalog([{ id: 'c-1', title: 'Speech', titleAr: 'التخاطب' }], [{ id: 'b-1774353052042', title: 'المعالج النفسي المحترف' }]);
  assert.equal(itemTitle('b-1774353052042'), 'المعالج النفسي المحترف');
  assert.equal(itemTitle('bundle:b-1774353052042'), 'المعالج النفسي المحترف');
  assert.equal(itemTitle('b-1774353052042', null, [{ id: 'c-1', title: 'Speech' }]), 'المعالج النفسي المحترف', 'a screen given only the courses still names a diploma');
  assert.equal(itemTitle('c-1'), 'التخاطب');
  assert.equal(itemTitle('b-999', 'دبلومة قديمة'), 'دبلومة قديمة');
  assert.equal(itemTitle('b-999', 'b-1774278595776'), '—');
  assert.equal(itemTitle('b-999'), '—');
  assert.equal(itemTitle(''), '');
});

test('no admin screen falls back to showing a course or bundle id as its name', () => {
  const files = [];
  const walk = dir => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full); else if (/\.tsx?$/.test(entry.name)) files.push(full);
  } };
  walk(path.join(ROOT, 'admin'));
  const fallback = /title[A-Za-z]*\)?\s*(\|\||\?\?)\s*[A-Za-z_.?]*(course|bundle|item)_?[iI][dD]\b/;
  const offenders = files.filter(file => !file.endsWith('itemTitle.ts')).flatMap(file => fs.readFileSync(file, 'utf8').split('\n')
    .map((line, index) => (fallback.test(line) ? `${path.relative(ROOT, file)}:${index + 1}` : null)).filter(Boolean));
  assert.deepEqual(offenders, []);
});
