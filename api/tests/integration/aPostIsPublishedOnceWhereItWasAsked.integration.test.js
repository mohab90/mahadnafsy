'use strict';
/**
 * 30 Nov 2026: a post is written, scheduled and published on the Facebook page and Instagram, over HTTP and a real MariaDB with Meta replaced by a fake. Nothing is ever
 * published twice: a lost answer is «unknown» and stays, a refusal goes again only when asked. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
process.env.SOCIAL_POLL_MS = '1';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-social-it';
const IMG = `/api/media/${T}/${'a'.repeat(24)}.webp`;
let pool; let app; let boss; let rep; let publisher; let calls = []; let answers = {};
const channels = require('../../lib/messagingChannels');
const realChannel = channels.getSendableChannel; const realFetch = global.fetch;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  publisher = require('../../lib/socialPublisher');
  await ensureTenant(pool, T);
  app = await startApp(pool);
  boss = await signInStaff(pool, app, { tenantId: T, id: 'st-so', role: 'MARKETING_MANAGER', permissions: null });
  rep = await signInStaff(pool, app, { tenantId: T, id: 'st-so-2', role: 'SALES', permissions: ['view_leads', 'manage_payments'] });
  channels.getSendableChannel = async () => ({ row: { id: 'c' }, credentials: { pageAccessToken: 'TOK', pageId: 'PAGE' } });
  global.fetch = async (url, init) => {
    const address = String(url);
    if (!address.startsWith('https://graph.facebook.com/')) return realFetch(url, init);
    const path = address.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '').split('?')[0];
    calls.push({ path, body: Object.fromEntries(new URLSearchParams(init?.body || '')) });
    const answer = answers[path];
    if (answer === 'lost') throw new Error('timeout');
    const json = answer || { 'PAGE/feed': { id: 'PAGE_1' }, 'PAGE/photos': { id: 'ph', post_id: 'PAGE_2' }, PAGE: { instagram_business_account: { id: 'IG' } }, 'IG/media': { id: 'BOX' }, BOX: { status_code: 'FINISHED' }, 'IG/media_publish': { id: 'IGPOST' } }[path];
    return { ok: !json?.error, status: json?.error ? 400 : 200, json: async () => json };
  };
});
beforeEach(() => { calls = []; answers = {}; });
after(async () => {
  global.fetch = realFetch; channels.getSendableChannel = realChannel;
  if (!ENABLED) return;
  if (app) await app.close();
  await pool.end().catch(() => {});
});

const post = (body, session = boss) => app.call('POST', '/api/admin/social-posts', { session, body: { message: 'عرض جديد', targets: ['facebook'], ...body } });
const read = async id => { const [[row]] = await pool.query('SELECT status, results FROM social_posts WHERE id=?', [id]); return { status: row.status, results: JSON.parse(row.results || '{}') }; };
const went = path => calls.filter(call => call.path === path).length;

test('who may publish: the marketing manager; a rep may not read or write; what is not whole is refused', { skip }, async () => {
  assert.equal((await post({}, rep)).status, 403);
  assert.equal((await app.call('GET', '/api/admin/social-posts', { session: rep })).status, 403);
  for (const bad of [{ targets: [] }, { targets: ['tiktok'] }, { message: ' ' }, { targets: ['instagram'] }, { imageUrl: 'https://evil.test/x.jpg' }, { scheduledAt: '2020-01-01T00:00:00Z' }, { targets: ['instagram'], imageUrl: IMG, message: 'x'.repeat(2201) }]) {
    assert.equal((await post(bad)).status, 400, JSON.stringify(bad).slice(0, 80));
  }
});

test('a scheduled post waits for its hour, is edited and cancelled before it, and not after', { skip }, async () => {
  const { body: { id } } = await post({ scheduledAt: new Date(Date.now() + 3600_000).toISOString() });
  await publisher.publishDue(pool);
  assert.equal(calls.length, 0);
  assert.equal((await app.call('PUT', `/api/admin/social-posts/${id}`, { session: boss, body: { message: 'تعديل', targets: ['facebook'], scheduledAt: new Date(Date.now() + 7200_000).toISOString() } })).status, 200);
  assert.equal((await app.call('POST', `/api/admin/social-posts/${id}/cancel`, { session: boss, body: {} })).status, 200);
  assert.equal((await app.call('POST', `/api/admin/social-posts/${id}/cancel`, { session: boss, body: {} })).status, 409);
});

test('due, it goes once to each place asked — two processes at once included — the picture as JPEG', { skip }, async () => {
  const { body: { id } } = await post({ targets: ['facebook', 'instagram'], imageUrl: IMG });
  await Promise.all([publisher.publishDue(pool), publisher.publishDue(pool)]);
  await publisher.publishDue(pool);
  assert.deepEqual([went('PAGE/photos'), went('IG/media'), went('IG/media_publish')], [1, 1, 1]);
  assert.match(calls.find(call => call.path === 'IG/media').body.image_url, new RegExp(`/api/social-image/${T}/a{24}\\.jpg$`));
  const row = await read(id);
  assert.deepEqual([row.status, row.results.facebook.id, row.results.instagram.id], ['PUBLISHED', 'PAGE_2', 'IGPOST']);
  assert.equal((await app.call('PUT', `/api/admin/social-posts/${id}`, { session: boss, body: { message: 'x', targets: ['facebook'] } })).status, 409);
});

test('a refusal is told in Meta\'s words; tried again, only the refused place is sent', { skip }, async () => {
  answers['IG/media_publish'] = { error: { message: 'no permission', code: 10 } };
  const { body: { id } } = await post({ targets: ['facebook', 'instagram'], imageUrl: IMG });
  await publisher.publishDue(pool);
  const row = await read(id);
  assert.deepEqual([row.status, row.results.facebook.state, row.results.instagram.state], ['PARTIAL', 'PUBLISHED', 'FAILED']);
  assert.match(row.results.instagram.error, /no permission.*10/);
  answers = {}; calls = [];
  assert.equal((await app.call('POST', `/api/admin/social-posts/${id}/retry`, { session: boss, body: {} })).status, 200);
  await publisher.publishDue(pool);
  assert.deepEqual([went('PAGE/photos'), went('IG/media_publish'), (await read(id)).status], [0, 1, 'PUBLISHED']);
});

test('a lost answer may have been published: it is unknown, and neither the clock nor the retry sends it again', { skip }, async () => {
  answers['PAGE/feed'] = 'lost';
  const { body: { id } } = await post({});
  await publisher.publishDue(pool);
  assert.equal((await read(id)).results.facebook.state, 'UNKNOWN');
  answers = {}; calls = [];
  await publisher.publishDue(pool);
  assert.equal((await app.call('POST', `/api/admin/social-posts/${id}/retry`, { session: boss, body: {} })).status, 409);
  assert.equal(calls.length, 0);
});

test('a page with no Instagram says so, and a picture no post holds is not served', { skip }, async () => {
  answers.PAGE = { id: 'PAGE' };
  const { body: { id } } = await post({ targets: ['instagram'], imageUrl: IMG });
  await publisher.publishDue(pool);
  const row = await read(id);
  assert.equal(row.status, 'FAILED');
  assert.match(row.results.instagram.error, /مش مربوط/);
  assert.equal((await app.call('GET', `/api/social-image/${T}/${'b'.repeat(24)}.jpg`)).status, 404);
});

test('a picture a post holds is served to Meta as a JPEG', { skip }, async () => {
  const png = await require('sharp')({ create: { width: 40, height: 40, channels: 3, background: '#336699' } }).png().toBuffer();
  const { url: stored } = await require('../../lib/mediaImages').storeMediaImage({ tenantId: T, dataUrl: 'data:image/png;base64,' + png.toString('base64'), kind: 'cover' });
  const address = publisher.imageAddress(stored);
  const open = () => realFetch(app.base + new URL(address).pathname);
  assert.equal((await open()).status, 404, 'no post holds it yet');
  assert.equal((await post({ imageUrl: stored, scheduledAt: new Date(Date.now() + 3600_000).toISOString() })).status, 200);
  const answer = await open();
  assert.deepEqual([answer.status, answer.headers.get('content-type')], [200, 'image/jpeg']);
  assert.equal(Buffer.from(await answer.arrayBuffer()).subarray(0, 3).toString('hex'), 'ffd8ff');
});
