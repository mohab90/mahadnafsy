'use strict';
// 9 Dec 2026, the plan the owner approved: «عدد الليدز» and «التحويل» per rep come from ONE function on every per-person screen (lib/leadFunnel.js),
// so the performance board and the target board can never read two numbers for the same rep and month.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { leadsByRep, conversionOf } = require('../lib/leadFunnel');

const source = file => fs.readFileSync(path.join(__dirname, '..', 'lib', file), 'utf8');

test('the rate is converted over received, a whole percent, and 0 with no leads', () => {
  assert.deepEqual(conversionOf(20, 5), { received: 20, converted: 5, rate: 25 });
  assert.deepEqual(conversionOf('3', '1'), { received: 3, converted: 1, rate: 33 });
  assert.deepEqual(conversionOf(0, 0), { received: 0, converted: 0, rate: 0 });
  assert.deepEqual(conversionOf(null, undefined), { received: 0, converted: 0, rate: 0 });
});

test('the leads are those created in the stretch on the rep\'s name, hidden and deleted ones left out, keyed by the rep', async () => {
  let asked;
  const db = { query: async (sql, params) => { asked = { sql: sql.replace(/\s+/g, ' '), params }; return [[{ id: 'rep-1', received: 8, converted: 2 }, { id: 'rep-2', received: '4', converted: null }]]; } };
  const byRep = await leadsByRep(db, { tenantId: 't1', startUtc: 'A', endUtc: 'B' });
  assert.deepEqual(asked.params, ['t1', 'A', 'B']);
  assert.match(asked.sql, /l\.deleted_at IS NULL AND l\.hidden = 0 AND l\.assigned_sales_id IS NOT NULL AND l\.created_at >= \? AND l\.created_at < \?/);
  assert.deepEqual(byRep.get('rep-1'), { received: 8, converted: 2, rate: 25 });
  assert.deepEqual(byRep.get('rep-2'), { received: 4, converted: 0, rate: 0 });
});

test('both boards read the shared function, not a copy of its query', () => {
  for (const file of ['performanceBoard.js', 'staffTargetBoard.js']) {
    const text = source(file);
    assert.match(text, /require\('\.\/leadFunnel'\)/, `${file} imports lib/leadFunnel.js`);
    assert.match(text, /leadsByRep\(/, `${file} calls leadsByRep`);
    assert.doesNotMatch(text, /assigned_sales_id AS id, COUNT\(\*\) AS (received|leads)/, `${file} has no lead count of its own`);
  }
});
