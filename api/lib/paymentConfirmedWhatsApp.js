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
 *
 * «ترحيب بحجز أونلاين جديد» (the owner, 4 Dec 2026): the client's FIRST confirmed payment for an online course or track gets, instead, the welcome — how much they
 * paid of the course's total (lib/clientMoney.js, the one answer) and a link of their own: the activation link (since 7 Dec 2026 for every client,
 * with an account too — email, its code, the password, their dashboard). Kind 'online_welcome', its own switch (not the new-subscriber greeting's 'welcome'), so it can leave while payment messages stay shut.
 */

const { createHash, randomBytes } = require('crypto');
const { pool } = require('./db');
const outbox = require('./outbox');
const { uuidv4 } = require('./id');
const logger = require('./logger');
const { getTenantSetting } = require('./tenantSettings');
const { isRealPhone, toDialable } = require('./phoneNumber');
const { isSuppressed } = require('./marketingConsent');
const { clientMoney, cents } = require('./clientMoney');
const { ITEM_PAYMENT_SQL, isItemPaymentType } = require('./agreedPrice');

const auto = require('./autoMessages');
const { SETTING, ACTIVATION_DAYS, DEFAULT_TEMPLATES, sendersOf, senderFor, fill } = auto;
const REF_TYPE = 'payment_confirmed';
const SITE = () => String(process.env.CLIENT_URL || 'https://mahadnafsy.com').replace(/\/+$/, '');

const readSenders = async (tenantId, db = pool) => sendersOf(await getTenantSetting(SETTING, { tenantId, fallback: {}, db }));
const paymentOn = senders => senders.messages.some(message => (message.trigger === 'payment_confirmed' || message.trigger === 'online_welcome') && message.enabled);

const hashToken = token => createHash('sha256').update(String(token || '')).digest('hex');

const dedupeKeyOf = paymentId => `payment-confirmed-wa:${paymentId}`;

/**
 * Queue the message for one confirmed payment. Never throws. Returns what happened, for the log and the tests:
 * { queued: true, kind: 'confirmed'|'onlineNew' } or { queued: false, reason }.
 */
async function queuePaymentConfirmedWhatsApp(tenantId, paymentId, db = pool, { readSetting = readSenders } = {}) {
  try {
    const senders = await readSetting(tenantId, db);
    if (!paymentOn(senders)) return { queued: false, reason: 'off' };
    const [[payment]] = await db.query(
      `SELECT p.id, p.subscriber_id, p.amount, p.currency, p.status, p.created_at, p.branch AS payment_branch, p.item_title, p.course_id, p.bundle_id, p.payment_type, p.course_expected,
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
    const welcome = await welcomeFor(db, tenantId, senders, payment, branch);
    // The message of the list that covers this payment's branch; none switched on for it: nothing is queued here.
    const chosen = welcome ? welcome.message : auto.messageFor(senders, 'payment_confirmed', branch).message;
    if (!chosen) return { queued: false, reason: 'off' };
    const values = {
      'الاسم': auto.firstName(payment.name),
      'الكورس': payment.title || payment.item_title || 'الكورس',
      'المبلغ': auto.moneyText(payment.amount, payment.currency),
      'الأيام': ACTIVATION_DAYS,
    };
    let kind = 'confirmed';
    if (welcome) {
      Object.assign(values, welcome.values);
      kind = Number(payment.has_account) === 1 ? 'hasAccount' : 'newAccount';
    } else if (branch.startsWith('ONLINE') && Number(payment.has_account) !== 1) {
      const [[earlier]] = await db.query(
        `SELECT id FROM payments WHERE tenant_id=? AND subscriber_id=? AND status='paid' AND deleted_at IS NULL AND id<>? AND created_at <= ? LIMIT 1`,
        [tenantId, payment.subscriber_id, payment.id, payment.created_at]);
      if (!earlier) kind = 'onlineNew';
    }
    // Every welcome carries an ACTIVATION link, never a sign-in link — a client with an account too (7 Dec 2026, the owner: «يكون في لينك تفعيل وليس لينك دخول
    // دا ضروري جدا»). The page is tied to the client: they write their email, a code comes to it, they write it and the password they keep, and land in their
    // account (routes/auth/siteActivation.js). No code in the message: the email's code proves the address, the link the number.
    const linked = kind === 'onlineNew' || kind === 'newAccount' || kind === 'hasAccount';
    if (linked) {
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
    values['الكود'] = '';
    // A wording saved before 7 Dec may still have a «كود التفعيل: {الكود}» line: it goes, empty.
    const message = fill(auto.templateOf(chosen, welcome ? 'online_welcome' : 'payment_confirmed', kind, dedupeKey), values)
      .split('\n').filter(line => !/^\s*كود التفعيل\s*:?\s*$/.test(line)).join('\n');
    try {
      await outbox.enqueue({
        channel: 'whatsapp', recipient: phone, channelId: auto.channelOf(senders, chosen, branch),
        payload: { message, category: welcome ? 'online_welcome' : 'payment' },
        tenantId, dedupeKey, refType: REF_TYPE, refId: payment.id,
      }, db);
    } catch (error) {
      // The link was made for a message that was never queued: leave none behind, or the retry stops at it («already»).
      if (linked) await db.query('DELETE FROM site_activation_links WHERE tenant_id=? AND payment_id=? AND used_at IS NULL', [tenantId, payment.id]).catch(() => {});
      throw error;
    }
    return { queued: true, kind };
  } catch (error) {
    logger.warn('[payment-confirmed-wa] not queued', { paymentId, error: error.message });
    return { queued: false, reason: 'error' };
  }
}

/**
 * The welcome for a client's first confirmed payment for an online course or track, or null: { message, landing, values } with what they paid of the item's
 * total. Another paid payment for the same item before this one: not a new booking.
 */
async function welcomeFor(db, tenantId, senders, payment, branch) {
  // A course or track payment only: a certificate's payment carries its course too, and is no booking.
  if (!branch.startsWith('ONLINE') || !(payment.course_id || payment.bundle_id) || !isItemPaymentType(payment.payment_type)) return null;
  const message = auto.messageFor(senders, 'online_welcome', branch).message;
  if (!message) return null;
  const column = payment.course_id ? 'course_id' : 'bundle_id';
  const item = payment.course_id || payment.bundle_id;
  const [[earlier]] = await db.query(
    // Any other paid payment for the item, whenever it was made: two instalments confirmed in either order welcome the client once.
    `SELECT p.id FROM payments p WHERE p.tenant_id=? AND p.subscriber_id=? AND p.${column}=? AND p.status='paid' AND p.deleted_at IS NULL AND p.id<>? AND ${ITEM_PAYMENT_SQL} LIMIT 1`,
    [tenantId, payment.subscriber_id, item, payment.id]);
  if (earlier) return null;
  const money = await clientMoney(db, { tenantId, subscriberId: payment.subscriber_id }).catch(() => null);
  // The client's line for the item: a track's is keyed «bundle:<id>»; a course bought inside a track is counted on the track's line (10 Dec 2026, the owner: a client
  // who paid 1,000 of 3,600 was told «كده الكورس متدفع كله» — no line matched, so the paid amount was taken for the whole price).
  const lines = money?.items || [];
  let line = lines.find(row => String(row.item) === (payment.bundle_id ? `bundle:${item}` : String(item)));
  if (!line && payment.course_id) {
    const [tracks] = await db.query('SELECT bundle_id FROM bundle_courses WHERE tenant_id=? AND course_id=?', [tenantId, payment.course_id]);
    line = lines.find(row => tracks.some(track => String(row.item) === `bundle:${track.bundle_id}`));
  }
  const currency = line?.currency || payment.currency;
  const paid = line ? (cents(line.paid) + cents(line.priorPaid)) / 100 : Number(payment.amount);
  // No line at all: the price the payment was recorded against; never «paid in full» on a guess.
  const expected = Number(payment.course_expected) || 0;
  const total = line && Number(line.agreed) > 0 ? Number(line.agreed) : Math.max(expected, paid);
  const remaining = line ? Number(line.remaining) || 0 : Math.max(0, total - paid);
  return {
    message, landing: `/${payment.course_id ? 'course' : 'bundle'}/${item}`,
    values: {
      'المدفوع': auto.moneyText(paid, currency), 'الإجمالي': auto.moneyText(total, currency),
      'المتبقي': remaining > 0 ? `، والمتبقي ${auto.moneyText(remaining, currency)}` : ' — كده الكورس متدفع كله',
    },
  };
}

/**
 * A route's own plain «تم تأكيد دفعتك» (`legacySend`), or — while the owner has the branch-number message on — this one instead,
 * so a client is never written to twice for one payment.
 */
async function confirmPaymentByWhatsApp(tenantId, paymentId, legacySend, db = pool) {
  const senders = await readSenders(tenantId, db).catch(() => null);
  if (!senders || !paymentOn(senders)) return legacySend();
  const result = await queuePaymentConfirmedWhatsApp(tenantId, paymentId, db, { readSetting: async () => senders });
  // No switched-on message of the list covers this payment's branch: the route's own plain message stands.
  return result.reason === 'off' ? legacySend() : result;
}

/** The last messages it queued, with how each went — for «الإرسال التلقائي». */
async function recentLog(tenantId, { limit = 50 } = {}, db = pool) {
  const [rows] = await db.query(
    `SELECT o.id, o.status, o.recipient, o.last_error, o.created_at, o.sent_at, o.channel_id, o.ref_type, o.ref_id AS payment_id,
            s.name AS client_name, s.client_code, s.branch
       FROM message_outbox o
       LEFT JOIN payments p ON p.id = o.ref_id AND p.tenant_id = o.tenant_id
       LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
      WHERE o.tenant_id = ? AND o.ref_type IN (?, ?, ?)
      ORDER BY o.created_at DESC LIMIT ?`, [tenantId, REF_TYPE, 'live_stream', 'live_stream_cancel', Math.min(200, Math.max(1, limit))]);
  const [[totals]] = await db.query(
    `SELECT SUM(status='sent') AS sent, SUM(status IN ('failed','dead')) AS failed, SUM(status IN ('pending','processing')) AS waiting
       FROM message_outbox WHERE tenant_id=? AND ref_type IN (?, ?, ?)`, [tenantId, REF_TYPE, 'live_stream', 'live_stream_cancel']);
  return {
    rows,
    totals: { sent: Number(totals?.sent) || 0, failed: Number(totals?.failed) || 0, waiting: Number(totals?.waiting) || 0 },
  };
}

module.exports = {
  SETTING, ACTIVATION_DAYS, DEFAULT_TEMPLATES, sendersOf, readSenders, senderFor, fill, hashToken, dedupeKeyOf,
  queuePaymentConfirmedWhatsApp, confirmPaymentByWhatsApp, recentLog,
};
