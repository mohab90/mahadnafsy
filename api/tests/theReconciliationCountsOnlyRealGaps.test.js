'use strict';
/**
 * 17 Dec 2026 live test: «المطابقة» said 235 critical problems, 65 «دفعة من غير اشتراك» and 163 «دفعة من غير سجل». A certificate, book or carnet paid beside a
 * course carries the course's id and is not a subscription; a finished or paused course is still the client's; and a payment written before the payment log
 * began can never have an entry. The checks count only the real gaps now.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

const checkOf = (source, key) => {
  const start = source.indexOf(`key: '${key}'`);
  assert.ok(start > 0, key);
  return source.slice(start, source.indexOf('key:', start + 10));
};

test('«paid without a subscription» is course money only, and a paused, finished (not revoked) course counts as held', () => {
  const sql = checkOf(read('api/routes/core/payops.js'), 'paid_without_enrollment');
  assert.match(sql, /UPPER\(COALESCE\(p\.payment_type, ''\)\) IN \('', 'COURSE', 'BUNDLE', 'OTHER'\)/);
  assert.match(sql, /e\.status IN \('active','paused','completed'\) AND e\.revoked_at IS NULL/);
  assert.match(sql, /p\.deleted_at IS NULL/, 'a deleted payment is never counted');
});

test('«paid without a log entry» counts only payments written since the tenant\'s payment log began', () => {
  const sql = checkOf(read('api/routes/core/payops.js'), 'paid_without_audit');
  assert.match(sql, /p\.created_at >= \(SELECT MIN\(first\.created_at\) FROM payment_audit_log first WHERE first\.tenant_id=p\.tenant_id\)/);
  assert.match(sql, /p\.deleted_at IS NULL/);
});
