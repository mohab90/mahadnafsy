'use strict';
/**
 * Migration 492 makes the links between tables real keys (15 Dec 2026, the owner: «تعديلات ربط الجدوال دي لازم تتعمل لازم لازم», QA 74).
 * Read from the file itself: every key is added without checking or changing old rows, names are unique and fit, a row is deleted along
 * with its parent only where the system really deletes that parent, and no link is both keyed and in the list of links left on purpose.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { NOT_KEYED } = require('../tools/table-links-check.cjs');

const sql = fs.readFileSync(path.join(__dirname, '..', 'migrations', '492_v26_table_links_foreign_keys.sql'), 'utf8');
const statements = sql.split('\n').filter(line => !line.startsWith('--')).join('\n').split(';').map(s => s.trim()).filter(Boolean);
const keys = [...sql.matchAll(/ALTER TABLE `(\w+)`([\s\S]*?);/g)].flatMap(([, table, body]) =>
  [...body.matchAll(/ADD CONSTRAINT (\w+) FOREIGN KEY IF NOT EXISTS \(`(\w+)`\) REFERENCES `(\w+)` \(`id`\) ON DELETE (CASCADE|SET NULL|RESTRICT) ON UPDATE CASCADE/g)]
    .map(([, name, col, parent, onDelete]) => ({ table, col, parent, name, onDelete })));

test('every statement adds its keys with the old rows left unchecked and unchanged', () => {
  assert.ok(statements.length > 50);
  for (const s of statements) assert.match(s, /^SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `\w+`\n {2}ADD CONSTRAINT /, s.slice(0, 80));
  assert.doesNotMatch(sql.replace(/ON (UPDATE|DELETE)/g, ''), /\b(UPDATE|DELETE|INSERT|DROP|TRUNCATE)\b/, 'no row is written or removed');
  assert.equal(keys.length, (sql.match(/ADD CONSTRAINT/g) || []).length, 'every key is read');
});

test('names are unique and fit MariaDB\'s 64 characters', () => {
  const names = keys.map(k => k.name);
  assert.equal(new Set(names).size, names.length);
  for (const name of names) assert.ok(name.length <= 64, name);
});

test('a row goes with its parent only where the system really deletes that parent', () => {
  const reallyDeleted = new Set(['users', 'daqqi_rounds', 'consultations', 'therapists', 'installment_plans', 'notifications', 'payroll_items']);
  for (const k of keys.filter(k => k.onDelete !== 'RESTRICT')) assert.ok(reallyDeleted.has(k.parent), `${k.table}.${k.col} → ${k.parent} ${k.onDelete}`);
  for (const parent of ['subscribers', 'payments', 'staff', 'leads', 'orders']) {
    assert.deepEqual(keys.filter(k => k.parent === parent && k.onDelete !== 'RESTRICT'), [], `${parent} are archived, never deleted with their rows`);
  }
});

test('no link is both keyed and listed as left on purpose; the links that hold markers or "" stay unkeyed', () => {
  for (const k of keys) assert.equal(NOT_KEYED.has(`${k.table}.${k.col}`), false, `${k.table}.${k.col}`);
  for (const link of ['leads.assigned_sales_id', 'subscribers.assigned_cs_id', 'payments.staff_id', 'login_email_codes.user_id',
    'community_post_comments.subscriber_id', 'installment_entries.payment_id', 'sales_targets.staff_id']) {
    assert.ok(NOT_KEYED.has(link), link);
    assert.equal(keys.some(k => `${k.table}.${k.col}` === link), false, link);
  }
});
