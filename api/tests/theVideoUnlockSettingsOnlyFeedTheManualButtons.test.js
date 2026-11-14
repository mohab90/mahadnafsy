'use strict';
/**
 * «videos on deposit / per payment» (access.videos_on_deposit, access.videos_per_payment) are read by no server code: recording a payment opens the lectures
 * in proportion to what was paid (lib/entitlements.js). The payment dialog used to work out a course-access map from them and drop it, since only the payment entries
 * are sent. The settings are still the presets of the manual buttons on the client page, and the settings screen says so.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => (entry.name === 'node_modules' || entry.name === 'tests' ? [] : entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));

test('no server code reads the video-unlock settings', () => {
  for (const file of walk(path.join(ROOT, 'api')).filter(name => name.endsWith('.js'))) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /access\.videos_(on_deposit|per_payment)/, file);
  }
});

test('the payment dialog no longer builds an access map that is never sent, and the settings screen names what the numbers are for', () => {
  const handler = read('admin/pages/dashboard/dashboardPaymentHandlers.ts');
  assert.doesNotMatch(handler, /videos_on_deposit|videos_per_payment|courseAccess/);
  assert.match(read('admin/pages/dashboard/tabs/AdminAiSettingsTab.tsx'), /القيم الجاهزة لأزرار فتح الفيديوهات يدوياً/);
  assert.match(read('admin/pages/unified-client/useUnifiedClientCourseAccess.ts'), /access\.videos_on_deposit/);
});
