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
  salary_advances: ['lib/salaryAdvances.js'],
  performance_appraisals: ['routes/hr/compensation.js'],
};
// Adding a payment has one door; a payment already there is still changed from several files (SHARED below).
const INSERTERS = { payments: ['lib/paymentRows.js'] };
// Tables many files write today. Their rules are not behind one module yet, so the list may only get shorter: a new file writing one fails, and so does a name left here
// after its file stopped writing.
const SHARED = require('./fixtures/sharedTableWriters.json');
// tools/ holds repairs run once by hand and the test seeds, not the running system.
const SKIP = new Set(['tools', 'node_modules', 'tests', 'migrations', 'uploads', 'dist', 'docs']);

const INSERT = 'INSERT\\s+(IGNORE\\s+)?INTO|REPLACE\\s+INTO';
const ANY_WRITE = `${INSERT}|UPDATE(\\s+IGNORE)?|DELETE(\\s+\\w+)?\\s+FROM|TRUNCATE(\\s+TABLE)?`;
/** Which of `tables` this source writes. `UPDATE VALUES(`/`FOR UPDATE` and a SELECT … FROM are not writes. */
const tablesWritten = (source, tables = Object.keys(WRITERS), verbs = ANY_WRITE) => tables.filter(table => new RegExp(`(${verbs})\\s+\`?${table}\\b`, 'i').test(source));

function* sources(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP.has(entry.name)) yield* sources(path.join(dir, entry.name)); }
    else if (/\.(js|mjs|cjs)$/.test(entry.name)) yield path.join(dir, entry.name);
  }
}

/** table -> the files that write it */
function writersOf(tables, verbs) {
  const found = Object.fromEntries(tables.map(table => [table, []]));
  for (const file of sources(API)) {
    for (const table of tablesWritten(fs.readFileSync(file, 'utf8'), tables, verbs)) found[table].push(path.relative(API, file).replace(/\\/g, '/'));
  }
  for (const list of Object.values(found)) list.sort();
  return found;
}

test('each of these tables is written only by its own module', () => {
  assert.deepEqual(writersOf(Object.keys(WRITERS)), WRITERS);
});

test('a payment is added in one place', () => {
  assert.deepEqual(writersOf(Object.keys(INSERTERS), INSERT), INSERTERS);
});

test('a shared table gets no new writer', () => {
  assert.deepEqual(writersOf(Object.keys(SHARED)), SHARED);
});

test('the scan sees a write however it is laid out, and not a read', () => {
  for (const write of ['INSERT INTO attendance_logs (id)', 'insert ignore into\n   attendance_logs', 'UPDATE `attendance_logs` SET', 'DELETE FROM attendance_logs',
    'DELETE a FROM attendance_logs a', 'REPLACE INTO attendance_logs']) assert.deepEqual(tablesWritten(write), ['attendance_logs'], write);
  for (const read of ['SELECT id FROM attendance_logs FOR UPDATE', 'JOIN attendance_logs a', 'UPDATE attendance_logs_archive SET']) assert.deepEqual(tablesWritten(read), [], read);
});
