'use strict';

const express = require('express');
const router = express.Router();

const logger = require('../lib/logger').child({ module: 'communication-admin-route' });
const { pool } = require('../lib/db');
const { uuidv4 } = require('../lib/id');
const { getWaCfg, invalidateWaCfg, resolveProvider, sendWhatsApp } = require('../lib/whatsapp');
const { branchIdForBranch, defaultDigitalBranch } = require('../lib/branches');
const { toIdentity, identitySpellings, cleanImportedPhone, storedPhone } = require('../lib/phoneNumber');
const { getFbLeadConfig } = require('../lib/facebookLeadAds');
const { platformFallback, scopedTenantId } = require('../lib/tenantScope');
const { setTenantSetting } = require('../lib/tenantSettings');
const { knownLeadOrClientEmails } = require('../lib/registrationLead');
const { redactSecrets } = require('../lib/configSecrets');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { whatsappSendLimiter, bulkOperationLimiter } = require('../middleware/rateLimits');
const { failRoute } = require('../lib/helpers');

const routeError = (res, error, message = 'communication admin route failed') => failRoute(res, error, message);

async function greenApiConfig(req) {
  const cfg = await getWaCfg(scopedTenantId(req));
  const instanceId = cfg.instanceId || platformFallback(scopedTenantId(req), process.env.WA_INSTANCE_ID);
  const apiToken = cfg.apiToken || platformFallback(scopedTenantId(req), process.env.WA_API_TOKEN);
  if (resolveProvider(cfg) !== 'green-api' || !instanceId || !apiToken) return null;
  if (!/^\d{1,20}$/.test(String(instanceId)) || !/^[A-Za-z0-9_-]{10,120}$/.test(String(apiToken))) return null;
  return { instanceId: String(instanceId), apiToken: String(apiToken) };
}

router.get('/api/admin/whatsapp-config', requireAuth, requireAdmin, async (req, res) => {
  try {
    const cfg = await getWaCfg(scopedTenantId(req));
    // Never return the token to frontend
    res.json({
      provider: resolveProvider(cfg),
      instanceId: cfg.instanceId || platformFallback(scopedTenantId(req), process.env.WA_INSTANCE_ID) || '',
      hasToken: !!(cfg.apiToken || platformFallback(scopedTenantId(req), process.env.WA_API_TOKEN)),
      metaPhoneId: cfg.metaPhoneId || platformFallback(scopedTenantId(req), process.env.WHATSAPP_PHONE_ID) || '',
      hasMetaToken: !!(cfg.metaToken || platformFallback(scopedTenantId(req), process.env.WHATSAPP_TOKEN)),
    });
  } catch (e) { routeError(res, e); }
});

// GET /api/admin/facebook-lead-ads-config
router.get('/api/admin/facebook-lead-ads-config', requireAuth, requireAdmin, async (req, res) => {
  try {
    const cfg = await getFbLeadConfig(scopedTenantId(req));
    // redactSecrets() strips appSecret fully; pageAccessToken keeps its own
    // masked-placeholder convention, since the save flow depends on it to
    // detect "unchanged" vs "user typed a new token".
    //
    // verifyToken is deliberately returned as it is. The screen offers an input
    // for it and instructs the admin to paste it into Facebook's webhook form,
    // so a blanked value is not a protected value — it is a broken field, and
    // that is exactly what it was.
    res.json({
      ...redactSecrets(cfg),
      verifyToken: cfg.verifyToken || '',
      pageAccessToken: cfg.pageAccessToken ? '••••••••' : '',
      hasToken: !!(cfg.pageAccessToken),
    });
  } catch (e) { routeError(res, e); }
});

// PUT /api/admin/facebook-lead-ads-config
router.put('/api/admin/facebook-lead-ads-config', requireAuth, requireAdmin, async (req, res) => {
  try {
    const incoming = req.body;
    // Merge with existing (don't overwrite token if masked placeholder sent)
    const existing = await getFbLeadConfig(scopedTenantId(req));
    const pageAccessToken = (incoming.pageAccessToken && !incoming.pageAccessToken.startsWith('•'))
      ? incoming.pageAccessToken.trim()
      : existing.pageAccessToken;
    const merged = { ...existing, ...incoming, pageAccessToken, updatedAt: new Date().toISOString() };
    await setTenantSetting('facebook_lead_ads', merged, {
      tenantId: scopedTenantId(req),
      actorId: req.user?.uid || req.user?.email,
    });
    res.json({ ok: true });
  } catch (e) { routeError(res, e); }
});

// PUT /api/admin/whatsapp-config
router.put('/api/admin/whatsapp-config', requireAuth, requireAdmin, async (req, res) => {
  try {
    const tenantId = scopedTenantId(req);
    const existing = await getWaCfg(tenantId);
    const incoming = req.body || {};
    const merged = {
      ...existing,
      provider: incoming.provider || existing.provider || 'green-api',
      instanceId: String(incoming.instanceId ?? existing.instanceId ?? '').trim(),
      apiToken: String(incoming.apiToken || existing.apiToken || '').trim(),
      metaPhoneId: String(incoming.metaPhoneId ?? existing.metaPhoneId ?? '').trim(),
      metaToken: String(incoming.metaToken || existing.metaToken || '').trim(),
    };
    if (merged.provider === 'green-api' && (!merged.instanceId || !merged.apiToken)) {
      return res.status(400).json({ error: 'instanceId and apiToken required' });
    }
    if (merged.provider === 'meta' && (!merged.metaPhoneId || !merged.metaToken)) {
      return res.status(400).json({ error: 'metaPhoneId and metaToken required' });
    }
    await setTenantSetting('whatsapp_config', merged, {
      tenantId, actorId: req.user?.uid || req.user?.email,
    });
    invalidateWaCfg(tenantId);
    res.json({ ok: true });
  } catch (e) { routeError(res, e); }
});

// POST /api/admin/whatsapp-send  — send a single WhatsApp (admin manual send)
router.post('/api/admin/whatsapp-send', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { phone, message } = req.body;
    if (!phone || !message) return res.status(400).json({ error: 'phone and message required' });
    // Direct: the admin waits for the answer. As 'broadcast' it is still
    // refused to a number that wrote «ستوب» (lib/whatsapp.js).
    const result = await sendWhatsApp(phone, message, { tenantId: scopedTenantId(req), category: 'broadcast' });
    if (!result.ok) return res.status(400).json({ error: 'WhatsApp send failed', detail: result.reason });
    res.json({ ok: true });
  } catch (e) { routeError(res, e); }
});

// POST /api/admin/whatsapp-bulk  — send WhatsApp to multiple leads/subscribers
router.post('/api/admin/whatsapp-bulk', requireAuth, requireAdmin, bulkOperationLimiter, async (req, res) => {
  try {
    const { phones, message } = req.body;
    if (!Array.isArray(phones) || phones.length === 0) return res.status(400).json({ error: 'phones array required' });
    if (!message) return res.status(400).json({ error: 'message required' });
    if (phones.length > 200) return res.status(400).json({ error: 'Max 200 recipients per call' });

    const results = { sent: 0, failed: 0, errors: [] };
    for (const phone of phones) {
      // Small delay between each send to avoid API throttling
      await new Promise(r => setTimeout(r, 300));
      // Direct, number by number: the screen reports each result. Numbers that
      // wrote «ستوب» are refused by the gate as 'opted_out'.
      const r = await sendWhatsApp(phone, message, { tenantId: scopedTenantId(req), category: 'broadcast' });
      if (r.ok) results.sent++;
      else { results.failed++; results.errors.push({ phone, reason: String(r.reason) }); }
    }
    res.json({ ok: true, ...results });
  } catch (e) { routeError(res, e); }
});

// ─────────────────────────────────────────────────────────────────────────────
// CSV / EXCEL BULK LEAD IMPORT
// ─────────────────────────────────────────────────────────────────────────────
// POST /api/admin/leads/import  — body: { leads: [{name,phone,email,source,notes},...] }
// Frontend parses the CSV/Excel then sends the parsed rows as JSON (no multer needed)
router.post('/api/admin/leads/import', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { leads } = req.body;
    if (!Array.isArray(leads) || leads.length === 0) return res.status(400).json({ error: 'leads array required' });
    if (leads.length > 500) return res.status(413).json({ error: 'الاستيراد محدود بـ 500 ليد في المرة الواحدة — قسّم الملف على دفعات.', code: 'IMPORT_BATCH_TOO_LARGE', maxRows: 500 });

    // Every row with anything in it comes in, whatever is wrong with it (a short or filler number, no number, no
    // name): the lead is created and the problem is written on its notes, for someone to fix. Only an empty row and
    // a repeat of someone already there are left out — «لازم ترفع كل العملاء ماعدا المكرر ولو في غلط اكتب».
    // A Saudi mobile (5XXXXXXXX / 05XXXXXXXX) gets 966 in front and lands in the Saudi branch.
    const valid = [], errors = [];
    let flagged = 0;
    for (const l of leads) {
      const name = String(l.name || '').trim();
      const email = String(l.email || '').trim();
      if (!name && !String(l.phone || '').trim() && !email) { errors.push(`سطر فاضي: ${JSON.stringify(l)}`); continue; }
      const cleaned = cleanImportedPhone(l.phone);
      const problems = [cleaned.problem, !name ? 'الاسم ناقص' : ''].filter(Boolean);
      valid.push({ ...l, name: name || 'بدون اسم', email, phone: cleaned.phone, saudi: cleaned.saudi, problems });
    }

    let imported = 0, skipped = 0;
    if (valid.length > 0) {
      const tenantId = scopedTenantId(req);
      // Matched by the number's identity, every spelling of it: «0101…», «+20101…»
      // and «20101…» are one person. Comparing the typed string let the same
      // client in again under a different spelling (the unique key is on the raw
      // text), and a sheet's own repeats were counted as imported while
      // INSERT IGNORE quietly dropped them.
      const spellings = [...new Set(valid.filter(l => l.phone).flatMap(l => [l.phone, ...identitySpellings(l.phone)]))];
      const existIdentities = new Set();
      if (spellings.length) {
        const ph = spellings.map(() => '?').join(',');
        // A client's second number is theirs too, and an archived lead is still that person (13 Dec 2026, the owner: no
        // lead twice by phone or email). Hidden leads were left out, so an archived person came in again as new.
        const [subRows] = await pool.query(`SELECT phone, phone2 FROM subscribers WHERE (phone IN (${ph}) OR phone2 IN (${ph})) AND tenant_id=?`, [...spellings, ...spellings, tenantId]);
        const [leadRows] = await pool.query(`SELECT phone FROM leads WHERE phone IN (${ph}) AND merged_into_lead_id IS NULL AND tenant_id=?`, [...spellings, tenantId]);
        [...subRows, ...leadRows].flatMap(r => [r.phone, r.phone2]).map(toIdentity).filter(Boolean).forEach(identity => existIdentities.add(identity));
      }
      // The email is the person too, on a lead or a client, in any letter case.
      const emails = [...new Set(valid.map(l => l.email.toLowerCase()).filter(Boolean))];
      const knownEmails = await knownLeadOrClientEmails(pool, tenantId, emails);
      // A row with no number is told apart by its name (a lead already kept with no number, by that name, is the same one).
      const bareNames = valid.filter(l => !l.phone).map(l => l.name);
      const knownBare = new Set();
      if (bareNames.length) {
        const [bareRows] = await pool.query(
          `SELECT name FROM leads WHERE tenant_id=? AND (phone IS NULL OR phone='') AND name IN (${bareNames.map(() => '?').join(',')})`,
          [tenantId, ...bareNames]);
        bareRows.forEach(r => knownBare.add(String(r.name).trim().toLowerCase()));
      }
      const seenInFile = new Set();

      const insertRows = [], insertParams = [];
      for (const l of valid) {
        const identity = toIdentity(l.phone);
        const bareKey = !l.phone ? `name:${l.name.toLowerCase()}` : '';
        const mailKey = l.email ? `mail:${l.email.toLowerCase()}` : '';
        if ((identity && (existIdentities.has(identity) || seenInFile.has(identity)))
          || (mailKey && (knownEmails.has(l.email.toLowerCase()) || seenInFile.has(mailKey)))
          || (bareKey && (knownBare.has(l.name.toLowerCase()) || seenInFile.has(bareKey)))) {
          skipped++;
          errors.push(`${l.phone || l.name} موجود بالفعل`);
          continue;
        }
        if (identity) seenInFile.add(identity);
        if (mailKey) seenInFile.add(mailKey);
        if (bareKey) seenInFile.add(bareKey);
        const importBranch = l.branch ? defaultDigitalBranch(l.branch) : (l.saudi ? 'ONLINE_SAUDI' : defaultDigitalBranch(l.branch));
        const notes = [l.problems.length ? `⚠ مشاكل في الاستيراد: ${l.problems.join(' ، ')}` : '', l.notes?.trim() || ''].filter(Boolean).join(' | ').slice(0, 2000) || null;
        if (l.problems.length) { flagged++; if (errors.length < 20) errors.push(`${l.name}: ${l.problems.join(' ، ')}`); }
        insertRows.push('(?,?,?,?,?,?,?,?,?,?,?)');
        insertParams.push(
          // Kept in the one shape every lead has (lib/phoneNumber.js storedPhone), so every later check meets it.
          uuidv4(), tenantId, l.name, l.email || null, storedPhone(l.phone, importBranch) || null,
          l.source?.trim() || 'استيراد CSV', l.status || 'new',
          notes, JSON.stringify({ branch: importBranch }), importBranch, branchIdForBranch(importBranch)
        );
        imported++;
      }
      if (insertRows.length > 0) {
        await pool.query(
          `INSERT IGNORE INTO leads (id, tenant_id, name, email, phone, source, status, notes, crm_json, branch, branch_id) VALUES ${insertRows.join(',')}`,
          insertParams
        );
      }
    }
    res.json({ ok: true, imported, skipped, flagged, errors: errors.slice(0, 20) });
  } catch (e) { routeError(res, e); }
});

// POST /api/admin/whatsapp-proxy/chats — list chats for a specific WA instance
router.post('/api/admin/whatsapp-proxy/chats', requireAuth, requireAdmin, async (req, res) => {
  try {
    const cfg = await greenApiConfig(req);
    if (!cfg) return res.status(409).json({ error: 'Green API WhatsApp is not configured' });
    const { instanceId, apiToken } = cfg;
    const r = await fetch(`https://api.green-api.com/waInstance${instanceId}/getChats/${apiToken}`, { signal: AbortSignal.timeout(8000) });
    const data = await r.json();
    res.json(data);
  } catch (e) { routeError(res, e); }
});

// POST /api/admin/whatsapp-proxy/history — chat message history for a specific instance
router.post('/api/admin/whatsapp-proxy/history', requireAuth, requireAdmin, async (req, res) => {
  const { chatId, count = 30 } = req.body;
  if (!chatId || !/^[\d\-]+@(c|g)\.us$/.test(String(chatId))) return res.status(400).json({ error: 'invalid chatId' });
  try {
    const cfg = await greenApiConfig(req);
    if (!cfg) return res.status(409).json({ error: 'Green API WhatsApp is not configured' });
    const { instanceId, apiToken } = cfg;
    const r = await fetch(`https://api.green-api.com/waInstance${instanceId}/getChatHistory/${apiToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId, count: Math.min(Number(count), 100) }),
      signal: AbortSignal.timeout(8000),
    });
    const data = await r.json();
    res.json(data);
  } catch (e) { routeError(res, e); }
});

// POST /api/admin/whatsapp-proxy/send — send msg via a specific rep's WA instance
router.post('/api/admin/whatsapp-proxy/send', requireAuth, requireAdmin, whatsappSendLimiter, async (req, res) => {
  const { phone, message } = req.body;
  if (!phone || !message) return res.status(400).json({ error: 'missing phone or message' });
  try {
    // Direct: one message an admin sends by hand and waits on.
    const result = await sendWhatsApp(String(phone), String(message).slice(0, 4096), { tenantId: scopedTenantId(req), category: 'broadcast' });
    if (result.ok) res.json(result);
    else res.status(400).json({ ok: false, reason: result.reason });
  } catch (e) { routeError(res, e); }
});

// Moved here from the removed SaaS control-plane routes (16 Dec 2026): it is the institute's own delivery health.
/**
 * Whether the institute can actually reach anybody.
 *
 * The outbox has been announcing this all along — «⚠️ قناة إيميل متوقفة», 77
 * times, the latest today — and not one of the 1,190 delivery notices has ever
 * been read. A notification in a bell is not where a three-month outage should
 * live: the email channel has never delivered a single message, 2,152 attempts
 * to 844 recipients have failed on `535 authentication failed` since 21 June,
 * and 145 of them were «تأكيد الدفع وتفعيل وصولك» to somebody who had paid.
 *
 * So it is a standing fact you can ask for, and a monitor can poll, rather than
 * one more unread notice. The fix for the failure itself is the SMTP password —
 * that is not something code can supply.
 */
router.get('/api/admin/channel-health', requireAuth, requireAdminOrStaff, requirePermission('view_settings'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT channel,
              SUM(status = 'sent')  AS sent,
              SUM(status = 'dead')  AS dead,
              MAX(CASE WHEN status = 'sent' THEN sent_at END)    AS last_sent_at,
              MAX(CASE WHEN status = 'dead' THEN created_at END) AS last_failure_at,
              SUBSTRING_INDEX(GROUP_CONCAT(
                CASE WHEN status = 'dead' THEN last_error END
                ORDER BY created_at DESC SEPARATOR '||'), '||', 1) AS latest_error
         FROM message_outbox
        WHERE tenant_id = ?
        GROUP BY channel`,
      [req.tenantId]
    );

    const channels = rows.map(row => {
      const sent = Number(row.sent) || 0;
      const dead = Number(row.dead) || 0;
      const attempted = sent + dead;
      return {
        channel: row.channel,
        sent,
        failed: dead,
        // Never delivered anything is a different problem from stopped working.
        state: sent === 0 && dead > 0 ? 'never_worked'
          : dead > sent ? 'failing'
            : dead > 0 ? 'degraded' : 'ok',
        failureRate: attempted ? Math.round((dead / attempted) * 100) : 0,
        lastSentAt: row.last_sent_at || null,
        lastFailureAt: row.last_failure_at || null,
        latestError: row.latest_error ? String(row.latest_error).slice(0, 200) : null,
      };
    });

    res.json({
      channels,
      healthy: channels.every(c => c.state === 'ok'),
      checkedAt: new Date().toISOString(),
    });
  } catch (e) {
    logger.error('[channel-health]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
