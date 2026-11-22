'use strict';
// 21 Nov 2026: after a version bump every client's signature differs, so every client's facts are worked out again (~90 s at 30,000 clients). The server does that itself,
// in the background, right after it starts (warm), and a list asked meanwhile is drawn from what is held, even after a write: it never waits for the rebuild.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const facts = require('../lib/clientListFacts');

const T = 'tenant-warm-ut';
const IDS = ['c1', 'c2', 'c3'];
const stored = IDS.map(id => ({ subscriber_id: id, signature: 'old', sort_at: '2026-01-01', created_at: '2026-01-01', facts: JSON.stringify({ id, remainingEgp: 0 }) }));

function standIn() {
  const calls = { signature: 0, inserted: 0 };
  const db = {
    async query(sql) {
      if (/FROM client_list_facts/.test(sql)) return [stored];
      if (/INSERT INTO client_list_facts/.test(sql)) { calls.inserted += 1; return [{}]; }
      if (/MD5\(CONCAT_WS/.test(sql)) { calls.signature += 1; return [IDS.map(id => ({ id, signature: 'new' }))]; }
      return [[]];
    },
  };
  return { db, calls };
}

test('warm starts a full refresh behind the scenes, and a list asked during it (even after a write) is drawn from what is held without waiting', async () => {
  facts.forget();
  const { db, calls } = standIn();
  let open; const gate = new Promise(resolve => { open = resolve; });
  let shaped = 0;
  const source = {
    catalogue: async () => ({ courses: new Map(), bundles: new Map() }),
    shapeLite: async ids => { shaped += ids.length; await gate; return ids.map(id => ({ id, createdAt: '2026-01-01', latestSubscriptionAt: '2026-01-01' })); },
  };
  await facts.warm(db, T, source);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(calls.signature, 1, 'the refresh started by itself');
  assert.ok(shaped > 0, 'and is working the clients out (held up by the gate)');
  facts.noteWrite();
  const result = await Promise.race([
    facts.factsFor(db, { tenantId: T, ids: IDS, shapeLite: source.shapeLite, catalogue: await source.catalogue() }),
    new Promise(resolve => setTimeout(() => resolve('waited'), 500)),
  ]);
  assert.notEqual(result, 'waited', 'the list did not wait for the rebuild');
  assert.deepEqual(result.facts.map(item => item.id).sort(), IDS, 'it was drawn from the held facts');
  open();
  await facts.settled(T);
  assert.equal(calls.inserted, 1, 'the rebuilt facts were stored');
  facts.forget();
});

test('warm without a source only reads what is stored (as before)', async () => {
  facts.forget();
  const { db, calls } = standIn();
  await facts.warm(db, T);
  assert.equal(calls.signature, 0);
  facts.forget();
});
