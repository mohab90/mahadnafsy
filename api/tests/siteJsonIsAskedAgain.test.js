'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '../../tools/siteJson.mjs')).href);
const answering = (...answers) => {
  const calls = { n: 0 };
  return { calls, fetchImpl: async () => {
    const next = answers[Math.min(calls.n++, answers.length - 1)];
    if (next instanceof Error) throw next;
    return { ok: next === 200, status: next, json: async () => ({ items: [1] }) };
  } };
};
const quick = { waits: [1, 1], sleep: async () => {} };

test('a lost connection and a busy server are asked again, then read', async () => {
  const { readSiteJson } = await load();
  const site = answering(new Error('fetch failed'), 503, 200);
  assert.deepEqual(await readSiteJson('https://x/api', { ...quick, fetchImpl: site.fetchImpl }), { items: [1] });
  assert.equal(site.calls.n, 3);
});

test('a page that does not exist is final', async () => {
  const { readSiteJson } = await load();
  const site = answering(404);
  await assert.rejects(readSiteJson('https://x/api', { ...quick, fetchImpl: site.fetchImpl }), /HTTP 404/);
  assert.equal(site.calls.n, 1);
});

test('a site that never answers still stops the release', async () => {
  const { readSiteJson } = await load();
  const site = answering(new Error('fetch failed'));
  await assert.rejects(readSiteJson('https://x/api', { ...quick, fetchImpl: site.fetchImpl }), /fetch failed/);
  assert.equal(site.calls.n, 3);
});
