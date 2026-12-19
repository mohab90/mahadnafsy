'use strict';
// A rule about a table holds only while one module writes it (19 Dec 2026, the owner: a fix belongs in the architecture, not at one door). The closed payroll month
// was asked route by route, and four doors that did not ask wrote into closed months. These tables have their writers named here: a new INSERT, UPDATE or DELETE
// anywhere else fails this test. Call the writer instead; do not add a file to the list to get past it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API = path.join(__dirname, '..');
const WRITERS = {
  attendance_logs: ['lib/attendanceDays.js'],
  employee_bonuses: ['lib/salaryAdjustments.js'],
  payroll_runs: ['routes/hr/payroll.js'],
  // An advance is asked for, approved and paid out in records.js, recovered by salaryAdvances.js, and made due at once for a leaver in offboarding.js.
  salary_advances: ['lib/salaryAdvances.js', 'routes/hr/offboarding.js', 'routes/hr/records.js'],
};
const SKIP = new Set(['node_modules', 'tests', 'migrations', 'uploads', 'dist', 'docs']);

/** The listed tables this source writes. `UPDATE VALUES(`/`FOR UPDATE` and a SELECT … FROM are not writes. */
function tablesWritten(source) {
  return Object.keys(WRITERS).filter(table => new RegExp(
    `(INSERT\\s+(IGNORE\\s+)?INTO|REPLACE\\s+INTO|UPDATE(\\s+IGNORE)?|DELETE(\\s+\\w+)?\\s+FROM|TRUNCATE(\\s+TABLE)?)\\s+\`?${table}\\b`, 'i').test(source));
}

function* sources(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP.has(entry.name)) yield* sources(path.join(dir, entry.name)); }
    else if (/\.(js|mjs|cjs)$/.test(entry.name)) yield path.join(dir, entry.name);
  }
}

test('each of these tables is written only by its own module', () => {
  const found = {};
  for (const file of sources(API)) {
    const name = path.relative(API, file).replace(/\\/g, '/');
    for (const table of tablesWritten(fs.readFileSync(file, 'utf8'))) (found[table] ||= []).push(name);
  }
  for (const [table, writers] of Object.entries(WRITERS)) assert.deepEqual((found[table] || []).sort(), [...writers].sort(), `who writes ${table}`);
});

test('the scan sees a write however it is laid out, and not a read', () => {
  for (const write of ['INSERT INTO attendance_logs (id)', 'insert ignore into\n   attendance_logs', 'UPDATE `attendance_logs` SET', 'DELETE FROM attendance_logs',
    'DELETE a FROM attendance_logs a', 'REPLACE INTO attendance_logs']) assert.deepEqual(tablesWritten(write), ['attendance_logs'], write);
  for (const read of ['SELECT id FROM attendance_logs FOR UPDATE', 'JOIN attendance_logs a', 'UPDATE attendance_logs_archive SET']) assert.deepEqual(tablesWritten(read), [], read);
});
