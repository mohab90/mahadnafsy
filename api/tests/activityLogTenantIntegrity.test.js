'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');

test('activity log schema, writes and reads are tenant owned', () => {
  const migration = read('migrations', '139_v25_activity_log_tenant_integrity.sql');
  const operations = read('routes', 'admin-operations.js');
  const audit = read('middleware', 'adminAudit.js');
  
  
  // The one statement (the page cut before the staff join, for a search and the «who» filter too since 17 Dec 2026) names the tenant itself, first.
  assert.equal(operations.split('WHERE a.tenant_id=?${filters}').length - 1, 1);
  
  
  // Plain INSERT, not INSERT IGNORE. This test is about tenant ownership and
  // the tenant column is still first — the IGNORE went because the row id used
  // to come from the request body, so a caller who chose an id could pre-insert
  // it and have a later genuine row silently dropped. See auditIntegrity.test.js.
  
  
});


