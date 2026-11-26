'use strict';

// C2 (review of 25 Nov 2026): a Messenger/Instagram event for a Page no channel of ours holds was recorded under the request's tenant (the default institute). It is
// logged and dropped; a Page that a channel holds is recorded on its own tenant; Instagram, which names its account and not the Page, keeps the tenant's own Messenger
// channel and with none is dropped too.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.FB_VERIFY_TOKEN = 'fb-verify-test';
process.env.FB_APP_SECRET = 'fb-secret-test';

const stub = (rel, exports) => {
  const file = require.resolve(rel);
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
stub('../lib/db', { pool: { query: async () => [[]] }, cached: async (_k, _t, fn) => fn(), cacheInvalidate() {}, requireDb: (_q, _s, n) => n(), isDbDown: () => false });
stub('../lib/facebookLeadAds', { getFbLeadConfig: async () => ({}) });
stub('../lib/connectorEvents', { enqueueConnectorEvent: async () => ({ id: 'e', duplicate: false, status: 'pending' }), drainConnectorEvents: async () => {} });
stub('../lib/facebookLeadEvents', { processFacebookLeadEvent: async () => {} });
let sendable = { row: { id: 'ch-own' } };
stub('../lib/messagingChannels', {
  getSendableChannel: async () => sendable,
  channelByExternalId: async pageId => (pageId === 'page-known' ? { id: 'ch-known', tenant_id: 'tenant-other' } : null),
});
const realMessenger = require('../lib/messenger');
const recorded = [];
stub('../lib/messenger', { ...realMessenger, recordInboundMessenger: async message => { recorded.push(message); return { recorded: true }; } });
const { recordMessengerPayload } = require('../routes/messenger-webhook');

const event = (object, id) => ({ object, entry: [{ id, messaging: [{ sender: { id: 'psid-1' }, timestamp: 1, message: { mid: `m-${id}`, text: 'مرحبا' } }] }] });

test('a Page no channel holds is dropped, a known one is recorded on its own tenant', async () => {
  recorded.length = 0;
  assert.equal(await recordMessengerPayload(event('page', 'page-stranger'), 'tenant-default'), 0);
  assert.equal(recorded.length, 0, 'nothing is recorded under the default institute');
  assert.equal(await recordMessengerPayload(event('page', 'page-known'), 'tenant-default'), 1);
  assert.equal(recorded[0].tenantId, 'tenant-other');
  assert.equal(recorded[0].channelId, 'ch-known');
});

test('Instagram keeps the tenant\'s own Messenger channel, and with none is dropped', async () => {
  recorded.length = 0;
  assert.equal(await recordMessengerPayload(event('instagram', 'ig-account'), 'tenant-default'), 1);
  assert.equal(recorded[0].channelId, 'ch-own');
  sendable = null;
  recorded.length = 0;
  assert.equal(await recordMessengerPayload(event('instagram', 'ig-account'), 'tenant-default'), 0);
  assert.equal(recorded.length, 0);
});
