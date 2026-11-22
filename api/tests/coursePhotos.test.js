'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { parseArgs, pick, hasPicture } = require('../tools/set-course-photos.cjs');

const ROOT = path.join(__dirname, '..', 'assets', 'photos');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const illustrations = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'illustrations', 'index.json'), 'utf8'));

test('every course and bundle that has a drawing has a photo under the same key, and no two share a photograph', () => {
  assert.deepEqual(manifest.courses.map(e => e.slug).sort(), illustrations.courses.map(e => e.slug).sort());
  assert.deepEqual(manifest.bundles.map(e => e.slug).sort(), illustrations.bundles.map(e => e.slug).sort());
  assert.ok(manifest.courses.length + manifest.bundles.length >= 37);
  const ids = [...manifest.courses, ...manifest.bundles].map(e => e.pexelsId);
  assert.equal(new Set(ids).size, ids.length, 'two rows show the same photograph');
});

test('every photo is a 960 x 600 WebP of at most 150 KB with no EXIF, and the manifest names its page, photographer and licence', async () => {
  for (const entry of [...manifest.courses, ...manifest.bundles]) {
    const file = path.join(ROOT, entry.file);
    assert.ok(fs.existsSync(file), entry.file);
    assert.ok(fs.statSync(file).size <= 150 * 1024, `${entry.file} is ${fs.statSync(file).size} bytes`);
    const meta = await sharp(file).metadata();
    assert.equal(meta.format, 'webp', entry.file);
    assert.equal(`${meta.width}x${meta.height}`, '960x600', entry.file);
    assert.ok(!meta.exif, `${entry.file} still carries EXIF`);
    assert.match(entry.page, /^https:\/\/www\.pexels\.com\/photo\/\d+\/?/, entry.file);
    assert.ok(entry.photographer && entry.photographer.length > 1, `${entry.file} has no photographer`);
    assert.equal(entry.license, 'Pexels License');
  }
  assert.match(manifest.license, /Pexels License/);
});

test('a course is found by slug, a bundle by id or slug, and a course never matches by id', () => {
  assert.equal(pick(manifest, 'courses', { id: 'x', slug: 'cbt' }).slug, 'cbt');
  assert.equal(pick(manifest, 'bundles', { id: 'b-1776608174758', slug: 'integrated_psychotherapy' }).slug, 'b-1776608174758');
  assert.equal(pick(manifest, 'bundles', { id: 'unknown', slug: 'b-1774367092041' }).slug, 'b-1774367092041');
  assert.equal(pick(manifest, 'bundles', { id: 'unknown', slug: 'nothing' }), null);
  assert.equal(pick(manifest, 'courses', { id: 'b-1774367092041', slug: 'nothing' }), null);
});

test('the options: a dry run by default, --only-empty keeps a picture that is there, --undo takes a backup file', () => {
  assert.deepEqual(parseArgs([]), { apply: false, onlyEmpty: false, undo: null, undoWithoutFile: false });
  assert.deepEqual(parseArgs(['--apply', '--only-empty']), { apply: true, onlyEmpty: true, undo: null, undoWithoutFile: false });
  assert.equal(parseArgs(['--undo', 'b.json']).undo, 'b.json');
  assert.equal(parseArgs(['--undo', '--apply']).undoWithoutFile, true);
  assert.equal(hasPicture(''), false);
  assert.equal(hasPicture(null), false);
  assert.equal(hasPicture('/api/media/t/a.webp'), true);
});

test('the setter backs up before it writes, every UPDATE is guarded by the value it read, and --undo only restores what it wrote', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'tools', 'set-course-photos.cjs'), 'utf8');
  const update = source.indexOf('UPDATE \\`${p.table}');
  assert.ok(update > 0);
  assert.ok(source.indexOf('course-photos-backup-') < update, 'the backup comes first');
  assert.ok(source.includes('AND thumbnail <=> ?'), 'the UPDATE only runs on the value it read');
  assert.match(source, /mode: 0o600/);
  assert.ok(source.includes('WHERE id = ? AND thumbnail <=> ?'), '--undo only restores a row that still holds the photo it wrote');
});
