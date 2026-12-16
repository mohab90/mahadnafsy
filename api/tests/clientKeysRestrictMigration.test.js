'use strict';
/**
 * Migration 493 (16 Dec 2026, the owner: «أضيفهم», architecture check F-02): the nine keys on subscribers that were ON DELETE CASCADE are
 * RESTRICT, so the database refuses to delete a client file that still has payments, courses or certificates. Read from the file: every key
 * of the live list is there once, RESTRICT both ways, added without checking old rows, and the undo puts back CASCADE for the same nine.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const LIVE = ['cohort_members', 'course_completions', 'daqqi_attendees', 'enrollments', 'issued_certificates', 'lecture_completions', 'payments', 'payment_proofs', 'quiz_attempts'].sort();
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const keysOf = sql => [...sql.matchAll(/ALTER TABLE `(\w+)`\n {2}ADD CONSTRAINT (\w+) FOREIGN KEY IF NOT EXISTS \(`subscriber_id`\) REFERENCES `subscribers` \(`id`\) ON DELETE (\w+) ON UPDATE (\w+);/g)]
  .map(([, table, name, onDelete, onUpdate]) => ({ table, name, onDelete, onUpdate }));

test('the nine keys become RESTRICT, each dropped and added back without checking old rows', () => {
  const sql = read('migrations/493_v26_client_keys_restrict.sql');
  const keys = keysOf(sql);
  assert.deepEqual(keys.map(k => k.table).sort(), LIVE);
  for (const key of keys) {
    assert.equal(key.onDelete, 'RESTRICT', key.table);
    assert.equal(key.onUpdate, 'RESTRICT', key.table);
    assert.match(sql, new RegExp(`ALTER TABLE \`${key.table}\` DROP FOREIGN KEY IF EXISTS ${key.name};\\nSET STATEMENT foreign_key_checks=0 FOR ALTER TABLE \`${key.table}\``));
  }
  assert.doesNotMatch(sql.replace(/ON (UPDATE|DELETE)|DROP FOREIGN KEY/g, ''), /\b(UPDATE|DELETE|INSERT|DROP|TRUNCATE)\b/, 'no row is written or removed');
});

test('the undo puts the same nine back to CASCADE', () => {
  const keys = keysOf(read('tools/undo-493-client-keys-restrict.sql'));
  assert.deepEqual(keys.map(k => k.table).sort(), LIVE);
  assert.ok(keys.every(k => k.onDelete === 'CASCADE' && k.onUpdate === 'RESTRICT'));
  assert.deepEqual(keys.map(k => k.name).sort(), keysOf(read('migrations/493_v26_client_keys_restrict.sql')).map(k => k.name).sort());
});
