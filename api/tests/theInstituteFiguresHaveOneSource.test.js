'use strict';
// 7 Dec 2026, the owner: «لما بحاول اعدل ارقام الشركة يعني كام خريج والشركة خبرتها كام سنه في حاجات استاتيك مش بتتغير … مصدر واحد لكل البيانات». Live, the owner had
// typed 35K graduates in five keys and 12 years, while the About header still said «12,000+ خريج» and «16 عاماً» from source. Every figure is now one key
// (shared/instituteFigures.ts), read by every page.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT, read } = require('./support/repo');

let lib = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'shared', 'instituteFigures.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  lib = module_.exports;
} catch { /* no esbuild here: skipped */ }
const skip = !lib && 'esbuild is not installed';

// The live content of 7 Dec 2026, as the owner had typed it.
const LIVE = {
  'home.hero.trustCount': '+35,000', 'home.stats.graduates': '35K', 'about.stats.graduates': '35K+', 'joinus.stats.students': '35K+',
  'home.stats.programs': '50+', 'about.stats.programs': '50+', 'home.stats.experts': '20+', 'about.stats.countries': '15+', 'about.stats.years': '12', 'home.stats.rating': '4.9',
};

test('the figures the owner typed before are read until the one key is saved, and the one key wins after', { skip }, () => {
  const now = new Date('2026-12-07T12:00:00Z');
  const before = lib.instituteFigures(LIVE, now);
  assert.deepEqual([before.graduates, before.graduatesLong, before.graduatesShort, before.years, before.foundedYear, before.countries, before.programs, before.experts],
    [35000, '35,000', '35K', 12, 2014, 15, 50, 20]);
  const after = lib.instituteFigures({ ...LIVE, 'institute.graduates': '40000', 'institute.years': '13' }, now);
  assert.deepEqual([after.graduatesLong, after.graduatesShort, after.years], ['40,000', '40K', 13]);
  assert.equal(lib.figureNumber('٣٥ ألف'), 35000);
  assert.equal(lib.figureNumber('12.5K'), 12500);
});

test('a text carries the figures as words in braces', { skip }, () => {
  const figures = lib.instituteFigures({ 'institute.graduates': '40000', 'institute.years': '13' }, new Date('2026-12-07T12:00:00Z'));
  assert.equal(lib.fillFigures('أكتر من {الخريجين} خريج من {سنة_التأسيس} ({السنين} سنة) {مش_رقم}', figures), 'أكتر من 40,000 خريج من 2013 (13 سنة) {مش_رقم}');
});

test('no page states a figure of its own any more', () => {
  const pages = ['client/components/home/HeroSection.tsx', 'client/pages/Home.tsx', 'client/pages/HomeClassic.tsx', 'client/pages/AboutUs.tsx', 'client/pages/Courses.tsx',
    'client/pages/JoinTeaching.tsx', 'admin/pages/JoinUs.tsx', 'shared/siteContentDefaults.ts'];
  for (const file of pages) {
    const source = read(file);
    assert.doesNotMatch(source, /12,000|10,000|12K|منذ 2010|15 دولة|about\.stats\.|joinus\.stats\.|home\.stats\.(graduates|programs|experts)'\]|trustCount'\]/, file);
  }
  const fields = read('admin/pages/dashboard/contentFields.ts');
  assert.doesNotMatch(fields, /'(about\.stats\.|joinus\.stats\.|home\.stats\.(graduates|programs|experts)'|home\.hero\.trustCount)/, 'the editor edits only the one key');
  for (const key of ['institute.graduates', 'institute.years', 'institute.countries', 'institute.programs', 'institute.experts']) assert.ok(fields.includes(`key: '${key}'`), key);
});
