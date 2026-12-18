'use strict';

// «صحة الرسايل» (17 Dec 2026 live test): both cards read «شغال» while WhatsApp had sent 49 and lost 242 in a day — 200 of them because the provider
// suspended the account until the subscription is renewed — and e-mail had lost 3,444 because the mail server refuses the password. The card judged
// «working» as «nothing died, or something was sent», so one message through was enough to call a channel that lost five of every six healthy.
//
// This is the one reading of a channel's last 24 hours, for the card (routes/messaging-channels.js outbox/summary) and for the alert the dashboard raises
// when a channel is down (alertDownChannels, run by lib/backgroundScheduler.js). Pure where it can be, so it is tested as it is.
//
//   down      the provider stopped the service or the mail server refuses the login (it will not come back by itself), or failures dominate
//   degraded  part of what was sent failed for a reason the channel owns
//   ok        nothing of the channel's own failed, or a negligible share
//   idle      nothing sent or lost in the window

const { createNotification } = require('./notification');

/** Dead on purpose, not the channel failing: a closed kind, an opt-out, a wrong number or a recipient the server refused (lib/outbox.js, lib/opsWatchdog.js). */
const NOT_THE_CHANNEL = /category_disabled|موقوف|opted_out|ستوب|invalid_number|undialable_phone|No recipients defined|did not accept the intended recipient/i;

/** The causes that stop a whole channel until somebody acts, in the words the card and the alert show. */
const BLOCKING = [
  { code: 'provider_suspended', test: /suspend|expired|not paid|unpaid|renew|subscription|payment required|موقف الخدمة|جدد الاشتراك/i,
    reason: 'مزود الواتساب موقف الخدمة لحد ما الاشتراك يتجدد — جدّد الاشتراك وبعدين ابعت المتعطل.' },
  { code: 'mail_login_rejected', test: /\b535\b|authentication failed|invalid login|EAUTH|username and password not accepted|auth.*(fail|reject)/i,
    reason: 'سيرفر الإيميل رافض كلمة السر — «الإعدادات ← البريد»: حط كلمة السر الصح واعمل إرسال تجربة.' },
  { code: 'not_configured', test: /not_configured/i, reason: 'القناة مش متظبطة — اربطها من «قنوات الرسائل».' },
];

const DEGRADED_SHARE = 0.1; // a tenth of what left failed for the channel's own reason
const DEGRADED_MIN = 10;     // or this many at least, whatever the share

const STATE_LABEL = Object.freeze({ ok: 'شغال', degraded: 'فيه مشاكل', down: 'واقف', idle: 'مفيش إرسال' });

/** The blocking cause an error message names, or null. */
function blockingCause(error) {
  const text = String(error || '');
  if (!text || NOT_THE_CHANNEL.test(text)) return null;
  return BLOCKING.find(cause => cause.test.test(text)) || null;
}

/**
 * One channel's state from its last 24 hours.
 * @param {{ sent?: number, died?: number, queued?: number, errors?: Array<{ error: string, count: number }> }} day
 * @returns {{ state: 'ok'|'degraded'|'down'|'idle', label: string, reasonCode: string|null, reason: string|null, sent: number, failed: number, refused: number, queued: number }}
 */
function channelState({ sent = 0, died = 0, queued = 0, errors = [] } = {}) {
  const sentN = Number(sent) || 0;
  const diedN = Number(died) || 0;
  // What died for the channel's own reason; a message refused on purpose (closed kind, opt-out, wrong number) is not a fault of the channel.
  const refused = (errors || []).filter(row => NOT_THE_CHANNEL.test(String(row.error || ''))).reduce((sum, row) => sum + (Number(row.count) || 0), 0);
  const failed = Math.max(0, diedN - Math.min(refused, diedN));
  const blocking = (errors || [])
    .map(row => ({ cause: blockingCause(row.error), count: Number(row.count) || 0 }))
    .filter(row => row.cause && row.count > 0)
    .sort((a, b) => b.count - a.count)[0];
  const base = { sent: sentN, failed, refused: Math.min(refused, diedN), queued: Number(queued) || 0 };
  const answer = (state, reasonCode = null, reason = null) => ({ state, label: STATE_LABEL[state], reasonCode, reason, ...base });
  if (blocking) return answer('down', blocking.cause.code, blocking.cause.reason);
  if (failed > 0 && failed >= sentN) {
    return answer('down', 'failures_dominate', `آخر 24 ساعة: ${failed} رسالة فشلت قصاد ${sentN} اتبعتت — القناة مش بتوصّل. شوف الأسباب تحت.`);
  }
  if (failed > 0 && (failed >= DEGRADED_MIN || failed / (failed + sentN) >= DEGRADED_SHARE)) {
    return answer('degraded', 'partial_failures', `جزء من الرسايل بيفشل: ${failed} من ${failed + sentN} في آخر 24 ساعة.`);
  }
  if (!sentN && !diedN) return answer('idle');
  return answer('ok');
}

/** The last 24 hours of every channel, read once: { whatsapp: { sent, died, queued, errors }, email: {...} }. */
async function readChannelDays(db, tenantId) {
  const [counts] = await db.query(
    `SELECT channel, SUM(status='dead') AS died, SUM(status='sent') AS sent, SUM(status IN ('pending','processing','failed')) AS queued
       FROM message_outbox
      WHERE tenant_id=? AND created_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)
      GROUP BY channel`,
    [tenantId]);
  const [errors] = await db.query(
    `SELECT channel, last_error AS error, COUNT(*) AS count
       FROM message_outbox
      WHERE tenant_id=? AND status='dead' AND last_error IS NOT NULL AND created_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)
      GROUP BY channel, last_error ORDER BY count DESC LIMIT 40`,
    [tenantId]);
  const days = {};
  for (const row of counts) days[row.channel] = { sent: Number(row.sent) || 0, died: Number(row.died) || 0, queued: Number(row.queued) || 0, errors: [] };
  for (const row of errors) (days[row.channel] ||= { sent: 0, died: 0, queued: 0, errors: [] }).errors.push({ error: row.error, count: Number(row.count) || 0 });
  return days;
}

/** Each channel's state, for the card: { whatsapp: channelState, email: channelState, ... }. */
async function channelHealth(db, tenantId) {
  const days = await readChannelDays(db, tenantId);
  const out = {};
  for (const channel of new Set(['whatsapp', 'email', ...Object.keys(days)])) out[channel] = channelState(days[channel] || {});
  return out;
}

const CHANNEL_LABEL = { whatsapp: 'الواتساب', email: 'الإيميل', messenger: 'الماسنجر', sms: 'الرسايل النصية' };
const ALERT_TITLE = channel => `🚨 ${CHANNEL_LABEL[channel] || channel} واقف — الرسايل مش بتوصل للعملاء`;

/**
 * A channel that is down raises one dashboard notification (type 'alert': the administration's bell, lib/notificationAudience.js) — not a WhatsApp or an
 * e-mail, which are the very channels that fail. Once per channel and cause while it stays unread, and at most once a day: the same outage is not
 * announced every ten minutes. Returns the channels alerted.
 */
async function alertDownChannels(db, tenantId, { health = null } = {}) {
  const states = health || await channelHealth(db, tenantId);
  const alerted = [];
  for (const [channel, state] of Object.entries(states)) {
    if (state.state !== 'down') continue;
    const title = ALERT_TITLE(channel);
    const [[dupe]] = await db.query(
      `SELECT n.id FROM notifications n
        WHERE n.tenant_id=? AND n.type='alert' AND n.title=?
          AND (n.created_at > DATE_SUB(NOW(), INTERVAL 1 DAY) OR (n.read_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id=n.id AND r.tenant_id=n.tenant_id)))
          AND n.data_json LIKE ?
        LIMIT 1`,
      [tenantId, title, `%"reasonCode":"${state.reasonCode}"%`]);
    if (dupe) continue;
    await createNotification('alert', title,
      `${state.reason} (آخر 24 ساعة: ${state.sent} اتبعتت، ${state.failed} فشلت، ${state.queued} مستنية).`,
      { channel, reasonCode: state.reasonCode, path: '/dashboard/campaigns?section=health', pathLabel: 'افتح صحة الرسايل' }, tenantId);
    alerted.push(channel);
  }
  return alerted;
}

module.exports = { NOT_THE_CHANNEL, BLOCKING, STATE_LABEL, blockingCause, channelState, readChannelDays, channelHealth, alertDownChannels, ALERT_TITLE };
