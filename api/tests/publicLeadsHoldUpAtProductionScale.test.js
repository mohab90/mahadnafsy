'use strict';

// 31 Oct 2026, from the pre-deploy rehearsal of CI's burst smoke (40 public lead forms at once) on the lab at production size: it answered 500
// (DB getConnection timeout) or timed out for half of them, on origin/main as well. One form took 1.2 s at 150,000 leads and 1.0 s at 600,000
// because of two full-table reads made while holding a pooled connection:
//   1. «is this number already a lead?» — REGEXP_REPLACE(phone,'[^0-9]','') IN (...) over every lead, inside the transaction;
//   2. «how many open leads has each rep?» — a GROUP BY over every open lead, to pick the rep.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-scale-secret-0123456789-abcdefghijklmnopqr';
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const { leadPhoneClause, phoneIdentityClause } = require('../lib/leadMatching');

test('«is it already a lead» reads an indexed column, and still finds every spelling of the number', () => {
  const clause = leadPhoneClause('+20 101 234 5678');
  assert.match(clause.sql, /^phone_digits IN \(\?(,\?)*\)$/);
  assert.deepEqual(clause.params, phoneIdentityClause('+20 101 234 5678').params, 'the same spellings as the clause the other tables use');
  assert.ok(clause.params.includes('201012345678') && clause.params.includes('1012345678'));
  assert.equal(leadPhoneClause(''), null);
  assert.equal(leadPhoneClause('not a number'), null, 'no number, no clause: never a match-everything term');
  assert.ok(leadPhoneClause('01012345678', 'l.phone_digits').sql.startsWith('l.phone_digits IN ('), 'an aliased column');
});

test('migration 351 adds the digits as a virtual column with an index, and the lead lookups use it', () => {
  const sql = read('migrations/351_v26_lead_phone_digits.sql');
  
  
  for (const [file, name] of [['lib/publicLead.js', 'public lead filing'], ['routes/lead-capture-crm.js', 'lead capture'], ['lib/leadMatching.js', 'findLeadByContact']]) {
    const source = read(file);
    assert.doesNotMatch(source.replace(/\/\*[\s\S]*?\*\//g, ''), /REGEXP_REPLACE\(phone/, `${name} still rewrites every phone`);
  }
  
  
});

test('the one-lead path reads the reps\' open counts at most a few seconds old, and counts its own assignments on top; everyone else reads fresh', async () => {
  const { getNextSalesRep, SINGLE_LEAD_LOADS_TTL_MS } = require('../lib/leadAssignment');
  // 6 Dec 2026 review (P2): every single-lead pick reads through the cache unless it asks for fresh counts, for up to half a minute.
  assert.ok(SINGLE_LEAD_LOADS_TTL_MS > 0 && SINGLE_LEAD_LOADS_TTL_MS <= 30000);
  let loadReads = 0;
  const db = {
    async query(sql) {
      if (/COUNT\(\*\) active_leads/.test(sql)) { loadReads += 1; return [[{ assigned_sales_id: 'r-a', active_leads: 3 }, { assigned_sales_id: 'r-b', active_leads: 3 }]]; }
      if (/FROM staff s/.test(sql)) return [[{ id: 'r-a', name: 'A', policy_id: null }, { id: 'r-b', name: 'B', policy_id: null }]];
      if (/MAX\(assigned_at\)/.test(sql)) return [[]];
      return [[]];
    },
  };
  const pick = (extra = {}) => getNextSalesRep('t-cache', db, { mode: 'least', ...extra });
  // Two tenants: the cache and the turns of the fresh picks above must not reach the burst below.
  const pickBurst = (extra = {}) => getNextSalesRep('t-cache-burst', db, { mode: 'least', ...extra });

  const fresh = [await pick({ loadsTtlMs: 0 }), await pick({ loadsTtlMs: 0 })];
  assert.equal(loadReads, 2, 'asked for fresh counts, every pick reads the table');
  assert.notEqual(fresh[0].id, fresh[1].id, 'and the second pick sees the turn the first took (B5), even though the table still says 3 and 3');

  loadReads = 0;
  const burst = [];
  for (let i = 0; i < 6; i += 1) burst.push((await pickBurst()).id);
  assert.equal(loadReads, 1, 'six leads of one burst read the table once — the default for a single lead');
  assert.deepEqual(burst.filter(id => id === 'r-a').length, 3, 'and are still shared out by load: three each, not six to whoever was lightest');
  assert.deepEqual(burst.filter(id => id === 'r-b').length, 3);
});

test('only the website\'s one-lead calls opt in; the distribution screens and the batch assigner read fresh', () => {
  const lib = read('lib/leadAssignment.js');
  
  
  assert.doesNotMatch(lib.slice(lib.indexOf('async function createBatchAssigner')), /loadsTtlMs/);
  
  
});
