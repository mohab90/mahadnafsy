'use strict';

// Every lead the system registers is told to Meta's pixel (9 Dec 2026, the owner: «لما العميل يعمل تسجيل ليد من اي مكان في السيستم البيكسل يقرا»):
// a WhatsApp or Messenger first message, a lead typed in by staff, a consultation booking, a sign-up, the assistant, a sheet that is not Meta's own form.

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-meta-capi-system-lead-0123456789-abcdefgh';

let settingsRow = null;
const query = async (sql) => (/FROM tenant_settings/.test(sql) ? [[settingsRow].filter(Boolean)] : [[]]);
const file = require.resolve('../lib/db');
require.cache[file] = { id: file, filename: file, loaded: true, exports: {
  pool: { query, execute: query }, cached: async (_k, _t, fn) => fn(), cacheInvalidate() {}, requireDb: (_q, _s, n) => n(), isDbDown: () => false,
} };

const metaCapi = require('../lib/metaCapi');
const { read } = require('./support/repo');

const calls = [];
globalThis.fetch = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => ({ events_received: 1 }) }; };
const TENANT = 'tenant-default';
const configure = settings => { metaCapi.invalidateConfig(TENANT); calls.length = 0; settingsRow = settings ? { config_json: JSON.stringify(settings) } : null; delete process.env.META_CAPI_TOKEN; };

test('a WhatsApp lead is one Lead under the lead\'s own id, from a chat, with the number hashed', async () => {
  configure({ metaCapi: { pixelId: '555000111', accessToken: 'own-token' } });
  const outcome = await metaCapi.trackSystemLead({ tenantId: TENANT, leadId: 'L-1', name: 'Mona Ali', phone: '01012345678', channel: 'whatsapp' });
  assert.equal(outcome.sent, true);
  const [event] = calls[0].body.data;
  assert.equal(event.event_name, 'Lead');
  assert.equal(event.event_id, 'lead-L-1');
  assert.equal(event.action_source, 'chat');
  assert.equal(event.custom_data.lead_channel, 'whatsapp');
  assert.match(event.user_data.ph[0], /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(event).includes('01012345678'), 'the number leaves hashed only');
});

test('each channel names its own source, and nothing is sent without a lead or without the setup', async () => {
  configure({ metaCapi: { pixelId: '555000111', accessToken: 'own-token' } });
  for (const [channel, source] of [['staff', 'other'], ['sheet', 'other'], ['signup', 'system_generated'], ['messenger', 'chat'], ['assistant', 'chat']]) {
    calls.length = 0;
    await metaCapi.trackSystemLead({ tenantId: TENANT, leadId: `L-${channel}`, channel });
    assert.equal(calls[0].body.data[0].action_source, source, channel);
  }
  calls.length = 0;
  assert.deepEqual(await metaCapi.trackSystemLead({ tenantId: TENANT }), { sent: false, reason: 'no_lead' });
  configure(null);
  assert.equal((await metaCapi.trackSystemLead({ tenantId: TENANT, leadId: 'L-2' })).reason, 'not_configured');
  assert.equal(calls.length, 0);
});

test('every place a lead is made tells the pixel; a Meta lead-form row does not go back to Meta', () => {
  const places = {
    'api/lib/whatsappInbound.js': "channel: 'whatsapp'", 'api/lib/messenger.js': "'messenger'", 'api/lib/registrationLead.js': "channel: 'signup'",
    'api/lib/customerAiTools.js': "channel: 'assistant'", 'api/lib/sheets.js': "channel: 'sheet'", 'api/routes/admin/leads/write.js': "channel: 'staff'",
    'api/routes/core/catalog.js': "contentName: 'consultation'",
  };
  for (const [rel, mark] of Object.entries(places)) {
    const source = read(rel);
    assert.ok(source.includes('trackSystemLead') && source.includes(mark), rel);
  }
  assert.match(read('api/lib/sheets.js'), /if \(!ad\?\.leadId\) void require\('\.\/metaCapi'\)\.trackSystemLead/);
  assert.ok(!read('api/lib/facebookLeadEvents.js').includes('trackSystemLead'));
});
