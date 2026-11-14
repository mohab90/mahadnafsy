'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { findUrls, replaceUrls, skipTable, kindFor, parseArgs } = require('../tools/move-top4top-images.cjs');

test('addresses on top4top are found in a plain value, a JSON list and a longer text, and no other host is touched', () => {
  assert.deepEqual(findUrls('https://d.top4top.io/p_37357wiel1.jpg'), ['https://d.top4top.io/p_37357wiel1.jpg']);
  assert.deepEqual(
    findUrls('["https://g.top4top.io/p_1.png","https://example.com/a.png","https://g.top4top.io/p_2.jpg"]'),
    ['https://g.top4top.io/p_1.png', 'https://g.top4top.io/p_2.jpg']);
  assert.deepEqual(findUrls('<img src="https://d.top4top.io/p_9.jpg" alt="x">'), ['https://d.top4top.io/p_9.jpg']);
  assert.deepEqual(findUrls('https://d.top4top.io/p_1.jpg https://d.top4top.io/p_1.jpg'), ['https://d.top4top.io/p_1.jpg']);
  assert.deepEqual(findUrls('/api/media/tenant-default/abc.webp'), []);
  assert.deepEqual(findUrls('https://not-top4top.example.com/a.jpg'), []);
  assert.deepEqual(findUrls(null), []);
});

test('replacing keeps the rest of the value and replaces every occurrence, the longer address first', () => {
  const value = '{"a":"https://d.top4top.io/p_1.jpg","b":"https://d.top4top.io/p_1.jpg","c":"https://d.top4top.io/p_1.jpg?x=1"}';
  const out = replaceUrls(value, {
    'https://d.top4top.io/p_1.jpg': '/api/media/t/one.webp',
    'https://d.top4top.io/p_1.jpg?x=1': '/api/media/t/two.webp',
  });
  assert.equal(out, '{"a":"/api/media/t/one.webp","b":"/api/media/t/one.webp","c":"/api/media/t/two.webp"}');
  assert.doesNotThrow(() => JSON.parse(out));
});

test('logs, audit trails, backups, queues and sessions are not searched; content tables are', () => {
  for (const name of ['activity_log', 'audit_trail', 'admin_audit', 'db_backups', 'login_history', 'notification_outbox', 'job_queue', 'sessions', 'route_usage']) {
    assert.equal(skipTable(name), true, name);
  }
  for (const name of ['courses', 'bundles', 'therapists', 'tenant_settings', 'testimonials', 'community_events', 'catalog_items']) {
    assert.equal(skipTable(name), false, name);
  }
});

test('a person\'s picture is a photo, anything else a cover', () => {
  assert.equal(kindFor('therapists', 'image'), 'photo');
  assert.equal(kindFor('testimonials', 'image'), 'photo');
  assert.equal(kindFor('courses', 'thumbnail'), 'cover');
  assert.equal(kindFor('bundles', 'thumbnail'), 'cover');
  assert.equal(kindFor('tenant_settings', 'value'), 'cover');
  assert.equal(kindFor('users', 'avatar_url'), 'photo');
});

test('without --apply it is a dry run, and --only narrows the tables', () => {
  assert.deepEqual(parseArgs([]), { apply: false, includeBig: false, only: null, photoPx: 480, photoQuality: 72, coverPx: 960, coverQuality: 75 });
  assert.deepEqual(parseArgs(['--apply', '--only=courses, bundles']), { apply: true, includeBig: false, only: ['courses', 'bundles'], photoPx: 480, photoQuality: 72, coverPx: 960, coverQuality: 75 });
  assert.equal(parseArgs(['--photo-px=360', '--photo-quality=60']).photoPx, 360);
  assert.equal(parseArgs(['--photo-px=abc']).photoPx, 480);
});

test('the tool reads before it writes: the backup is written ahead of the first UPDATE, and every UPDATE is guarded by the value it read', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'tools', 'move-top4top-images.cjs'), 'utf8');
  const update = source.indexOf('UPDATE \\`${f.table}');
  assert.ok(update > 0, 'the UPDATE is there');
  assert.ok(source.indexOf('top4top-backup-') < update, 'the backup comes first');
  assert.ok(source.includes('WHERE id = ? AND CAST(\\`${f.column}\\` AS CHAR) = ?'), 'the UPDATE only runs on the value it read');
  assert.match(source, /mode: 0o600/);
});
