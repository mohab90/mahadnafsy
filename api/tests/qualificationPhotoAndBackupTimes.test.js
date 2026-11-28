'use strict';
/** 28 Nov 2026, the owner: the database backup twice a day only, at 1 pm and 9 pm Cairo time; and the qualification («المؤهل») asked for with a certificate goes to
 * Google Drive like the personal photo and the identity card. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

test('the backup cron wakes on the hour and runs only at 13 and 21 in Cairo, so summer time does not move it', () => {
  const lines = read('deploy/cron/mahad-db-backup').split('\n').filter(line => /^\d|^\*/.test(line));
  assert.equal(lines.length, 1, 'one schedule line');
  const [minute, hour, , , , user, ...command] = lines[0].split(' ');
  assert.deepEqual([minute, hour, user], ['0', '*', 'root']);
  const line = command.join(' ');
  assert.ok(line.includes('TZ=Africa/Cairo date +\\%H)'), 'the % is escaped for cron');
  assert.match(line, /\[ "\$h" = 13 \] \|\| \[ "\$h" = 21 \] \|\| exit 0; \/usr\/local\/bin\/mahad-db-backup\.sh/);
});

test('the gate picks 1 pm and 9 pm Cairo in winter and in summer', { skip: process.platform === 'win32' && 'needs GNU date with zoneinfo' }, () => {
  const cairoHour = utc => execFileSync('date', ['-d', utc, '+%H'], { env: { ...process.env, TZ: 'Africa/Cairo' } }).toString().trim();
  const runs = utc => ['13', '21'].includes(cairoHour(utc));
  assert.equal(runs('2026-11-28 11:00 UTC'), true);
  assert.equal(runs('2026-11-28 19:00 UTC'), true);
  assert.equal(runs('2026-11-28 12:00 UTC'), false);
  assert.equal(runs('2026-07-15 10:00 UTC'), true, 'summer time: 13:00 Cairo is 10:00 UTC');
});

test('local pruning no longer keeps only a 03:xx dump, which no run makes any more', () => {
  const script = read('deploy/mahad-db-backup.sh');
  assert.equal(script.includes('HOURLY_KEEP_HOURS'), false);
  assert.match(script, /find "\$DIR" -name "\$\{DB\}_\*\.sql\.gz" -mtime "\+\$\{KEEP_DAYS\}" -delete/);
});

test('the qualification is a picture kind with its own column, and every screen that asks for pictures offers it', () => {
  const { KINDS } = require('../lib/clientPhotos');
  assert.deepEqual(KINDS.qualification, { column: 'qualification_photo_url', file: 'صورة-المؤهل', label: 'صورة المؤهل' });
  assert.match(read('api/migrations/455_v26_qualification_photo_link.sql'), /ADD COLUMN IF NOT EXISTS qualification_photo_url VARCHAR\(500\) NULL/);
  assert.match(read('api/routes/subscriber-payments.js'), /qualification_photo_url = COALESCE\(\?, qualification_photo_url\)/);
  assert.match(read('admin/components/PaymentModal.tsx'), /\['personal', 'id', 'qualification'\] as const/);
  assert.match(read('admin/pages/unified-client/ClientPhotosSection.tsx'), /\['personal', 'id', 'qualification'\] as PhotoKind\[\]/);
  assert.match(read('client/components/student-dashboard/MyPhotosCard.tsx'), /kind: 'qualification', title: 'صورة المؤهل'/);
  assert.match(read('admin/pages/dashboard/tabs/cert-requests/CertRequestCard.tsx'), /\['qualification', 'صورة المؤهل'\]/);
});
