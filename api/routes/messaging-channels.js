'use strict';
/**
 * Managing sending identities.
 *
 * Two audiences with deliberately different powers:
 *   • an admin manages the company's channels and can see every staff channel's
 *     state (connected / erroring / how much of today's budget is spent)
 *   • a staff member manages exactly one thing: their own WhatsApp
 *
 * A staff member must never be able to read or write another's credentials, so
 * every /me/ route is scoped by the caller's own staff id rather than by an id
 * in the URL.
 */
const express = require('express');
const router = express.Router();

const logger = require('../lib/logger').child({ module: 'messaging-channels' });
const { pool } = require('../lib/db');
const channels = require('../lib/messagingChannels');
const {
  cleanTemplateMap, invalidateOutbound, isCategoryOpen, outboundState, sendWhatsApp, TEMPLATE_SETTING, verifyMetaCredentials,
} = require('../lib/whatsapp');
const { setTenantSetting } = require('../lib/tenantSettings');
const { channelHealth } = require('../lib/channelHealth');
const { verifyMessengerCredentials } = require('../lib/messenger');
const { verifyWapilot, listWapilotInstances } = require('../lib/whatsappWapilot');
const { toDialable } = require('../lib/phoneNumber');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { FULL_ACCESS_ROLES, hasPermission } = require('../constants/permissions');
const metaWebhook = require('../lib/metaWebhook');
const { bulkOperationLimiter } = require('../middleware/rateLimits');

const manage = [requireAuth, requireAdminOrStaff, requirePermission('manage_settings')];
const view = [requireAuth, requireAdminOrStaff, requirePermission('view_dashboard')];
// Self-scoped routes still name a permission: view_dashboard is the baseline
// every staff member holds, and an unnamed staff route is exactly what the
// permission matrix exists to catch.
const selfChannel = [requireAuth, requireAdminOrStaff, requirePermission('view_dashboard')];

function fail(res, error, message) {
  if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message });
  logger.error(message, error);
  return res.status(500).json({ error: 'Internal server error' });
}

/** The caller's own staff id — the only identity a /me/ route may act on. */
function selfStaffId(req) {
  return req.staffRecord?.id || null;
}

// ── Admin: every channel ─────────────────────────────────────────────────────

/**
 * When Meta recognised the id typed as «Phone Number ID» as the account's (it was the WABA id), the right number's id is saved in its place, with the account id beside it.
 */
/** The page's own token, when the one typed was a business token that could fetch it (lib/messenger.js): kept, so every send uses the page's. */
async function saveCorrectedPageToken(tenantId, channelId, check) {
  if (!check?.correctedPageToken) return;
  await channels.updateChannel(tenantId, channelId, { credentials: { pageAccessToken: check.correctedPageToken } });
}

async function saveCorrectedPhoneId(tenantId, channelId, check) {
  if (!check?.correctedPhoneId) return;
  await channels.updateChannel(tenantId, channelId, { credentials: { metaPhoneId: check.correctedPhoneId, metaWabaId: check.wabaId } });
}

/**
 * Prove the credentials just saved against the provider and record the answer on the row. Nothing is sent to anyone: Wapilot is asked
 * for its session, Messenger and the official API for who the token belongs to. A failure here never fails the save.
 */
async function verifySaved(tenantId, channel) {
  try {
    const resolved = await channels.getSendableChannel({ tenantId, channelId: channel.id, kind: channel.kind });
    if (!resolved) return;
    let check;
    if (channel.kind === 'messenger') {
      check = await verifyMessengerCredentials(resolved.credentials);
      await saveCorrectedPageToken(tenantId, channel.id, check);
      if (check.ok && !check.subscribed) check = { ok: false, reason: `الصفحة متربطتش بالتطبيق: ${check.subscribeError || 'رفض من فيسبوك'}` };
    } else if (channel.provider === 'wapilot') check = await verifyWapilot(resolved.credentials);
    else if (channel.provider === 'meta') { check = await verifyMetaCredentials(resolved.credentials); await saveCorrectedPhoneId(tenantId, channel.id, check); }
    else return;
    if (check.ok) await channels.markChannelConnected(tenantId, channel.id, pool, check.number);
    else await channels.markChannelError(tenantId, channel.id, typeof check.reason === 'string' ? check.reason : 'تعذّر التحقق من بيانات الاتصال');
  } catch (error) { logger.warn('[channels] verify after save failed', error.message); }
}

router.get('/api/admin/messaging/channels', ...view, async (req, res) => {
  try {
    const list = await channels.listChannels({
      tenantId: req.tenantId,
      kind: req.query.kind || null,
    });
    // Staff names, so the admin sees "واتساب أحمد" rather than a uuid.
    const staffIds = [...new Set(list.map(c => c.owner_staff_id).filter(Boolean))];
    let names = {};
    if (staffIds.length) {
      const [rows] = await pool.query(
        `SELECT id, name FROM staff WHERE tenant_id=? AND id IN (${staffIds.map(() => '?').join(',')})`,
        [req.tenantId, ...staffIds]
      );
      names = Object.fromEntries(rows.map(r => [r.id, r.name]));
    }
    res.json(list.map(c => ({ ...c, ownerName: c.owner_staff_id ? (names[c.owner_staff_id] || null) : null })));
  } catch (error) { fail(res, error, 'channel list failed'); }
});

/**
 * What a company channel needs to receive anything, and whether it does. A channel can read «متصلة» (the token is good) and still bring nothing into the shared inbox: Meta has to be
 * told where to post (the webhook address), the server has to hold the app secret and the verify token, and the id saved for the channel has to be the one Meta names in the post.
 * The last thing that arrived on each channel is the proof that all of it works (4 Nov 2026, «واتساب الأساسي وصندوق الإنبوكس مش شغالين»).
 */
router.get('/api/admin/messaging/channels/health', ...view, async (req, res) => {
  try {
    const { resolveSecret } = require('../lib/secretResolver');
    const has = name => { try { return Boolean(resolveSecret(name)); } catch { return false; } };
    const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    const origin = host ? `https://${host}` : '';
    const [rows] = await pool.query(
      `SELECT channel_id, MAX(created_at) AS last_at, SUM(created_at >= NOW() - INTERVAL 7 DAY) AS week
         FROM communications WHERE tenant_id = ? AND direction = 'IN' AND channel_id IS NOT NULL GROUP BY channel_id`, [req.tenantId]);
    // The app secret and the verify token live in «قنوات المراسلة» now (lib/metaWebhook.js); the .env ones still count. The token itself is
    // shown only to whoever may change the settings, to copy into Meta.
    const meta = await metaWebhook.webhookSettings(req.tenantId);
    const mayManage = Boolean(req.isSuperAdmin) || hasPermission(req.staffRecord, 'manage_message_channels');
    const appSecret = meta.appSecret || has('WHATSAPP_APP_SECRET');
    res.json({
      webhooks: {
        whatsapp: { url: `${origin}/api/webhooks/whatsapp/meta`, appSecret, verifyToken: Boolean(meta.verifyToken) },
        messenger: { url: `${origin}/api/webhooks/messenger`, appSecret: appSecret || has('MESSENGER_APP_SECRET'), verifyToken: Boolean(meta.verifyToken) },
      },
      meta: mayManage ? { verifyToken: meta.verifyToken, appSecretTail: meta.appSecretTail, appSecretInScreen: meta.appSecretInScreen } : null,
      channels: Object.fromEntries(rows.map(row => [row.channel_id, { lastInboundAt: row.last_at, inboundThisWeek: Number(row.week) || 0 }])),
    });
  } catch (error) { fail(res, error, 'channel health failed'); }
});

// The Meta app's secret (Settings ← Basic of the app the number and the page are subscribed to), typed once here; '' removes it.
router.put('/api/admin/messaging/meta-app-secret', requireAuth, requireAdminOrStaff, requirePermission('manage_message_channels'), async (req, res) => {
  try { res.json(await metaWebhook.saveAppSecret(req.tenantId, req.body?.appSecret)); } catch (error) { fail(res, error, 'meta app secret save failed'); }
});

router.post('/api/admin/messaging/channels', requireAuth, requireAdminOrStaff, requirePermission('manage_message_channels'), async (req, res) => {
  try {
    const { kind, provider, label, displayNumber, credentials, ownerStaffId, dailySendLimit, makeDefault } = req.body || {};
    const channel = await channels.createChannel({
      tenantId: req.tenantId,
      kind, provider, label, displayNumber, credentials,
      ownerStaffId: ownerStaffId || null,
      dailySendLimit,
      makeDefault: Boolean(makeDefault),
      createdBy: req.user?.email || req.staffRecord?.name || 'admin',
    });
    // A freshly-saved channel used to sit at status='pending' until someone
    // separately remembered to press "اختبار الاتصال" — and getSendableChannel's
    // default-channel lookup only ever considers status='connected' ones, so a
    // channel could go unused for hours (this one did — created 2026-08-04
    // 22:08, the underlying Wapilot session was WORKING the whole time, but
    // every OTP/notification send silently found no sendable default channel
    // until a manual test call the next morning finally verified it). Testing
    // what was just entered, right when it's entered, closes that window —
    // it is not "trusting saved credentials without proof" (the thing the
    // pending-by-default design was guarding against): it's the exact same
    // live-session check the manual test button runs, just no longer
    // dependent on someone remembering to click it.
    if (kind === 'whatsapp' && provider === 'wapilot' && credentials) {
      const check = await verifyWapilot(credentials);
      if (check.ok) {
        await channels.markChannelConnected(req.tenantId, channel.id, pool, check.number);
      } else {
        await channels.markChannelError(req.tenantId, channel.id,
          typeof check.reason === 'string' ? check.reason : 'تعذّر التحقق من الجلسة عند الحفظ');
      }
    }
    if (credentials && (kind === 'messenger' || provider === 'meta')) await verifySaved(req.tenantId, channel);
    const fresh = await channels.getChannelById(req.tenantId, channel.id);
    res.status(201).json(fresh || channel);
  } catch (error) { fail(res, error, 'channel create failed'); }
});

router.patch('/api/admin/messaging/channels/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_message_channels'), async (req, res) => {
  try {
    const existing = await channels.getChannelById(req.tenantId, req.params.id);
    if (!existing) return res.status(404).json({ error: 'القناة غير موجودة' });
    const updated = await channels.updateChannel(req.tenantId, req.params.id, req.body || {});
    // New credentials are proved at once, so the row says «متصلة» or why not instead of «لم تُختبر».
    if (req.body?.credentials) await verifySaved(req.tenantId, existing);
    res.json(await channels.getChannelById(req.tenantId, req.params.id) || updated);
  } catch (error) { fail(res, error, 'channel update failed'); }
});

router.post('/api/admin/messaging/channels/:id/default', requireAuth, requireAdminOrStaff, requirePermission('manage_message_channels'), async (req, res) => {
  try {
    const existing = await channels.getChannelById(req.tenantId, req.params.id);
    if (!existing) return res.status(404).json({ error: 'القناة غير موجودة' });
    if (existing.owner_staff_id) {
      return res.status(409).json({ error: 'قناة موظف لا تصلح كقناة افتراضية للشركة' });
    }
    res.json(await channels.setDefaultChannel(req.tenantId, req.params.id, existing.kind));
  } catch (error) { fail(res, error, 'channel default failed'); }
});

router.delete('/api/admin/messaging/channels/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_message_channels'), async (req, res) => {
  try {
    const removed = await channels.deleteChannel(req.tenantId, req.params.id);
    if (!removed) return res.status(404).json({ error: 'القناة غير موجودة' });
    res.json({ ok: true });
  } catch (error) { fail(res, error, 'channel delete failed'); }
});

/**
 * POST /api/admin/messaging/wapilot/instances — what this key can see.
 *
 * Lets the admin pick an instance rather than typing its unique name, which is
 * a string like "instance5000" that is easy to get subtly wrong and produces a
 * channel that verifies as broken for no visible reason.
 *
 * POST rather than GET because the key travels in the body — a key in a query
 * string ends up in access logs.
 */
router.post('/api/admin/messaging/wapilot/instances', requireAuth, requireAdminOrStaff, requirePermission('manage_message_channels'), bulkOperationLimiter, async (req, res) => {
  try {
    const apiKey = String(req.body?.apiKey || '').trim();
    if (!apiKey) return res.status(400).json({ error: 'مفتاح الـAPI مطلوب' });
    const result = await listWapilotInstances(apiKey);
    if (!result.ok) {
      return res.status(502).json({
        error: 'المفتاح مرفوض من Wapilot',
        reason: typeof result.reason === 'string' ? result.reason : undefined,
      });
    }
    res.json({ ok: true, instances: result.instances });
  } catch (error) { fail(res, error, 'wapilot instances failed'); }
});

// ── Staff: my own WhatsApp ───────────────────────────────────────────────────

router.get('/api/staff/me/whatsapp-channel', ...selfChannel, async (req, res) => {
  try {
    const staffId = selfStaffId(req);
    // The owner's account has no staff row, so it has no WhatsApp of its own: that is «none», not an error (26 Nov 2026, logic sweep: «الحملات ← واتساب»
    // answered the owner 403 on every opening). Connecting one still needs a staff account (PUT below).
    if (!staffId) return res.json(null);
    const [mine] = await channels.listChannels({
      tenantId: req.tenantId, kind: 'whatsapp', ownerStaffId: staffId,
    });
    res.json(mine || null);
  } catch (error) { fail(res, error, 'my channel fetch failed'); }
});

/**
 * Connect (or reconnect) my own WhatsApp.
 *
 * Deliberately upsert-shaped: a rep whose credentials expired reconnects by
 * saving again, which is what they will actually try to do. The unique index on
 * (tenant, owner, kind) is what makes that safe.
 */
router.put('/api/staff/me/whatsapp-channel', ...selfChannel, async (req, res) => {
  try {
    const staffId = selfStaffId(req);
    if (!staffId) return res.status(403).json({ error: 'حساب موظف مطلوب' });
    const { provider, label, displayNumber, credentials, mergeCredentials } = req.body || {};
    if (!credentials || typeof credentials !== 'object') {
      return res.status(400).json({ error: 'بيانات الاتصال مطلوبة' });
    }

    const [existing] = await channels.listChannels({
      tenantId: req.tenantId, kind: 'whatsapp', ownerStaffId: staffId,
    });
    const saved = existing
      ? await channels.updateChannel(req.tenantId, existing.id, {
        label: label || existing.label, displayNumber, credentials, mergeCredentials: Boolean(mergeCredentials), provider,
      })
      : await channels.createChannel({
        tenantId: req.tenantId, kind: 'whatsapp',
        provider: provider || 'green-api',
        ownerStaffId: staffId,
        label: label || `واتساب ${req.staffRecord?.name || 'موظف'}`,
        displayNumber, credentials,
        createdBy: req.user?.email || null,
      });
    // Proved against the provider at once (Wapilot's session, the official API's token), so the row says why it is not connected.
    if (Object.keys(credentials).length) await verifySaved(req.tenantId, saved);
    res.json(await channels.getChannelById(req.tenantId, saved.id) || saved);
  } catch (error) { fail(res, error, 'my channel save failed'); }
});

router.delete('/api/staff/me/whatsapp-channel', ...selfChannel, async (req, res) => {
  try {
    const staffId = selfStaffId(req);
    if (!staffId) return res.status(403).json({ error: 'حساب موظف مطلوب' });
    const [existing] = await channels.listChannels({
      tenantId: req.tenantId, kind: 'whatsapp', ownerStaffId: staffId,
    });
    if (!existing) return res.status(404).json({ error: 'لا توجد قناة مرتبطة' });
    await channels.deleteChannel(req.tenantId, existing.id);
    res.json({ ok: true });
  } catch (error) { fail(res, error, 'my channel delete failed'); }
});

/**
 * Send a test message to prove the credentials work.
 *
 * This is the only honest connection check: the provider's own "is my instance
 * up" endpoints differ between providers and lie about whether a *send* will be
 * accepted. Rate limited because it is a send.
 */
router.post('/api/messaging/channels/:id/test', ...selfChannel, bulkOperationLimiter, async (req, res) => {
  try {
    const channel = await channels.getChannelById(req.tenantId, req.params.id);
    if (!channel) return res.status(404).json({ error: 'القناة غير موجودة' });

    // A staff member may only test their own channel; an admin may test any.
    //
    // Both halves of the old check were dead. Roles are stored lowercase
    // (constants/permissions.js ROLES.ADMIN === 'admin'), so `=== 'ADMIN'`
    // never matched, and requireAuth never puts a `role` on req.user at all.
    // isAdmin was therefore always false — and worse, an ADMIN_EMAILS admin
    // gets no staffRecord from requireAdminOrStaff, so selfStaffId was null
    // too and every owned channel answered 403. Nobody could connect a staff
    // member's WhatsApp, which is what "an admin may test any" promised.
    // req.isSuperAdmin is the signal the rest of the codebase actually sets.
    const isAdmin = Boolean(req.isSuperAdmin)
      || FULL_ACCESS_ROLES.includes(String(req.staffRecord?.role || '').toLowerCase());
    if (channel.owner_staff_id && channel.owner_staff_id !== selfStaffId(req) && !isAdmin) {
      return res.status(403).json({ error: 'غير مصرح باختبار قناة موظف آخر' });
    }
    // Messenger cannot be verified by sending: it has no addressable recipient
    // until a customer writes in first. Rejecting it here left a Messenger
    // channel stuck at 'pending' forever, and since sending requires
    // 'connected', it could never send at all. Ask Graph who the token belongs
    // to instead — the same proof, without messaging a stranger.
    if (channel.kind === 'messenger') {
      const resolved = await channels.getSendableChannel({
        tenantId: req.tenantId, channelId: channel.id, kind: 'messenger',
      });
      if (!resolved) return res.status(409).json({ error: 'بيانات الاتصال غير محفوظة' });
      const check = await verifyMessengerCredentials(resolved.credentials);
      await saveCorrectedPageToken(req.tenantId, channel.id, check);
      if (!check.ok) {
        await channels.markChannelError(req.tenantId, channel.id,
          typeof check.reason === 'string' ? check.reason : 'تعذّر التحقق من التوكن');
        return res.status(502).json({
          error: 'التوكن مرفوض من فيسبوك — راجع بيانات الصفحة',
          reason: typeof check.reason === 'string' ? check.reason : undefined,
        });
      }
      // A page the app is not subscribed to sends the webhook nothing: «متصل»
      // with no message ever arriving is not a working channel.
      if (!check.subscribed) {
        await channels.markChannelError(req.tenantId, channel.id, `الصفحة متربطتش بالتطبيق: ${check.subscribeError || 'رفض من فيسبوك'}`);
        return res.status(502).json({
          error: 'التوكن سليم بس الصفحة متربطتش بالتطبيق، فالرسايل مش هتوصل — التوكن محتاج صلاحية pages_manage_metadata',
          reason: check.subscribeError || undefined,
        });
      }
      await channels.markChannelConnected(req.tenantId, channel.id);
      return res.json({ ok: true, pageName: check.pageName || null, subscribedFields: check.subscribedFields });
    }

    // Wapilot exposes a real session-status endpoint, so a channel can be proven
    // live without messaging anyone. That is strictly better than a test send:
    // it also catches a session that is logged out but still configured, which a
    // send would only reveal by failing at the customer's expense.
    if (channel.provider === 'wapilot') {
      const resolved = await channels.getSendableChannel({
        tenantId: req.tenantId, channelId: channel.id, kind: 'whatsapp',
      });
      if (!resolved) return res.status(409).json({ error: 'بيانات الاتصال غير محفوظة' });
      const check = await verifyWapilot(resolved.credentials);
      if (!check.ok) {
        await channels.markChannelError(req.tenantId, channel.id,
          typeof check.reason === 'string' ? check.reason : 'تعذّر التحقق من الجلسة');
        return res.status(502).json({
          error: 'الجلسة مش شغالة — راجع النسخة في لوحة Wapilot',
          reason: typeof check.reason === 'string' ? check.reason : undefined,
        });
      }
      await channels.markChannelConnected(req.tenantId, channel.id, pool, check.number);
      return res.json({ ok: true, sessionStatus: check.status, number: check.number, name: check.name });
    }

    // The official API is proved the same way: Meta says who the Phone Number ID and the token belong to. A test send to the channel's
    // own number went out under channel_test, a category that is closed by default, so it could never succeed.
    if (channel.provider === 'meta') {
      const resolved = await channels.getSendableChannel({ tenantId: req.tenantId, channelId: channel.id, kind: 'whatsapp' });
      if (!resolved) return res.status(409).json({ error: 'بيانات الاتصال غير محفوظة' });
      const check = await verifyMetaCredentials(resolved.credentials);
      await saveCorrectedPhoneId(req.tenantId, channel.id, check);
      if (!check.ok) {
        await channels.markChannelError(req.tenantId, channel.id, typeof check.reason === 'string' ? check.reason : 'تعذّر التحقق من التوكن');
        return res.status(502).json({ error: typeof check.reason === 'string' && /[\u0600-\u06FF]/.test(check.reason) ? check.reason : 'التوكن أو الـ Phone Number ID مرفوض من ميتا — راجع بيانات الاتصال', reason: typeof check.reason === 'string' ? check.reason : undefined });
      }
      await channels.markChannelConnected(req.tenantId, channel.id, pool, check.number);
      return res.json({ ok: true, number: check.number || null, name: check.name || null, quality: check.quality || null, nameStatus: check.nameStatus || null });
    }

    const to = toDialable(req.body?.to || channel.display_number);
    if (!to) return res.status(400).json({ error: 'أدخل رقماً صالحاً للاختبار' });

    // Direct: the test is the answer the button shows.
    const result = await sendWhatsApp(
      to,
      req.body?.message || 'رسالة اختبار من منصة معهد الدراسات النفسية ✅',
      // An explicit admin press of "اختبار", to a number they typed. Still
      // gated: add channel_test to WHATSAPP_OUTBOUND_CATEGORIES to use it.
      { tenantId: req.tenantId, channelId: channel.id, category: 'channel_test' }
    );
    if (!result.ok) {
      return res.status(502).json({
        error: 'لم يتم الإرسال — راجع بيانات الاتصال',
        reason: typeof result.reason === 'string' ? result.reason : undefined,
      });
    }
    res.json({ ok: true, messageId: result.idMessage || null });
  } catch (error) { fail(res, error, 'channel test failed'); }
});

// ── Admin: the outgoing queue ────────────────────────────────────────────────
//
// message_outbox had no admin route at all, which is how 4,939 dead messages
// accumulated unnoticed between June and August 2026 — 1,287 of them the
// "محاضرتك الأولى في انتظارك" note to a new student, and 105 payment
// confirmations. There was no way to see the queue and no way to send them
// again once the cause was fixed.

router.get('/api/admin/messaging/outbox/summary', ...view, async (req, res) => {
  try {
    const [byChannel] = await pool.query(
      `SELECT channel, status, COUNT(*) AS count,
              MAX(CASE WHEN status='sent' THEN sent_at END) AS last_sent
         FROM message_outbox WHERE tenant_id=?
        GROUP BY channel, status`,
      [req.tenantId]
    );
    const [topErrors] = await pool.query(
      `SELECT last_error AS error, channel, COUNT(*) AS count
         FROM message_outbox
        WHERE tenant_id=? AND status='dead' AND last_error IS NOT NULL
        GROUP BY last_error, channel ORDER BY count DESC LIMIT 10`,
      [req.tenantId]
    );
    // Whether a channel is failing right now, which is the one thing worth
    // knowing before asking for anything to be sent again.
    const [recent] = await pool.query(
      `SELECT channel,
              SUM(status='dead') AS died,
              SUM(status='sent') AS sent
         FROM message_outbox
        WHERE tenant_id=? AND created_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)
        GROUP BY channel`,
      [req.tenantId]
    );
    // The state each card shows — down, degraded, working — and why, read once in lib/channelHealth.js: the card had its own rule («nothing died,
    // or something was sent») and called a channel that lost 242 of 291 «شغال».
    const health = await channelHealth(pool, req.tenantId);
    res.json({ byChannel, topErrors, last24h: recent, health });
  } catch (error) { fail(res, error, 'outbox summary failed'); }
});

router.post('/api/admin/messaging/outbox/requeue', requireAuth, requireAdminOrStaff, requirePermission('manage_message_channels'), bulkOperationLimiter, async (req, res) => {
  try {
    const channel = req.body?.channel ? String(req.body.channel).slice(0, 20) : null;
    const errorLike = req.body?.errorLike ? String(req.body.errorLike).slice(0, 120) : null;
    const limit = Math.min(2000, Math.max(1, Number.parseInt(req.body?.limit || '500', 10)));
    // Recent messages only: a payment receipt from August sent again in October
    // is noise, and a whole summer of them at once is how a number gets banned.
    const hours = Math.min(168, Math.max(1, Number.parseInt(req.body?.hours || '72', 10)));

    // tenant_id stays literal in every statement below rather than hiding in a
    // built string: the tenant-scope guard reads the SQL text, and a filter it
    // cannot see is one nobody reviews either.
    const extra = ['AND created_at > DATE_SUB(NOW(), INTERVAL ? HOUR)'];
    const params = [req.tenantId, hours];
    if (channel) { extra.push('AND channel=?'); params.push(channel); }
    if (errorLike) { extra.push('AND last_error LIKE ?'); params.push('%' + errorLike + '%'); }
    const extraSql = extra.join(' ');

    const [[{ eligible }]] = await pool.query(
      `SELECT COUNT(*) AS eligible FROM message_outbox
        WHERE tenant_id=? AND status='dead' ${extraSql}`, params
    );

    // Sending again into a channel that is still refusing just kills the same
    // messages a second time and refills the notification feed. Report the
    // channel's last 24 hours and make the caller say yes to it.
    const [health] = await pool.query(
      `SELECT channel, SUM(status='dead') AS died, SUM(status='sent') AS sent
         FROM message_outbox
        WHERE tenant_id=? AND created_at > DATE_SUB(NOW(), INTERVAL 24 HOUR)
          ${channel ? 'AND channel=?' : ''}
        GROUP BY channel`,
      channel ? [req.tenantId, channel] : [req.tenantId]
    );
    // «Still failing» is the card's own reading (lib/channelHealth.js): a channel that is down — the provider stopped, the login refused, or most of
    // it dying — not only one that sent nothing at all.
    const states = await channelHealth(pool, req.tenantId);
    const stillFailing = channel ? states[channel]?.state === 'down' : Object.values(states).some(state => state.state === 'down');

    if (!req.body?.confirm) {
      return res.json({
        ok: false, requeued: 0, eligible, health, stillFailing,
        message: stillFailing
          ? 'القناة لسه بتفشل — صلّح الإعدادات الأول، وبعدين ابعت confirm=true'
          : 'أضف confirm=true لتنفيذ إعادة الإرسال',
      });
    }

    // A WhatsApp message whose kind is still closed would only die again, and a
    // wrong number stays wrong: those stay where they are.
    const [candidates] = await pool.query(
      `SELECT id, channel, last_error, JSON_UNQUOTE(JSON_EXTRACT(payload_json, '$.category')) AS category
         FROM message_outbox
        WHERE tenant_id=? AND status='dead' ${extraSql}
        ORDER BY created_at ASC
        LIMIT ?`,
      [...params, limit]
    );
    const ids = [];
    for (const row of candidates) {
      if (/invalid_number/.test(String(row.last_error || ''))) continue;
      if (row.channel === 'whatsapp' && !await isCategoryOpen(row.category, req.tenantId)) continue;
      ids.push(row.id);
    }
    const [result] = ids.length ? await pool.query(
      `UPDATE message_outbox
          SET status='pending', attempts=0, last_error=NULL, next_attempt_at=NOW(),
              locked_at=NULL, locked_by=NULL
        WHERE tenant_id=? AND status='dead' AND id IN (${ids.map(() => '?').join(',')})`,
      [req.tenantId, ...ids]
    ) : [{ affectedRows: 0 }];
    logger.info('[outbox-requeue]', {
      actor: req.user?.email || null, channel, errorLike, requeued: result.affectedRows,
    });
    res.json({ ok: true, requeued: result.affectedRows, skipped: candidates.length - ids.length, eligible, health, stillFailing });
  } catch (error) { fail(res, error, 'outbox requeue failed'); }
});

// «قرار رسايل واتساب للعملاء»: which kinds of WhatsApp message may leave. The
// env allowlist and the always-open kinds (the owner's report, staff alerts)
// stand; the owner opens the rest here, one switch per kind, and each number's
// daily limit still caps how many go out.
router.get('/api/admin/messaging/outbound', ...view, async (req, res) => {
  try {
    res.json(await outboundState(req.tenantId));
  } catch (error) { fail(res, error, 'outbound state failed'); }
});

router.put('/api/admin/messaging/outbound', requireAuth, requireAdmin, async (req, res) => {
  try {
    const state = await outboundState(req.tenantId);
    const categories = (Array.isArray(req.body?.categories) ? req.body.categories : [])
      .map(name => String(name).toLowerCase()).filter(name => state.switchable.includes(name));
    await setTenantSetting('whatsapp_outbound', { categories: [...new Set(categories)] },
      { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email });
    invalidateOutbound(req.tenantId);
    logger.info('[outbound-categories]', { actor: req.user?.email || null, categories });
    res.json(await outboundState(req.tenantId));
  } catch (error) { fail(res, error, 'outbound save failed'); }
});

// «قوالب ميتا»: per kind of message, the approved template a queued message of
// that kind goes out as from a Meta number — outside the 24 hours after a
// customer last wrote, the only thing Meta delivers. Empty by default; a kind
// left empty goes as text, as before (lib/whatsapp.js sendQueuedWhatsApp).
router.put('/api/admin/messaging/outbound/templates', requireAuth, requireAdmin, async (req, res) => {
  try {
    const categories = cleanTemplateMap({ categories: req.body?.categories || {} });
    await setTenantSetting(TEMPLATE_SETTING, { categories },
      { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email });
    invalidateOutbound(req.tenantId);
    logger.info('[outbound-templates]', { actor: req.user?.email || null, kinds: Object.keys(categories) });
    res.json(await outboundState(req.tenantId));
  } catch (error) { fail(res, error, 'outbound templates save failed'); }
});

// «الإرسال التلقائي» (19 Nov 2026, a list of messages 23 Nov): which company number writes to customer-service clients and which to
// Dokki's, the automatic messages (each with its trigger, number and templates), and how the last ones went (lib/autoMessages.js).
const senders = require('../lib/paymentConfirmedWhatsApp');
const autoMessages = require('../lib/autoMessages');

/** How each company number has done in the last week: its last send and its failures — for the numbers' cards. */
async function numbersState(tenantId, company) {
  if (!company.length) return new Map();
  const [rows] = await pool.query(
    `SELECT channel_id, MAX(sent_at) AS last_sent, SUM(status IN ('failed','dead')) AS failed, SUM(status='sent') AS sent
       FROM message_outbox WHERE tenant_id=? AND channel_id IN (?) AND created_at >= NOW() - INTERVAL 7 DAY GROUP BY channel_id`,
    [tenantId, company.map(row => row.id)]);
  return new Map(rows.map(row => [row.channel_id, { lastSent: row.last_sent, failed: Number(row.failed) || 0, sent: Number(row.sent) || 0 }]));
}

router.get('/api/admin/messaging/senders', ...view, async (req, res) => {
  try {
    const company = await channels.listChannels({ tenantId: req.tenantId, kind: 'whatsapp', ownerStaffId: null });
    const state = await numbersState(req.tenantId, company);
    res.json({
      senders: await senders.readSenders(req.tenantId),
      triggers: autoMessages.triggerCatalog(),
      samples: autoMessages.SAMPLE_VALUES,
      channels: company.map(row => ({
        id: row.id, label: row.label, number: row.display_number || '', status: row.status, isActive: Boolean(row.is_active), isDefault: Boolean(row.is_default),
        lastError: row.last_error || null, lastSent: state.get(row.id)?.lastSent || null, sentWeek: state.get(row.id)?.sent || 0, failedWeek: state.get(row.id)?.failed || 0,
      })),
      log: await senders.recentLog(req.tenantId),
    });
  } catch (error) { fail(res, error, 'senders read failed'); }
});

router.put('/api/admin/messaging/senders', requireAuth, requireAdmin, async (req, res) => {
  try {
    const next = senders.sendersOf(req.body || {});
    const company = new Set((await channels.listChannels({ tenantId: req.tenantId, kind: 'whatsapp', ownerStaffId: null })).map(row => row.id));
    for (const id of [next.customerServiceChannelId, next.dokkiChannelId]) {
      if (id && !company.has(id)) return res.status(400).json({ error: 'الرقم ده مش من أرقام الشركة', code: 'UNKNOWN_CHANNEL' });
    }
    await setTenantSetting(senders.SETTING, next, { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email });
    logger.info('[auto-senders]', { actor: req.user?.email || null, cs: next.customerServiceChannelId, dokki: next.dokkiChannelId, messages: next.messages.map(message => `${message.trigger}:${message.enabled ? 'on' : 'off'}`) });
    res.json({ senders: next });
  } catch (error) { fail(res, error, 'senders save failed'); }
});

module.exports = router;
