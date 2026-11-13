'use strict';
/**
 * Unit tests for input-safety helpers (parsing/JSON). These guard every list
 * endpoint (pagination) and crm_json parsing. Run: npm run test:unit
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { tryJson, parseLimit, parseOffset } = require('../lib/helpers');

test('tryJson: parses valid JSON, falls back on garbage/empty', () => {
  assert.deepEqual(tryJson('{"a":1}', {}), { a: 1 });
  assert.deepEqual(tryJson('not json', { fallback: true }), { fallback: true });
  assert.deepEqual(tryJson('', []), []);
  assert.deepEqual(tryJson(null, 'X'), 'X');
});

test('parseLimit: clamps to [default..max], rejects non-numeric', () => {
  assert.equal(parseLimit('50'), 50);
  assert.equal(parseLimit(undefined), 100);   // default
  assert.equal(parseLimit('99999'), 1000);    // capped at max
  assert.equal(parseLimit('abc'), 100);       // NaN → default
  assert.equal(parseLimit('20', 10, 30), 20);
  // a negative or zero limit reached SQL as LIMIT -1 and answered 500 on /api/courses?limit=-1
  assert.equal(parseLimit('-1'), 100);
  assert.equal(parseLimit('0'), 100);
  assert.equal(parseLimit(-5, 50, 200), 50);
  assert.equal(parseLimit('1.9'), 1);
});

test('parseOffset: numeric or 0, never negative-NaN', () => {
  assert.equal(parseOffset('40'), 40);
  assert.equal(parseOffset(undefined), 0);
  assert.equal(parseOffset('xyz'), 0);
  assert.equal(parseOffset('-7'), 0);   // OFFSET -7 is a syntax error too
});

test('no route clamps a caller\'s limit with Math.min alone (a negative value then reaches SQL as LIMIT -1)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const offenders = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) {
        fs.readFileSync(full, 'utf8').split('\n').forEach((line, i) => {
          if (/Math\.min\(\s*(Number|parseInt|Number\.parseInt)\(req\.query\.limit/.test(line)
            || /Math\.min\(\s*\d+\s*,\s*(Number|parseInt|Number\.parseInt)\(req\.query\.limit/.test(line)) offenders.push(`${path.relative(__dirname, full)}:${i + 1}`);
        });
      }
    }
  };
  walk(path.join(__dirname, '..', 'routes'));
  assert.deepEqual(offenders, [], 'use parseLimit(req.query.limit, default, max) from lib/helpers');
});
