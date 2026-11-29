'use strict';
// 22 Nov 2026: a list asked after a staff write or a client payment waits for the facts refresh that holds it (19 Nov, «دفعات مش بتظهر عند خدمة العملاء»), but
// only so long: the refresh compares every client's signature, ~1.5 s at 30,000 clients on a quiet server and 3-9 s on a loaded one. Past the limit the list is
// drawn from what is held and the refresh lands behind it; a refresh that is quick is still waited for.
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.CLIENT_FACTS_WRITE_WAIT_MS = '300';
const facts = require('../lib/clientListFacts');

const T = 'tenant-write-wait-ut';
const IDS = ['c1', 'c2'];
const stored = IDS.map(id => ({ subscriber_id: id, signature: 'old', sort_at: '2026-01-01', created_at: '2026-01-01', facts: JSON.stringify({ id, remainingEgp: 100 }) }));

function standIn(signatureDelay) {
  const db = {
    async query(sql) {
      if (/FROM client_list_facts/.test(sql)) return [stored];
      if (/INSERT INTO client_list_facts/.test(sql)) return [{}];
      if (/MD5\(CONCAT_WS/.test(sql)) { await new Promise(resolve => setTimeout(resolve, signatureDelay)); return [IDS.map(id => ({ id, signature: 'new' }))]; }
      return [[]];
    },
  };
  const shapeLite = async ids => ids.map(id => ({ id, createdAt: '2026-01-01', latestSubscriptionAt: '2026-01-01', paidEgp: 100 }));
  return { db, shapeLite, catalogue: { courses: new Map(), bundles: new Map() } };
}

async function listAfterAWrite(signatureDelay) {
  facts.forget();
  const { db, shapeLite, catalogue } = standIn(signatureDelay);
  await facts.factsFor(db, { tenantId: T, ids: IDS, shapeLite, catalogue }); // what is stored is loaded
  facts.noteWrite();
  const started = Date.now();
  const result = await facts.factsFor(db, { tenantId: T, ids: IDS, shapeLite, catalogue });
  return { ms: Date.now() - started, result };
}

test('a slow refresh holds the list no longer than the limit, and the list is drawn from what is held', async () => {
  const { ms, result } = await listAfterAWrite(2000);
  assert.ok(ms < 1000, `the list waited ${ms} ms`);
  assert.deepEqual(result.facts.map(item => item.id).sort(), IDS);
  facts.forget();
});

test('a quick refresh is still waited for, so what was just saved is in the list', async () => {
  const { ms, result } = await listAfterAWrite(50);
  assert.ok(ms >= 50, `the list did not wait (${ms} ms)`);
  assert.equal(result.facts.length, IDS.length);
  facts.forget();
});

// 29 Nov 2026, «صفحه عملاء الاونلاين تقيله جدا جدا»: every staff save anywhere made everybody's next list wait for a comparison of every client.
test('only the person who saved waits for the refresh; somebody else\'s list is drawn from what is held and the refresh runs behind it', async () => {
  facts.forget();
  const { db, shapeLite, catalogue } = standIn(200);
  await facts.factsFor(db, { tenantId: T, ids: IDS, shapeLite, catalogue, viewer: 'st-a' });
  await facts.settled(T);
  facts.noteWrite('st-writer');

  let started = Date.now();
  const other = await facts.factsFor(db, { tenantId: T, ids: IDS, shapeLite, catalogue, viewer: 'st-other' });
  assert.ok(Date.now() - started < 150, `somebody else's list waited ${Date.now() - started} ms`);
  assert.equal(other.facts.length, IDS.length);

  started = Date.now();
  await facts.factsFor(db, { tenantId: T, ids: IDS, shapeLite, catalogue, viewer: 'st-writer' });
  assert.ok(Date.now() - started >= 150, `the writer's own list did not wait for the refresh (${Date.now() - started} ms)`);
  facts.forget();
});
