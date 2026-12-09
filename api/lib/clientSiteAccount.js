'use strict';
// «حالة الحساب» and «ابعت رابط تفعيل تاني» (9 Dec 2026, the plan the owner approved, 5.3 and 5.4). Where a client is with their site account, by the activation
// links lib/paymentConfirmedWhatsApp.js makes:
//   active        they have an account that is switched on;
//   link_sent     a link not used yet and not expired;
//   link_expired  every link they were sent ran out unused;
//   none          no account and no link.
// A resend renews the client's latest link (a new token, ACTIVATION_DAYS more) — or makes one on their latest paid payment — and queues it on WhatsApp, once
// a day per client.

const { randomBytes } = require('node:crypto');
const { uuidv4 } = require('./id');
const { hashToken, ACTIVATION_DAYS } = require('./paymentConfirmedWhatsApp');
const { toDialable } = require('./phoneNumber');
const outbox = require('./outbox');
const { cairoToday } = require('./dates');

const SITE = () => String(process.env.CLIENT_URL || 'https://mahadnafsy.com').replace(/\/+$/, '');

/** Map client id → status, for the clients named. */
async function siteAccountStatus(db, tenantId, subscriberIds) {
  const ids = [...new Set((subscriberIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const [rows] = await db.query(
    `SELECT s.id,
            EXISTS (SELECT 1 FROM users u WHERE u.id = s.firebase_uid AND u.tenant_id = s.tenant_id AND u.is_active = 1) AS has_account,
            (SELECT COUNT(*) FROM site_activation_links l WHERE l.tenant_id = s.tenant_id AND l.subscriber_id = s.id AND l.used_at IS NULL AND l.expires_at > NOW()) AS open_links,
            (SELECT COUNT(*) FROM site_activation_links l WHERE l.tenant_id = s.tenant_id AND l.subscriber_id = s.id) AS links
       FROM subscribers s WHERE s.tenant_id = ? AND s.id IN (?)`, [tenantId, ids]);
  return new Map(rows.map(row => [row.id,
    Number(row.has_account) === 1 ? 'active' : Number(row.open_links) > 0 ? 'link_sent' : Number(row.links) > 0 ? 'link_expired' : 'none']));
}

/**
 * Renews (or makes) the client's activation link and queues it on WhatsApp. Refuses, in Arabic, a client with an account already, with no phone, or with no paid
 * payment; and a second resend the same Cairo day. Returns { queued: true }.
 */
async function resendActivationLink(db, { tenantId, subscriberId }) {
  const refuse = (message, code, status = 409) => Object.assign(new Error(message), { status, statusCode: status, code });
  const [[client]] = await db.query(
    `SELECT s.id, s.name, s.phone,
            EXISTS (SELECT 1 FROM users u WHERE u.id = s.firebase_uid AND u.tenant_id = s.tenant_id AND u.is_active = 1) AS has_account
       FROM subscribers s WHERE s.tenant_id = ? AND s.id = ? AND s.deleted_at IS NULL LIMIT 1`, [tenantId, subscriberId]);
  if (!client) throw refuse('العميل مش موجود', 'NOT_FOUND', 404);
  if (Number(client.has_account) === 1) throw refuse('العميل ده عنده حساب شغال على الموقع بالفعل', 'HAS_ACCOUNT');
  const phone = toDialable(client.phone);
  if (!phone) throw refuse('مفيش رقم موبايل صالح للعميل ده', 'NO_PHONE', 400);
  const dedupeKey = `activation-resend:${client.id}:${cairoToday()}`;
  const [[already]] = await db.query('SELECT id FROM message_outbox WHERE tenant_id=? AND dedupe_key=? LIMIT 1', [tenantId, dedupeKey]);
  if (already) throw refuse('اتبعت للعميل ده رابط النهارده بالفعل', 'ALREADY_TODAY');

  const token = randomBytes(24).toString('base64url');
  const [[latest]] = await db.query(
    'SELECT id FROM site_activation_links WHERE tenant_id=? AND subscriber_id=? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1', [tenantId, client.id]);
  if (latest) {
    await db.query('UPDATE site_activation_links SET token_hash=?, expires_at=DATE_ADD(NOW(), INTERVAL ? DAY) WHERE id=? AND tenant_id=?',
      [hashToken(token), ACTIVATION_DAYS, latest.id, tenantId]);
  } else {
    const [[payment]] = await db.query(
      `SELECT p.id FROM payments p WHERE p.tenant_id=? AND p.subscriber_id=? AND p.status='paid' AND p.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM site_activation_links l WHERE l.tenant_id=p.tenant_id AND l.payment_id=p.id)
       ORDER BY p.created_at DESC LIMIT 1`, [tenantId, client.id]);
    if (!payment) throw refuse('مفيش دفعة مؤكدة للعميل ده، فمفيش كورس يتفعّل عليه', 'NO_PAYMENT');
    await db.query(
      `INSERT INTO site_activation_links (id, tenant_id, subscriber_id, payment_id, token_hash, expires_at) VALUES (?,?,?,?,?, DATE_ADD(NOW(), INTERVAL ? DAY))`,
      [uuidv4(), tenantId, client.id, payment.id, hashToken(token), ACTIVATION_DAYS]);
  }
  const first = String(client.name || '').trim().split(/\s+/)[0] || '';
  const message = [`أهلاً ${first} 👋`, 'ده رابط تفعيل حسابك على موقع معهد الدراسات النفسية — منه بتدخل على الكورس بتاعك:', `${SITE()}/activate?t=${token}`,
    `الرابط شغال ${ACTIVATION_DAYS} يوم.`].join('\n');
  await outbox.enqueue({
    channel: 'whatsapp', recipient: phone, payload: { message, category: 'online_welcome' },
    tenantId, dedupeKey, refType: 'subscriber', refId: client.id,
  }, db);
  return { queued: true };
}

module.exports = { siteAccountStatus, resendActivationLink };
