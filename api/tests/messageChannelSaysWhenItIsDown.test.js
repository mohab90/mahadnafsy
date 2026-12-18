'use strict';
// «صحة الرسايل» said «شغال» over a WhatsApp channel with 49 sent and 242 failed (200 of them «provider suspended») and an e-mail channel whose every
// message died on the SMTP login (3,444) — live dashboard test, 17 Dec 2026. The state is read on the server (lib/channelHealth.js), the card shows it,
// and a channel that is down raises one alert on the dashboard bell (not on the channel that is failing), not one every ten minutes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const created = [];
require.cache[require.resolve('../lib/notification')] = {
  id: 'notification-stub', filename: 'notification-stub', loaded: true,
  exports: { createNotification: async (...args) => { created.push(args); } },
};
const { channelState, channelHealth, alertDownChannels, ALERT_TITLE } = require('../lib/channelHealth');

test('a suspended WhatsApp provider is «واقف», with the reason in Arabic, even with some messages through', () => {
  const state = channelState({ sent: 49, died: 242, queued: 1978, errors: [
    { error: 'Instance suspended: subscription expired, renew to continue', count: 200 },
    { error: 'category_disabled', count: 30 },
    { error: 'timeout', count: 12 },
  ] });
  assert.equal(state.state, 'down');
  assert.equal(state.label, 'واقف');
  assert.equal(state.reasonCode, 'provider_suspended');
  assert.match(state.reason, /الاشتراك/);
  assert.equal(state.refused, 30, 'a closed kind is not the channel failing');
  assert.equal(state.failed, 212);
  assert.equal(state.queued, 1978);
});

test('an SMTP login refused is «واقف»: the mail password', () => {
  const state = channelState({ sent: 0, died: 3444, errors: [{ error: 'Invalid login: 535 5.7.8 Authentication failed', count: 3444 }] });
  assert.equal(state.state, 'down');
  assert.equal(state.reasonCode, 'mail_login_rejected');
  assert.match(state.reason, /كلمة السر/);
});

test('more failed than sent is «واقف»; some failures are «فيه مشاكل»; refusals alone and a quiet day are not a fault', () => {
  assert.equal(channelState({ sent: 5, died: 9, errors: [{ error: 'timeout', count: 9 }] }).state, 'down');
  assert.equal(channelState({ sent: 5, died: 9, errors: [{ error: 'timeout', count: 9 }] }).reasonCode, 'failures_dominate');
  const partial = channelState({ sent: 300, died: 12, errors: [{ error: 'timeout', count: 12 }] });
  assert.equal(partial.state, 'degraded');
  assert.equal(partial.label, 'فيه مشاكل');
  assert.equal(channelState({ sent: 300, died: 2, errors: [{ error: 'timeout', count: 2 }] }).state, 'ok');
  assert.equal(channelState({ sent: 10, died: 40, errors: [{ error: 'opted_out', count: 40 }] }).state, 'ok', 'opt-outs are the person, not the channel');
  assert.equal(channelState({}).state, 'idle');
});

test('channelHealth always answers for WhatsApp and e-mail, from one read of the outbox', async () => {
  const db = { async query(sql) {
    if (sql.includes('GROUP BY channel, last_error')) return [[{ channel: 'email', error: '535 Authentication failed', count: 7 }]];
    return [[{ channel: 'email', sent: 0, died: 7, queued: 3 }]];
  } };
  const health = await channelHealth(db, 't1');
  assert.equal(health.email.state, 'down');
  assert.equal(health.whatsapp.state, 'idle');
});

test('a down channel raises one dashboard alert per cause, not one per run', async () => {
  created.length = 0;
  let already = null;
  const lookups = [];
  const db = { async query(sql, params) { lookups.push({ sql, params }); return [[already]]; } };
  const health = { whatsapp: channelState({ sent: 1, died: 200, errors: [{ error: 'account suspended', count: 200 }] }), email: channelState({ sent: 10 }) };
  assert.deepEqual(await alertDownChannels(db, 't1', { health }), ['whatsapp']);
  assert.equal(created.length, 1);
  const [type, title, message, data] = created[0];
  assert.equal(type, 'alert', 'the bell, not WhatsApp or e-mail');
  assert.equal(title, ALERT_TITLE('whatsapp'));
  assert.match(message, /الاشتراك/);
  assert.equal(data.reasonCode, 'provider_suspended');
  assert.match(data.path, /^\/dashboard\/campaigns\?section=health$/);
  assert.match(lookups[0].sql, /read_at IS NULL/);
  assert.match(lookups[0].params[2], /"reasonCode":"provider_suspended"/);
  already = { id: 'n1' };
  assert.deepEqual(await alertDownChannels(db, 't1', { health }), [], 'still unread or raised today: not again');
  assert.equal(created.length, 1);
});

test('the summary route sends the state, and the card shows it rather than «شغال» on sent alone', () => {
  const route = fs.readFileSync(path.join(__dirname, '..', 'routes', 'messaging-channels.js'), 'utf8');
  assert.match(route, /health\s*}/);
  const card = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'pages', 'dashboard', 'tabs', 'messaging', 'health', 'ChannelHealthCard.tsx'), 'utf8');
  assert.match(card, /stateOf\(/);
  const scheduler = fs.readFileSync(path.join(__dirname, '..', 'lib', 'backgroundScheduler.js'), 'utf8');
  assert.match(scheduler, /alertDownChannels/);
  assert.match(scheduler, /alertOverdueUrgentConsultations/);
});
