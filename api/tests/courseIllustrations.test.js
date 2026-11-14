'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs, pick, hasPicture } = require('../tools/set-illustrations.cjs');

const ROOT = path.join(__dirname, '..', 'assets', 'illustrations');
const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'index.json'), 'utf8'));

test('every drawing in the index exists, is a small SVG and carries no text', () => {
  const all = [...index.courses, ...index.bundles];
  assert.ok(all.length >= 37);
  for (const entry of all) {
    const file = path.join(ROOT, entry.file);
    assert.ok(fs.existsSync(file), entry.file);
    const svg = fs.readFileSync(file, 'utf8');
    assert.ok(svg.startsWith('<svg '), entry.file);
    assert.ok(svg.length < 8000, `${entry.file} is ${svg.length} bytes`);
    assert.ok(!/<text[\s>]/i.test(svg), `${entry.file} draws text, and a server without the font prints boxes`);
    assert.ok(!/<script|onload=|href="http/i.test(svg), `${entry.file} must stay a plain drawing`);
  }
});

test('every course the public site lists today has its own drawing, and no two courses share one', () => {
  const slugs = ['mdkhl-alm-alnfs-alayjabya', 'nzra-amyqa-fa-altrbya', 'asasyat-alsha-alnfsya', 'alarshad-alasra-w-aljlsa-alarshadya', 'brnamj-alzkaaat-almtadda', 'mbti',
    'altshkhys-w-alalaj-almstwa-alawl', 'tot', 'psychologicalbalance', 'nlp', 'art-of-speaking-and-influencing', 'reparinganaddictiontherapist', 'life-coach',
    'positive-psychology', 'developing-childrens-skills', 'utism', 'dark-psychology', 'special-education', 'behavior-modification', 'learning-difficulties',
    'schema-therapy-2', 'speecht-herapist', 'act', 'schema', 'cbt', 'dbt', 'positive-parenting', 'clinical-psychology', 'mental-health', 'family-counseling'];
  for (const slug of slugs) assert.ok(pick(index, 'courses', { id: 'x', slug }), `no drawing for the course ${slug}`);
  const files = new Set(index.courses.map(e => fs.readFileSync(path.join(ROOT, e.file), 'utf8')));
  assert.equal(files.size, index.courses.length, 'two courses have the same picture');
});

test('every bundle is found by its id, and the one whose slug differs from its id is found by either', () => {
  const ids = ['b-1776608174758', 'b-1774278595776', 'b-1774349853262', 'b-1774353052042', 'b-1774356299214', 'b-1774358781323', 'b-1774367092041'];
  for (const id of ids) assert.ok(pick(index, 'bundles', { id, slug: id }), id);
  assert.equal(pick(index, 'bundles', { id: 'b-1776608174758', slug: 'integrated_psychotherapy' }).slug, 'b-1776608174758');
  assert.equal(pick(index, 'bundles', { id: 'unknown', slug: 'b-1774367092041' }).slug, 'b-1774367092041');
  assert.equal(pick(index, 'bundles', { id: 'unknown', slug: 'nothing' }), null);
  assert.equal(pick(index, 'courses', { id: 'b-1774367092041', slug: 'cbt' }).slug, 'cbt', 'a course never matches by id');
});

test('--only-empty keeps a row that already has a picture; the default replaces every one', () => {
  assert.deepEqual(parseArgs([]), { apply: false, onlyEmpty: false });
  assert.deepEqual(parseArgs(['--apply', '--only-empty']), { apply: true, onlyEmpty: true });
  assert.equal(hasPicture(''), false);
  assert.equal(hasPicture(null), false);
  assert.equal(hasPicture('   '), false);
  assert.equal(hasPicture('/api/media/t/a.webp'), true);
});

test('the setter backs up before it writes, and every UPDATE is guarded by the value it read', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'tools', 'set-illustrations.cjs'), 'utf8');
  const update = source.indexOf('UPDATE \\`${p.table}');
  assert.ok(update > 0);
  assert.ok(source.indexOf('illustrations-backup-') < update, 'the backup comes first');
  assert.ok(source.includes('AND thumbnail <=> ?'), 'the UPDATE only runs on the value it read');
  assert.match(source, /mode: 0o600/);
});
