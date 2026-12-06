'use strict';
/**
 * 6 Dec 2026, code review (A7: «الأقساط متخزنة بشكلين»). A plan is written once — installment_plans is the source — and installment_entries is its index
 * (migration 369), rewritten from the plan by syncPlanEntries in the same transaction and rebuilt every night (lib/scheduledJobHandlers.js). The way the two
 * shapes drift is a new code path that writes a plan and forgets its rows; this fails for any such file.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API = path.join(__dirname, '..');
const sourceFiles = dir => fs.readdirSync(path.join(API, dir), { withFileTypes: true }).flatMap(entry => {
  const rel = path.join(dir, entry.name);
  if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(rel);
  return entry.name.endsWith('.js') ? [rel] : [];
});
const WRITE = /(INSERT INTO|UPDATE|DELETE FROM)\s+installment_plans\b/;

test('every file that writes a plan rewrites its instalment rows in it', () => {
  const writers = [...sourceFiles('lib'), ...sourceFiles('routes')]
    .filter(file => WRITE.test(fs.readFileSync(path.join(API, file), 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '')));
  assert.ok(writers.length >= 3, `the plan writers were found (${writers.join(', ')})`);
  for (const file of writers) {
    const source = fs.readFileSync(path.join(API, file), 'utf8');
    assert.match(source, /syncPlanEntries\(/, `${file} writes installment_plans and must rewrite its rows (lib/installmentEntries.js syncPlanEntries)`);
  }
});

test('the rows are rebuilt from the plans every night', () => {
  const jobs = fs.readFileSync(path.join(API, 'lib', 'scheduledJobHandlers.js'), 'utf8');
  assert.match(jobs, /rebuildInstallmentEntries\(pool\)/);
});
