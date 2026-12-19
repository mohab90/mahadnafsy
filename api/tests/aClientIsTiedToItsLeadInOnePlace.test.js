'use strict';
// A client file is tied to the lead it came from by lib/leadState.js linkClientToLead alone (19 Dec 2026): five places wrote subscribers.lead_id each
// in their own words (one kept an empty string as a link, one kept NULL only), and the integrity repair was a sixth.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API = path.join(__dirname, '..');
const SKIP = new Set(['tools', 'node_modules', 'tests', 'migrations', 'uploads', 'dist', 'docs']);
function* sources(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP.has(entry.name)) yield* sources(path.join(dir, entry.name)); }
    else if (/\.(js|cjs|mjs)$/.test(entry.name)) yield path.join(dir, entry.name);
  }
}

// lib/clientMerge.js moves the whole identity (code, email, lead) from one file to another and back on an undo; clearing it on archive is not a tie.
test('only lib/leadState.js ties a client to a lead (lib/clientMerge.js moves it with the identity)', () => {
  const writers = [];
  for (const file of sources(API)) {
    if (/UPDATE\s+`?subscribers`?\s+SET\s+[^;]*?\blead_id\s*=\s*(\?|COALESCE)/i.test(fs.readFileSync(file, 'utf8'))) writers.push(path.relative(API, file).replace(/\\/g, '/'));
  }
  assert.deepEqual(writers.sort(), ['lib/clientMerge.js', 'lib/leadState.js']);
});

test('linkClientToLead keeps a link a file already has, and treats an empty one as none', async () => {
  const { linkClientToLead } = require('../lib/leadState');
  const calls = [];
  const db = { query: async (sql, params) => { calls.push({ sql, params }); return [{ affectedRows: 1 }]; } };
  assert.equal(await linkClientToLead(db, { tenantId: 't', subscriberId: 's', leadId: 'l' }), 1);
  assert.match(calls[0].sql, /lead_id IS NULL OR lead_id=''/);
  assert.deepEqual(calls[0].params, ['l', 's', 't']);
  assert.equal(await linkClientToLead(db, { tenantId: 't', subscriberId: 's', leadId: '' }), 0);
  assert.equal(calls.length, 1);
});
