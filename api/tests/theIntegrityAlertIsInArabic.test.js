'use strict';

// Logic sweep (second pass), 26 Nov 2026: the bell's integrity alert read «فحص المطابقة اكتشف خللاً حرجاً: paid/refunded payments have an immutable numbered
// invoice (40016) …» — the checks' English names. Every check has its Arabic words (lib/reconcileJob.js CHECK_IN_WORDS); the log keeps the English names.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('every check the job can report has its Arabic words', () => {
  const keys = [...read('api/lib/reconcileChecks.js').matchAll(/^\s*key: '([a-z_]+)'/gm)].map(match => match[1]);
  assert.ok(keys.length >= 16);
  const job = read('api/lib/reconcileJob.js');
  for (const key of keys) assert.match(job, new RegExp(`\n  ${key}: '[^']+'`), key);
  assert.match(job, /CHECK_IN_WORDS\[c\.key\]/);
});
