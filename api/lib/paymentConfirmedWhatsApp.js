'use strict';

/**
 * «رسايل تلقائية من أرقام محددة» (19 Nov 2026): two sending numbers — one for customer service, one for Dokki — chosen in
 * «قنوات المراسلة ← الإرسال التلقائي» (tenant setting 'whatsapp_senders'), and a WhatsApp to every client whose payment is
 * confirmed: a Dokki payment from the Dokki number, any other from customer service's.
 *
 * A NEW client of the online branch (no paid payment before this one, no live site account) is also sent a personal link that
 * opens their account on the site with their course in it (routes/siteActivation.js): a random token, only its hash kept,
 * valid ACTIVATION_DAYS, spent once.
 *
 * Called from lib/paymentReceipt.js queuePaymentReceipt, which every path that confirms a payment already calls, and from the three
 * routes that wrote their own plain confirmation (confirmPaymentByWhatsApp: while this is on, it replaces theirs). Queued in
 * message_outbox (never sent inline) under one dedupe key per payment, so a payment is messaged once whichever path confirms
 * it, however many times. Kind 'payment', so the owner's switch for payment messages («صحة الرسايل») still decides whether it
 * leaves; a number that wrote «ستوب» is not written to.
 */

const { createHash, randomBytes } = require('crypto');
const { pool } = require('./db');
const outbox = require('./outbox');
const { uuidv4 } = require('./id');
const logger = require('./logger');
const { getTenantSetting } = require('./tenantSettings');
const { isRealPhone, toDialable } = require('./phoneNumber');
const { isSuppressed } = require('./marketingConsent');

const SETTING = 'whatsapp_senders';
const ACTIVATION_DAYS = 7;
const REF_TYPE = 'payment_confirmed';
const SITE = () => String(process.env.CLIENT_URL || 'https://mahadnafsy.com').replace(/\/+$/, '');

const DEFAULT_TEMPLATES = Object.freeze({
  confirmed: 'أهلاً {الاسم} 👋\nدفعتك {المبلغ} لـ«{الكورس}» اتأكدت ✅\nشكراً لثقتك في معهد الدراسات النفسية.',
  onlineNew: 'أهلاً {الاسم} 👋\nدفعتك لـ«{الكورس}» اتأكدت ✅\nفعّل حسابك على موقع المعهد من الرابط ده، وهتلاقي الكورس بتاعك جاهز:\n{الرابط}\nالرابط ليك انت بس، وصالح {الأيام} أيام.',
});

/** The saved choice, with every field present. */
function sendersOf(saved) {
  const value = saved && typeof saved === 'object' ? saved : {};
  const text = (input, fallback) => (typeof input === 'string' && input.trim() ? input.trim().slice(0, 1500) : fallback);
  return {
    customerServiceChannelId: value.customerServiceChannelId ? String(value.customerServiceChannelId) : null,
    dokkiChannelId: value.dokkiChannelId ? String(value.dokkiChannelId) : null,
    paymentConfirmed: {
      enabled: value.paymentConfirmed?.enabled === true,
      template: text(value.paymentConfirmed?.template, DEFAULT_TEMPLATES.confirmed),
      onlineNewTemplate: text(value.paymentConfirmed?.onlineNewTemplate, DEFAULT_TEMPLATES.onlineNew),
    },
  };
}
const readSenders = async (tenantId, db = pool) => sendersOf(await getTenantSetting(SETTING, { tenantId, fallback: {}, db }));

/** Which number writes to this client: Dokki's to a Dokki client, customer service's to anyone else (null: the default channel). */
const senderFor = (senders, branch) => (String(branch || '').toUpperCase() === 'DAQQI' ? senders.dokkiChannelId : senders.customerServiceChannelId);

/** {الاسم}, {الكورس}, … filled in; an unknown one is left as written. */
const fill = (template, values) => String(template).replace(/\{([^{}]{1,20})\}/g, (whole, key) => (values[key] != null ? String(values[key]) : whole));

const hashToken = token => createHash('sha256').update(String(token || '')).digest('hex');

const dedupeKeyOf = paymentId => `payment-confirmed-wa:${paymentId}`;

/**
 * Queue the message for one confirmed payment. Never throws. Returns what happened, for the log and the tests:
 * { queued: true, kind: 'confirmed'|'onlineNew' } or { queued: false, reason }.
 */
async function queuePaymentConfirmedWhatsApp(tenantId, paymentId, db = pool, { readSetting = readSenders } = {}) {
  try {
    const senders = await readSetting(tenantId, db);
    if (!senders.paymentConfirmed.enabled) return { queued: false, reason: 'off' };
    const [[payment]] = await db.query(
      `SELECT p.id, p.subscriber_id, p.amount, p.currency, p.status, p.created_at, p.branch AS payment_branch, p.item_title,
              s.name, s.phone, s.branch, s.firebase_uid, COALESCE(c.title, b.title) AS title,
              EXISTS (SELECT 1 FROM users u WHERE u.id = s.firebase_uid AND u.tenant_id = s.tenant_id AND u.is_active = 1) AS has_account
         FROM payments p
         JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id AND s.deleted_at IS NULL
         LEFT JOIN courses c ON c.id = p.course_id AND c.tenant_id = p.tenant_id
         LEFT JOIN bundles b ON b.id = p.bundle_id AND b.tenant_id = p.tenant_id
        WHERE p.id = ? AND p.tenant_id = ? AND p.deleted_at IS NULL LIMIT 1`, [paymentId, tenantId]);
    if (!payment || payment.status !== 'paid' || !(Number(payment.amount) > 0)) return { queued: false, reason: 'not_paid' };
    if (!isRealPhone(payment.phone)) return { queued: false, reason: 'no_phone' };
    const phone = toDialable(payment.phone) || payment.phone;
    const dedupeKey = dedupeKeyOf(payment.id);
    const [[already]] = await db.query('SELECT id FROM message_outbox WHERE tenant_id=? AND dedupe_key=? LIMIT 1', [tenantId, dedupeKey]);
    if (already) return { queued: false, reason: 'already' };
    if (await isSuppressed(tenantId, 'whatsapp', phone, db)) return { queued: false, reason: 'opted_out' };

    const branch = String(payment.payment_branch || payment.branch || '').toUpperCase();
    const values = {
      'الاسم': String(payment.name || '').trim().split(/\s+/)[0] || 'حضرتك',
      'الكورس': payment.title || payment.item_title || 'الكورس',
      'المبلغ': `${Number(payment.amount).toLocaleString('en-US')} ${({ SAR: 'ر.س', USD: '$' })[String(payment.currency || 'EGP').toUpperCase()] || 'ج.م'}`,
      'الأيام': ACTIVATION_DAYS,
    };
    let kind = 'confirmed';
    if (branch.startsWith('ONLINE') && Number(payment.has_account) !== 1) {
      const [[earlier]] = await db.query(
        `SELECT id FROM payments WHERE tenant_id=? AND subscriber_id=? AND status='paid' AND deleted_at IS NULL AND id<>? AND created_at <= ? LIMIT 1`,
        [tenantId, payment.subscriber_id, payment.id, payment.created_at]);
      if (!earlier) kind = 'onlineNew';
    }
    if (kind === 'onlineNew') {
      const token = randomBytes(24).toString('base64url');
      // One link per payment (unique key): a second confirmation racing this one stops here instead of replacing the token.
      try {
        await db.query(
          `INSERT INTO site_activation_links (id, tenant_id, subscriber_id, payment_id, token_hash, expires_at)
           VALUES (?,?,?,?,?, DATE_ADD(NOW(), INTERVAL ? DAY))`,
          [uuidv4(), tenantId, payment.subscriber_id, payment.id, hashToken(token), ACTIVATION_DAYS]);
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') return { queued: false, reason: 'already' };
        throw error;
      }
      values['الرابط'] = `${SITE()}/activate?t=${token}`;
    }
    const message = fill(kind === 'onlineNew' ? senders.paymentConfirmed.onlineNewTemplate : senders.paymentConfirmed.template, values);
    try {
      await outbox.enqueue({
        channel: 'whatsapp', recipient: phone, channelId: senderFor(senders, branch),
        payload: { message, category: 'payment' },
        tenantId, dedupeKey, refType: REF_TYPE, refId: payment.id,
      }, db);
    } catch (error) {
      // The link was made for a message that was never queued: leave none behind, or the retry stops at it («already»).
      if (kind === 'onlineNew') await db.query('DELETE FROM site_activation_links WHERE tenant_id=? AND payment_id=? AND used_at IS NULL', [tenantId, payment.id]).catch(() => {});
      throw error;
    }
    return { queued: true, kind };
  } catch (error) {
    logger.warn('[payment-confirmed-wa] not queued', { paymentId, error: error.message });
    return { queued: false, reason: 'error' };
  }
}

/**
 * A route's own plain «تم تأكيد دفعتك» (`legacySend`), or — while the owner has the branch-number message on — this one instead,
 * so a client is never written to twice for one payment.
 */
async function confirmPaymentByWhatsApp(tenantId, paymentId, legacySend, db = pool) {
  const senders = await readSenders(tenantId, db).catch(() => null);
  if (!senders?.paymentConfirmed.enabled) return legacySend();
  return queuePaymentConfirmedWhatsApp(tenantId, paymentId, db, { readSetting: async () => senders });
}

/** The last messages it queued, with how each went — for «الإرسال التلقائي». */
async function recentLog(tenantId, { limit = 50 } = {}, db = pool) {
  const [rows] = await db.query(
    `SELECT o.id, o.status, o.recipient, o.last_error, o.created_at, o.sent_at, o.channel_id, o.ref_id AS payment_id,
            s.name AS client_name, s.client_code, s.branch
       FROM message_outbox o
       LEFT JOIN payments p ON p.id = o.ref_id AND p.tenant_id = o.tenant_id
       LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
      WHERE o.tenant_id = ? AND o.ref_type IN (?, ?)
      ORDER BY o.created_at DESC LIMIT ?`, [tenantId, REF_TYPE, 'live_stream', Math.min(200, Math.max(1, limit))]);
  const [[totals]] = await db.query(
    `SELECT SUM(status='sent') AS sent, SUM(status IN ('failed','dead')) AS failed, SUM(status IN ('pending','processing')) AS waiting
       FROM message_outbox WHERE tenant_id=? AND ref_type IN (?, ?)`, [tenantId, REF_TYPE, 'live_stream']);
  return {
    rows,
    totals: { sent: Number(totals?.sent) || 0, failed: Number(totals?.failed) || 0, waiting: Number(totals?.waiting) || 0 },
  };
}

module.exports = {
  SETTING, ACTIVATION_DAYS, DEFAULT_TEMPLATES, sendersOf, readSenders, senderFor, fill, hashToken, dedupeKeyOf,
  queuePaymentConfirmedWhatsApp, confirmPaymentByWhatsApp, recentLog,
};
