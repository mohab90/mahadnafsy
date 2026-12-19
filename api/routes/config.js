'use strict';
const logger = require('../lib/logger');
const { fetchProviderRates, storeTenantRates, stampManualRates } = require('../lib/fxRefresh');
const express = require('express');
const { parseDiscountRules } = require('../lib/discountRulesInput');
const { offerContentError } = require('../lib/offerContentInput');
const { resolveCatalogPrice } = require('../lib/catalogPrice');
const router = express.Router();

const { pool, cacheInvalidate } = require('../lib/db');
const { uuidv4 } = require('../lib/id');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission, requireAnyPermission } = require('../middleware/auth');
const { reloadRoleOverrides } = require('../lib/rbacOverrides');
const { reloadTemplates } = require('../lib/messageTemplates');
const { getTenantSetting, setTenantSetting } = require('../lib/tenantSettings');
const { invalidateFxCache } = require('../lib/finance');
const { redactSecrets, preserveStoredSecrets } = require('../lib/configSecrets');
const { dateOnlyInTimeZone } = require('../lib/dates');
const { publicLimiter, aiLimiter } = require('../middleware/rateLimits');
const { describeAiFailure, generateAdminAi } = require('../lib/adminAi');
const { writeAuditEvent } = require('../lib/auditTrail');
const { requireContentChange } = require('../lib/contentKeys');
const { invalidateConfig: invalidateMetaCapiConfig } = require('../lib/metaCapi');

function contentBranches(content) {
  if (!Object.prototype.hasOwnProperty.call(content, 'institute.branches')) return null;
  let value = content['institute.branches'];
  try { if (typeof value === 'string') value = JSON.parse(value); } catch (_) {
    throw Object.assign(new Error('institute.branches must contain valid JSON'), { status: 400 });
  }
  if (!Array.isArray(value)) throw Object.assign(new Error('institute.branches must be an array'), { status: 400 });
  const seen = new Set();
  return value.map(raw => {
    const branchKey = String(raw?.id || raw?.key || '').trim();
    const label = String(raw?.label || '').trim();
    if (!/^[a-z0-9_-]{1,120}$/i.test(branchKey) || !label || label.length > 255) {
      throw Object.assign(new Error('Each branch needs a valid id and label'), { status: 400 });
    }
    const normalized = branchKey.toLowerCase();
    if (seen.has(normalized)) throw Object.assign(new Error(`Duplicate branch id: ${branchKey}`), { status: 400 });
    seen.add(normalized);
    return {
      branchKey,
      slug: normalized.replace(/_+/g, '-'),
      label,
      type: ['online', 'physical', 'hybrid', 'other'].includes(raw?.branch_type)
        ? raw.branch_type
        : (normalized.includes('online') ? 'online' : 'physical'),
      // Usable for job postings / staff assignment but excluded from the
      // public "الفرع الأقرب" picker (filtered client-side on the same flag,
      // read straight off this same content['institute.branches'] list) —
      // distinct from `is_active`, which already gates whether a job posting
      // may reference the branch at all.
      internalOnly: raw?.internal_only === true,
    };
  });
}

async function saveContentAndBranchCatalog(req, content) {
  const branches = contentBranches(content);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await setTenantSetting('content', content, {
      tenantId: req.tenantId,
      actorId: req.user?.uid || req.user?.email,
      db: conn,
    });
    if (branches) {
      await conn.query('UPDATE branches SET is_active=0 WHERE tenant_id=?', [req.tenantId]);
      for (const branch of branches) {
        await conn.query(
          `INSERT INTO branches
             (id, tenant_id, branch_key, slug, label, branch_type, timezone, currency, is_active, internal_only)
           VALUES (?,?,?,?,?,?, 'Africa/Cairo', 'EGP', 1, ?)
           ON DUPLICATE KEY UPDATE
             branch_key=VALUES(branch_key), slug=VALUES(slug),
             label=VALUES(label), branch_type=VALUES(branch_type), is_active=1,
             internal_only=VALUES(internal_only)`,
          [uuidv4(), req.tenantId, branch.branchKey, branch.slug, branch.label, branch.type, branch.internalOnly ? 1 : 0]);
      }
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
  if (branches) cacheInvalidate(`branches:${req.tenantId}`);
}

// Settings (adminAiConfig, aiAgentConfig, messagingChannels, fbLeadAdsConfig)
router.get('/api/admin/settings', requireAuth, requireAdmin, async (req, res) => {
  try {
    // The forms that edit these show «محفوظ (••••1234)» from the hints and read the webhook verify token back (it is pasted into Meta's form).
    res.json(redactSecrets(await getTenantSetting('settings', { tenantId: req.tenantId, fallback: {} }), { hints: true, keepVerifyTokens: true }));
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/api/admin/settings', requireAuth, requireAdmin, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    // The frontend saves one section at a time (e.g. { adminAiConfig: {...} }),
    // so this must merge into the existing blob rather than replace it wholesale
    // — setTenantSetting itself does a full REPLACE of the stored JSON, and a
    // naive `setTenantSetting('settings', req.body, ...)` would silently wipe
    // every other section (aiAgentConfig/messagingChannels/fbLeadAdsConfig)
    // on every single save. preserveStoredSecrets also guards against a
    // client echoing back a redacted ('') secret field (from the masked GET
    // response) and overwriting the real stored value with a blank.
    await conn.beginTransaction();
    const existing = await getTenantSetting('settings', { tenantId: req.tenantId, fallback: {}, db: conn });
    const merged = { ...existing, ...preserveStoredSecrets(existing, req.body || {}) };
    await setTenantSetting('settings', merged, { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email, db: conn });
    await writeAuditEvent({
      action: 'admin.settings.updated',
      entityType: 'tenant_settings',
      entityId: 'settings',
      metadata: { sections: Object.keys(req.body || {}).slice(0, 50) },
      req,
      db: conn,
    });
    await conn.commit();
    // The Conversions API keeps its config a minute; a pixel or token just
    // saved should be the one the next lead goes to.
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'metaCapi')) invalidateMetaCapiConfig(req.tenantId);
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

// ── Email settings (sender, SMTP, template) — Admin → Settings → البريد ──────
const { getEmailConfig, invalidateEmailConfig } = require('../lib/email');

// GET current email config (password masked — never sent to the browser).
router.get('/api/admin/settings/email', requireAuth, requireAdmin, async (req, res) => {
  try {
    const c = await getEmailConfig(req.tenantId);
    res.json({ ...c, smtpPass: c.smtpPass ? '********' : '' });
  } catch (e) { logger.error('[email-settings]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// PUT email config. Merges into the saved blob; only overwrites the password when
// a real (non-masked, non-empty) value is supplied.
router.put('/api/admin/settings/email', requireAuth, requireAdmin, async (req, res) => {
  try {
    const allowed = ['smtpHost','smtpPort','smtpUser','smtpPass','senderName','senderAddress','brandColor','headerTitle','headerSubtitle','logoUrl','footerText'];
    const current = await getTenantSetting('email_config', { tenantId: req.tenantId, fallback: {} });
    const next = { ...current };
    for (const k of allowed) {
      if (req.body[k] === undefined) continue;
      if (k === 'smtpPass' && (!req.body[k] || req.body[k] === '********')) continue; // keep existing password
      next[k] = k === 'smtpPort' ? parseInt(req.body[k]) || 465 : req.body[k];
    }
    const senderAddress = String(next.senderAddress || '').trim().toLowerCase();
    if (senderAddress) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(senderAddress)) {
        return res.status(400).json({ error: 'Invalid sender email address' });
      }
      const senderDomain = senderAddress.split('@')[1];
      const smtpDomain = String(next.smtpUser || '').toLowerCase().split('@')[1] || '';
      if (senderDomain !== smtpDomain && !require('../lib/email').isManagedRelay(next.smtpHost)) {
        return res.status(400).json({
          error: 'Sender address must use the SMTP account domain',
          code: 'UNVERIFIED_SENDER_DOMAIN',
        });
      }
    }
    await setTenantSetting('email_config', next, { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email });
    invalidateEmailConfig(req.tenantId);
    res.json({ ok: true });
  } catch (e) { logger.error('[email-settings]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// GET delivery health — did the last real send actually go out?
//
// Receipt and password-reset emails are sent from inside other flows, each of
// which catches its own send error so the flow itself still succeeds. That
// meant SMTP auth could fail for weeks (535 5.7.8) with nothing on screen to
// say so. This reports the last success, the last failure and its reason.
router.get('/api/admin/settings/email/health', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { getDeliveryHealth } = require('../lib/email');
    const health = getDeliveryHealth(req.tenantId);
    res.json({
      ...health,
      healthy: health.failuresSinceSuccess === 0,
      // Nothing has been sent since the last restart — not proof of health.
      unknown: !health.lastSuccessAt && !health.lastFailureAt,
    });
  } catch (e) { logger.error('[email-health]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// POST send a test email to verify the configured SMTP end-to-end.
router.post('/api/admin/settings/email/test', requireAuth, requireAdmin, async (req, res) => {
  try {
    const to = req.body?.to;
    if (!to) return res.status(400).json({ error: 'البريد المُستلِم مطلوب' });
    const { sendEmail: sendEmailBase } = require('../lib/email');
    // 'channel_test': the button that proves the mail settings work. It has to
    // keep working while everything else is silenced, or there is no way to
    // check the channel before turning it back on.
    const sendEmail = (toAddress, subject, html) =>
      sendEmailBase(toAddress, subject, html, { tenantId: req.tenantId, category: 'channel_test' });
    await sendEmail(to, 'اختبار البريد — معهد الدراسات النفسية', '<p>لو وصلتك الرسالة دي يبقى إعدادات البريد شغّالة ✅</p>');
    res.json({ ok: true });
  } catch (e) { res.status(502).json({ error: 'فشل الإرسال: ' + e.message }); }
});

// ── Customer-journey (lifecycle) settings + activity ────────────────────────
const lifecycle = require('../lib/lifecycle');

router.get('/api/admin/settings/lifecycle', requireAuth, requireAdmin, async (req, res) => {
  try { res.json(await lifecycle.describe(req.tenantId)); }
  catch (e) { logger.error('[lifecycle-settings]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

router.put('/api/admin/settings/lifecycle', requireAuth, requireAdmin, async (req, res) => {
  try {
    const enabled = req.body.enabled !== false;
    const steps = (req.body.steps && typeof req.body.steps === 'object') ? req.body.steps : {};
    await setTenantSetting('lifecycle', { enabled, steps }, { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email });
    lifecycle.invalidateConfig(req.tenantId);
    res.json({ ok: true });
  } catch (e) { logger.error('[lifecycle-settings]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Recent journey activity (outbox feed) — shows the automation is alive.
router.get('/api/admin/lifecycle/activity', requireAuth, requireAdmin, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT channel, recipient, subject, status, attempts, created_at, sent_at
       FROM message_outbox WHERE tenant_id=? ORDER BY created_at DESC LIMIT 60`,
      [req.tenantId]
    ).catch(() => [[]]);
    const [[counts]] = await pool.query(
      `SELECT SUM(status='pending') AS pending, SUM(status='sent') AS sent, SUM(status IN ('failed','dead')) AS failed FROM message_outbox WHERE tenant_id=?`,
      [req.tenantId]
    ).catch(() => [[{ pending: 0, sent: 0, failed: 0 }]]);
    res.json({ counts, recent: rows });
  } catch (e) { logger.error('[lifecycle-activity]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// Certificate Auto-Issue Settings
router.get('/api/admin/settings/certificate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const [progress, payment] = await Promise.all([
      getTenantSetting('cert_auto_threshold_progress', { tenantId: req.tenantId, fallback: 70 }),
      getTenantSetting('cert_auto_threshold_payment', { tenantId: req.tenantId, fallback: 90 }),
    ]);
    res.json({
      progress: Number(progress ?? 70),
      payment: Number(payment ?? 90),
    });
  } catch {
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/api/admin/settings/certificate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const p = Math.min(100, Math.max(0, parseFloat(req.body.progress) || 70));
    const pay = Math.min(100, Math.max(0, parseFloat(req.body.payment) || 90));
    await Promise.all([
      setTenantSetting('cert_auto_threshold_progress', p, { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email }),
      setTenantSetting('cert_auto_threshold_payment', pay, { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email }),
    ]);
    res.json({ ok: true, progress: p, payment: pay });
  } catch {
    res.status(500).json({ error: 'Internal server error' });
  }
});

// The catalogue price of the countdown offer's course, for the 50% cap on its typed prices; unknown (0) when it can't be read.
const offerCatalogPrice = req => (courseId, currency) =>
  resolveCatalogPrice(pool, { type: 'course', itemId: courseId, currency, tenantId: req.tenantId }).catch(() => 0);

// Site Content (key-value store)
router.get('/api/admin/content', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_content', 'edit_home_page', 'edit_site_pages', 'edit_course_pages', 'edit_policies', 'edit_site_design', 'edit_seo'), async (req, res) => {
  try {
    res.json(await getTenantSetting('content', { tenantId: req.tenantId, fallback: {} }));
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/api/admin/content', requireAuth, requireAdmin, async (req, res) => {
  try {
    const incoming = req.body && typeof req.body === 'object' ? req.body : null;
    if (!incoming) return res.status(400).json({ error: 'Body must be the full content object' });

    // ── Anti-wipe guard ──────────────────────────────────────────────────────
    // PUT REPLACES the whole content blob. A caller that accidentally sends a
    // PARTIAL object would erase every other setting (branding, payments, RBAC,
    // templates...). Reject suspiciously-small payloads — callers should send the
    // full object (use PATCH for partial merges).
    const existing = await getTenantSetting('content', { tenantId: req.tenantId, fallback: {} });
    const existingKeys = Object.keys(existing).length;
    const incomingKeys = Object.keys(incoming).length;
    if (existingKeys > 5 && incomingKeys < Math.ceil(existingKeys * 0.6)) {
      logger.warn(`[content] PUT rejected: would shrink ${existingKeys}→${incomingKeys} keys (partial-wipe guard)`);
      return res.status(409).json({
        error: `Refused: PUT would drop ${existingKeys - incomingKeys} settings keys (${existingKeys}→${incomingKeys}). Send the full content object, or use PATCH for partial updates.`,
      });
    }

    const offerError = await offerContentError(existing, incoming, offerCatalogPrice(req));
    if (offerError) return res.status(400).json({ error: offerError, code: 'DISCOUNT_OVER_CAP' });

    await saveContentAndBranchCatalog(req, stampManualRates(existing, incoming));
    invalidateFxCache(req.tenantId);
    cacheInvalidate('site_content');
    reloadRoleOverrides(req.tenantId).catch(() => {}); // re-sync backend RBAC enforcement immediately, in every process
    reloadTemplates(req.tenantId).catch(() => {});     // re-sync editable message templates immediately, in every process
    res.json({ ok: true });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error', code: e.code });
  }
});

// The words of the pages are whoever holds that page's permission; the rest of the document is the administrator's (lib/contentKeys.js, key by key).
router.patch('/api/admin/content', requireAuth, requireAdminOrStaff, requireContentChange, async (req, res) => {
  try {
    const existing = await getTenantSetting('content', { tenantId: req.tenantId, fallback: {} });
    // The owner's 50% cap on the site offers (lib/offerContentInput.js): only values this save changes are held to it.
    const offerError = await offerContentError(existing, req.body || {}, offerCatalogPrice(req));
    if (offerError) return res.status(400).json({ error: offerError, code: 'DISCOUNT_OVER_CAP' });
    const merged = stampManualRates(existing, { ...existing, ...req.body });
    // A box taken off الإعدادات ← وسائل الدفع while it holds money is refused (lib/boxBalances.js assertRemovedBoxesEmpty, 25 Nov 2026).
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'finance.payment_methods')) {
      await require('../lib/boxBalances').assertRemovedBoxesEmpty(pool, { tenantId: req.tenantId, before: existing['finance.payment_methods'], after: req.body['finance.payment_methods'] });
    }
    await saveContentAndBranchCatalog(req, merged);
    invalidateFxCache(req.tenantId);
    cacheInvalidate('site_content');
    reloadRoleOverrides(req.tenantId).catch(() => {}); // re-sync backend RBAC enforcement immediately, in every process
    reloadTemplates(req.tenantId).catch(() => {});     // re-sync editable message templates immediately, in every process
    res.json({ ok: true });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(e.status || e.statusCode || 500).json({ error: e.status || e.statusCode ? e.message : 'Internal server error', code: e.code });
  }
});

// FX Rates refresh
router.post('/api/admin/fx-rates/refresh', requireAuth, requireAdminOrStaff, requirePermission('set_site_prices'), async (req, res) => {
  try {
    let rates;
    try { rates = await fetchProviderRates(); } catch (error) {
      logger.warn('[fx-rates] provider:', error.message);
      return res.status(502).json({ error: 'موقع أسعار الصرف مش بيرد — اكتب السعر بإيدك في الإعدادات ← أسعار الصرف', code: 'FX_PROVIDER_DOWN' });
    }
    const sar_to_egp = rates.sarToEgp;
    const usd_to_egp = rates.usdToEgp;
    const updatedAt = await storeTenantRates(req.tenantId, rates, { actorId: req.user?.uid || req.user?.email });
    cacheInvalidate('site_content');
    res.json({ ok: true, sar_to_egp, usd_to_egp, updatedAt });
  } catch (e) {
    logger.error('[fx-rates]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Discounts
router.get('/api/discounts', publicLimiter, async (req, res) => {
  try {
    const rules = await getTenantSetting('discounts', { tenantId: req.tenantId, fallback: [] });
    // «تاريخ الانتهاء» is a date an admin picks, and it means the offer runs
    // through that day. Comparing instants made Date.parse('2026-09-15') into
    // midnight UTC, so the offer left the site at 02:00 or 03:00 Cairo on the
    // day it was meant to run — while the admin's own list, which compares the
    // date strings, still showed it under «الخصومات النشطة».
    const today = dateOnlyInTimeZone();
    res.json((Array.isArray(rules) ? rules : []).filter(rule => (
      rule?.active !== false && (!rule?.expiresAt || String(rule.expiresAt).slice(0, 10) >= today)
    )));
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/api/admin/ai/generate', requireAuth, requireAdminOrStaff, requirePermission('ask_ai'), aiLimiter, async (req, res) => {
  try {
    const settings = await getTenantSetting('settings', { tenantId: req.tenantId, fallback: {} });
    await writeAuditEvent({
      action: 'admin_ai.generate',
      entityType: 'ai_provider_request',
      metadata: {
        provider: settings.adminAiConfig?.provider || null,
        model: settings.adminAiConfig?.model || null,
        messageCount: Array.isArray(req.body?.messages) ? req.body.messages.length : 0,
        systemPromptLength: String(req.body?.systemPrompt || '').length,
      },
      req,
    });
    const info = {};
    const text = await generateAdminAi(settings.adminAiConfig, req.body || {}, undefined, info);
    if (!text) {
      const failure = describeAiFailure(null, info.emptyReason || 'EMPTY');
      logger.warn('[admin-ai] empty answer', { tenantId: req.tenantId, cause: failure.cause, model: settings.adminAiConfig?.model });
      return res.status(failure.status).json({ error: failure.message, code: failure.cause });
    }
    res.json({ text });
  } catch (error) {
    const failure = describeAiFailure(error);
    // The cause is what the production log is searched for: provider_timeout, provider_busy_503, provider_quota, empty_max_tokens, not_configured…
    logger.error('[admin-ai]', { tenantId: req.tenantId, cause: failure.cause, providerStatus: error.providerStatus || null, message: error.message });
    if (failure.message) return res.status(failure.status).json({ error: failure.message, code: failure.cause });
    // The provider's own reason — a key of the wrong kind, a retired model, an
    // exhausted quota — is what lets the admin fix it; lib/adminAi.js has
    // already taken anything resembling a key out of it.
    res.status(502).json({
      error: `مزود الذكاء الاصطناعي رفض الطلب (${error.providerStatus}): ${/has not been used in project|aiplatform.googleapis.com/i.test(error.providerMessage) ? 'مفتاح Google ده محتاج خدمة «Agent Platform API» تتفعّل في مشروعه: افتح اللينك اللي في الرسالة ودوس Enable واستنى 5 دقايق، أو استخدم مفتاح من Google AI Studio (بيبدأ بـ AIza). — ' : ''}${error.providerMessage}`,
      code: failure.cause,
    });
  }
});

router.get('/api/admin/discounts', requireAuth, requireAdminOrStaff, requirePermission('manage_discounts'), async (req, res) => {
  try {
    res.json(await getTenantSetting('discounts', { tenantId: req.tenantId, fallback: [] }));
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/api/admin/discounts', requireAuth, requireAdminOrStaff, requirePermission('manage_discounts'), async (req, res) => {
  try {
    // The owner's 50% cap and a whole rule (lib/discountRulesInput.js): a rule already stored over the cap stays as it was until someone changes it.
    const stored = await getTenantSetting('discounts', { tenantId: req.tenantId, fallback: [] });
    const parsed = parseDiscountRules(req.body, stored);
    if (parsed.error) return res.status(parsed.error.status).json({ error: parsed.error.message, index: parsed.error.index });
    await setTenantSetting('discounts', parsed.value, { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email });
    res.json({ ok: true });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

async function customerNotificationViewer(req) {
  const email = String(req.user?.email || '').trim().toLowerCase();
  const uid = String(req.user?.uid || '').trim();
  // The email arm is dropped when the account carries no email. Left in, it
  // compares `LOWER(TRIM(email))=''`, which matches every subscriber stored
  // with a blank email rather than none of them — and this id decides whose
  // notifications the caller is shown.
  const [[subscriber]] = await pool.query(
    `SELECT id FROM subscribers
      WHERE tenant_id=? AND deleted_at IS NULL
        AND (firebase_uid=?${email ? ' OR LOWER(TRIM(email))=?' : ''})
      LIMIT 1`,
    email ? [req.tenantId, uid, email] : [req.tenantId, uid]
  );
  // An account that has not bought yet has no client record, and the notices are
  // for every signed-in customer: it reads them under its own key. (This threw a
  // 404 — «Subscriber account not found», 39 times in two days — on each sign-in.)
  if (!subscriber) return `user:${uid}`;
  return `subscriber:${subscriber.id}`;
}

// The only types a customer may be shown. Everything else this blob can hold is
// an internal notice raised for staff, and routes/notifications.js gates each of
// those behind a permission before an employee sees it. This blob is gated by
// nothing, so an internal notice that lands here is served to every signed-in
// customer. It held 100 of them: other customers' names as they joined, and
// which salesperson each lead had been handed to. The screen that wrote them
// there was rewired to the real table (NOT-01); this closes the door behind it.
// An allowlist rather than a blocklist, so a type nobody has classified yet is
// withheld instead of leaked.
const CUSTOMER_BROADCAST_TYPES = new Set(['info', 'offer', 'update']);

function activeBroadcasts(items) {
  const now = Date.now();
  return (Array.isArray(items) ? items : []).filter(item => (
    CUSTOMER_BROADCAST_TYPES.has(String(item?.type || '').toLowerCase())
    && item?.active !== false
    && (!item?.expiresAt || Date.parse(item.expiresAt) >= now)
  ));
}

/**
 * The notices written to one client alone — a reply on their ticket (routes/support.js) — in the shape of a broadcast, newest first, with which of them are read.
 * Only for a viewer who is a client of the institute: `subscriber:<id>`.
 */
async function personalNotices(req, viewerKey) {
  const subscriberId = String(viewerKey).startsWith('subscriber:') ? String(viewerKey).slice('subscriber:'.length) : null;
  if (!subscriberId) return { items: [], readIds: [] };
  const [rows] = await pool.query(
    `SELECT id, type, title, message, data_json, read_at, created_at FROM notifications
      WHERE tenant_id=? AND subscriber_id=? AND type IN ('client_ticket_reply','client_live') AND created_at >= NOW() - INTERVAL 30 DAY
      ORDER BY created_at DESC LIMIT 20`, [req.tenantId, subscriberId]);
  return {
    items: rows.map(row => ({ id: row.id, type: 'info', title: row.title, message: row.message, active: true, createdAt: row.created_at, link: row.type === 'client_live' ? 'live' : 'support' })),
    readIds: rows.filter(row => row.read_at).map(row => row.id),
  };
}

/** Marks one personal notice read (or all of this client's, with no id); true when there was one. */
async function readPersonalNotice(req, viewerKey, id) {
  const subscriberId = String(viewerKey).startsWith('subscriber:') ? String(viewerKey).slice('subscriber:'.length) : null;
  if (!subscriberId) return false;
  const [result] = await pool.query(
    `UPDATE notifications SET read_at=COALESCE(read_at, NOW())
      WHERE tenant_id=? AND subscriber_id=? AND type IN ('client_ticket_reply','client_live')${id ? ' AND id=?' : ''}`,
    id ? [req.tenantId, subscriberId, id] : [req.tenantId, subscriberId]);
  return result.affectedRows > 0;
}

// Notification Settings (site_config JSON blob, separate from system notifications table)
router.get('/api/notifications/broadcasts', requireAuth, async (req, res) => {
  try {
    const notifications = activeBroadcasts(await getTenantSetting('notifications', { tenantId: req.tenantId, fallback: [] }));
    const viewerKey = await customerNotificationViewer(req);
    // What was written to this client alone (a reply on their ticket), beside the notices for everyone.
    const personal = await personalNotices(req, viewerKey);
    const ids = notifications.map(item => String(item.id || '')).filter(id => id && id.length <= 36);
    let readIds = [];
    if (ids.length) {
      const placeholders = ids.map(() => '?').join(',');
      const [reads] = await pool.query(
        `SELECT notification_id FROM notification_reads
          WHERE tenant_id=? AND viewer_key=? AND notification_id IN (${placeholders})`,
        [req.tenantId, viewerKey, ...ids]
      );
      readIds = reads.map(row => row.notification_id);
    }
    res.json({ notifications: [...personal.items, ...notifications], readIds: [...personal.readIds, ...readIds] });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error' });
  }
});

router.patch('/api/notifications/broadcasts/:id/read', requireAuth, async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id || id.length > 36) return res.status(400).json({ error: 'Invalid notification id' });
    const notifications = activeBroadcasts(await getTenantSetting('notifications', { tenantId: req.tenantId, fallback: [] }));
    const viewerKey = await customerNotificationViewer(req);
    if (!notifications.some(item => String(item.id) === id)) {
      const read = await readPersonalNotice(req, viewerKey, id);
      return read ? res.json({ ok: true }) : res.status(404).json({ error: 'Notification not found' });
    }
    await pool.query(
      `INSERT INTO notification_reads (notification_id, tenant_id, viewer_key, read_at)
       VALUES (?,?,?,NOW()) ON DUPLICATE KEY UPDATE read_at=VALUES(read_at)`,
      [id, req.tenantId, viewerKey]
    );
    res.json({ ok: true });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error' });
  }
});

router.patch('/api/notifications/broadcasts/read-all', requireAuth, async (req, res) => {
  try {
    const notifications = activeBroadcasts(await getTenantSetting('notifications', { tenantId: req.tenantId, fallback: [] }));
    const ids = [...new Set(notifications.map(item => String(item.id || '')).filter(id => id && id.length <= 36))];
    const viewerKey = await customerNotificationViewer(req);
    await readPersonalNotice(req, viewerKey, null);
    if (!ids.length) return res.json({ ok: true });
    const values = ids.map(() => '(?,?,?,NOW())').join(',');
    await pool.query(
      `INSERT INTO notification_reads (notification_id, tenant_id, viewer_key, read_at)
       VALUES ${values} ON DUPLICATE KEY UPDATE read_at=VALUES(read_at)`,
      ids.flatMap(id => [id, req.tenantId, viewerKey])
    );
    res.json({ ok: true });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Internal server error' });
  }
});

router.get('/api/admin/notification-settings', requireAuth, requireAdminOrStaff, requirePermission('manage_notifications'), async (req, res) => {
  try {
    res.json(await getTenantSetting('notifications', { tenantId: req.tenantId, fallback: [] }));
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/api/admin/notification-settings', requireAuth, requireAdminOrStaff, requirePermission('manage_notifications'), async (req, res) => {
  try {
    // Whatever the admin screen believes it is sending, only a customer
    // broadcast is stored: this list is read by customers. The 100 internal
    // notices found here arrived as a whole feed saved back over the list, so
    // the read filter alone would leave the data sitting in the row.
    const incoming = Array.isArray(req.body) ? req.body : [];
    const broadcasts = incoming.filter(item => CUSTOMER_BROADCAST_TYPES.has(String(item?.type || '').toLowerCase()));
    if (broadcasts.length !== incoming.length) {
      logger.warn(`[notifications] dropped ${incoming.length - broadcasts.length} non-broadcast item(s) from the customer notification list`);
    }
    await setTenantSetting('notifications', broadcasts, { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email });
    res.json({ ok: true });
  } catch (e) {
    logger.error('[route]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
