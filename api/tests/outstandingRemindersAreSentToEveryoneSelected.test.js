'use strict';
// admin/pages/dashboard/tabs/financial/outstandingReminders.ts, the real module: the balances-owed WhatsApp reminder reaches every client
// selected, 200 a request (the server's cap), and the sum of what each request sent is what the screen reports.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..', '..');
const nm = path.join(ROOT, 'admin', 'node_modules');
let esbuild;
try { esbuild = require(path.join(nm, 'esbuild')); } catch { /* dependencies not installed */ }

function load() {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'financial', 'outstandingReminders.ts')],
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', nodePaths: [nm],
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}

test('450 selected clients are sent in three requests of at most 200, and the counts are added up', { skip: !esbuild && 'admin dependencies not installed' }, async () => {
  const { sendRemindersInBatches } = load();
  const ids = Array.from({ length: 450 }, (_, i) => `s${i}`);
  const batches = [];
  const result = await sendRemindersInBatches(ids, async batch => { batches.push(batch); return { sent: batch.length - 1, failed: 1 }; });
  assert.deepEqual(batches.map(batch => batch.length), [200, 200, 50]);
  assert.deepEqual(batches.flat(), ids, 'each client once, in order');
  assert.deepEqual(result, { sent: 447, failed: 3 });
});

test('the screen sends through the batches, not the whole selection in one request', () => {
  const screen = fs.readFileSync(path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'financial', 'OutstandingPanel.tsx'), 'utf8');
  assert.match(screen, /sendRemindersInBatches\(/);
});
