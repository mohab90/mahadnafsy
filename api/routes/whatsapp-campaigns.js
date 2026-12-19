'use strict';
/**
 * WhatsApp marketing campaigns.
 *
 * The important route here is the dry run. A WhatsApp blast cannot be recalled
 * and a bad one costs the number its reputation, so the composer can always ask
 * "who exactly would receive this, and who wouldn't, and why" before committing
 * — and the preview is computed by the same function the send uses, so the two
 * can never disagree.
 */
const express = require('express');
const router = express.Router();

const logger = require('../lib/logger').child({ module: 'whatsapp-campaigns' });
const { pool } = require('../lib/db');
const { uuidv4 } = require('../lib/id');
const { tryJson } = require('../lib/helpers');
const campaigns = require('../lib/whatsappCampaigns');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { bulkOperationLimiter } = require('../middleware/rateLimits');

const view = [requireAuth, requireAdminOrStaff, requirePermission('view_dashboard')];
const manage = [requireAuth, requireAdminOrStaff, requirePermission('manage_settings')];

function fail(res, error, message) {
  if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message });
  logger.error(message, error);
  return res.status(500).json({ error: 'Internal server error' });
}

/**
 * What happened after «sent»: WhatsApp's delivered and read receipts land on
 * the outbox row (lib/whatsappDelivery.js), and a reply is the customer
 * writing to the company number after the message went out — read off the
 * team inbox, whose contact key is the same dialable number the campaign used.
 */
const DELIVERED = "(o.delivered_at IS NOT NULL OR o.read_at IS NOT NULL OR o.delivery_status IN ('delivered','read'))";
const READ = "(o.read_at IS NOT NULL OR o.delivery_status = 'read')";
const REPLIED = `EXISTS (SELECT 1 FROM inbox_threads t
                  WHERE t.tenant_id = r.tenant_id AND t.platform = 'whatsapp' AND t.contact_key = r.phone
                    AND t.last_inbound_at >= o.sent_at)`;

async function campaignFunnel(tenantId, ids) {
  const out = new Map();
  if (!ids.length) return out;
  const [rows] = await pool.query(
    `SELECT r.campaign_id,
            SUM(${DELIVERED}) AS delivered,
            SUM(${READ}) AS readc,
            SUM(o.sent_at IS NOT NULL AND ${REPLIED}) AS replied
       FROM whatsapp_campaign_recipients r
       JOIN message_outbox o ON o.id = r.outbox_id AND o.tenant_id = r.tenant_id
      WHERE r.tenant_id = ? AND r.campaign_id IN (?)
      GROUP BY r.campaign_id`,
    [tenantId, ids]);
  for (const row of rows) {
    out.set(row.campaign_id, { delivered: Number(row.delivered) || 0, read: Number(row.readc) || 0, replied: Number(row.replied) || 0 });
  }
  return out;
}

const COLUMNS = `id, name, message_template, template_name, template_language, template_params_json,
  channel_id, audience, audience_filter,
  throttle_per_minute, status, scheduled_at, sent_at, recipient_count, sent_count,
  fail_count, skipped_count, created_by, created_at, updated_at`;

router.get('/api/admin/whatsapp-campaigns', ...view, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT ${COLUMNS} FROM whatsapp_campaigns WHERE tenant_id=?
        ORDER BY created_at DESC LIMIT 200`, [req.tenantId]
    );
    const funnel = await campaignFunnel(req.tenantId, rows.filter(r => r.recipient_count > 0).map(r => r.id));
    res.json(rows.map(row => ({
      ...row,
      audience_filter: tryJson(row.audience_filter, {}),
      variables: campaigns.templateVariables(row.message_template),
      delivered_count: funnel.get(row.id)?.delivered || 0,
      read_count: funnel.get(row.id)?.read || 0,
      replied_count: funnel.get(row.id)?.replied || 0,
    })));
  } catch (error) { fail(res, error, 'campaign list failed'); }
});

/**
 * An approved Meta template, as the composer sends it: { name, language,
 * params: ['{{name}}', …] }. Checked here so a campaign cannot be saved with a
 * template the send would be refused for.
 */
function readTemplate(body) {
  const name = String(body.templateName || '').trim();
  if (!name) return { name: null, language: null, params: null };
  if (!/^[a-z0-9_]{1,512}$/.test(name)) throw Object.assign(new Error('اسم القالب مش صحيح'), { statusCode: 400 });
  const language = String(body.templateLanguage || 'ar').trim();
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(language)) throw Object.assign(new Error('لغة القالب مش صحيحة'), { statusCode: 400 });
  const params = Array.isArray(body.templateParams) ? body.templateParams.map(p => String(p ?? '').slice(0, 300)) : [];
  if (params.length > 10) throw Object.assign(new Error('القالب فيه متغيرات أكتر من المسموح'), { statusCode: 400 });
  return { name, language, params: JSON.stringify(params) };
}

/** The company number's approved templates, from Meta. */
router.get('/api/admin/whatsapp-campaigns/templates', ...view, async (req, res) => {
  try {
    const result = await require('../lib/whatsapp').listMetaTemplates(req.tenantId);
    if (!result.ok) {
      const REASONS = {
        templates_need_meta: 'القوالب محتاجة رقم الشركة على واتساب الرسمي (Meta Cloud API)',
        waba_missing: 'ضيف «WhatsApp Business Account ID» في بيانات قناة رقم الشركة',
      };
      return res.json({ templates: [], error: REASONS[result.reason] || `ميتا رفضت: ${result.reason}` });
    }
    res.json({ templates: result.templates });
  } catch (error) { fail(res, error, 'template list failed'); }
});

/**
 * A new template, sent to Meta for approval from here. It is checked first (lib/metaTemplates.js) so what reaches Meta can be approved;
 * the answer is PENDING and the template shows in the list above as soon as Meta has decided.
 */
router.post('/api/admin/whatsapp-campaigns/templates', requireAuth, requireAdminOrStaff, requirePermission('manage_wa_campaigns'), bulkOperationLimiter, async (req, res) => {
  try {
    const result = await require('../lib/metaTemplates').createTemplate(req.tenantId, req.body || {});
    if (!result.ok) {
      const REASONS = {
        templates_need_meta: 'القوالب محتاجة رقم الشركة على واتساب الرسمي (Meta Cloud API)',
        waba_missing: 'ضيف «WhatsApp Business Account ID» في بيانات قناة رقم الشركة',
      };
      return res.status(409).json({ error: REASONS[result.reason] || `ميتا رفضت القالب: ${result.reason}`, code: result.code || result.reason });
    }
    logger.info('[wa-template] submitted', { name: result.name, language: result.language, actor: req.user?.email || null });
    res.json({ ok: true, name: result.name, language: result.language, status: result.status });
  } catch (error) { fail(res, error, 'template create failed'); }
});

/** Remove a template from the company number's account. */
router.delete('/api/admin/whatsapp-campaigns/templates/:name', requireAuth, requireAdminOrStaff, requirePermission('manage_wa_campaigns'), bulkOperationLimiter, async (req, res) => {
  try {
    const result = await require('../lib/metaTemplates').deleteTemplate(req.tenantId, req.params.name);
    if (!result.ok) return res.status(409).json({ error: `ميتا رفضت الحذف: ${result.reason}` });
    logger.info('[wa-template] deleted', { name: req.params.name, actor: req.user?.email || null });
    res.json({ ok: true });
  } catch (error) { fail(res, error, 'template delete failed'); }
});

/** How many numbers asked to stop promotional messages. */
router.get('/api/admin/whatsapp-campaigns/opt-outs', ...view, async (req, res) => {
  try {
    const [[row]] = await pool.query(
      "SELECT COUNT(*) AS total FROM marketing_suppressions WHERE tenant_id=? AND channel='whatsapp'", [req.tenantId]);
    res.json({ total: Number(row.total) || 0 });
  } catch (error) { fail(res, error, 'opt-out count failed'); }
});

router.post('/api/admin/whatsapp-campaigns', requireAuth, requireAdminOrStaff, requirePermission('manage_wa_campaigns'), async (req, res) => {
  try {
    const { name, messageTemplate, audience, audienceFilter, channelId, throttlePerMinute, scheduledAt } = req.body || {};
    if (!String(name || '').trim()) return res.status(400).json({ error: 'اسم الحملة مطلوب' });
    if (!String(messageTemplate || '').trim()) return res.status(400).json({ error: 'نص الرسالة مطلوب' });
    const template = readTemplate(req.body || {});
    // A company number only; none named: customer service's, or Dokki's for Dokki's branch (lib/whatsappCampaigns.js).
    if (channelId) await campaigns.assertCompanyChannel(req.tenantId, channelId, { connected: false });
    const chosenChannel = await campaigns.resolveCampaignChannel({ tenantId: req.tenantId, channelId, filter: audienceFilter || {} });

    const id = uuidv4();
    await pool.query(
      `INSERT INTO whatsapp_campaigns
         (id, tenant_id, name, message_template, template_name, template_language, template_params_json,
          channel_id, audience, audience_filter, throttle_per_minute, scheduled_at, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        id, req.tenantId, String(name).trim().slice(0, 200), String(messageTemplate).trim(),
        template.name, template.language, template.params,
        chosenChannel,
        ['leads', 'subscribers', 'all', 'manual', 'segment'].includes(audience) ? audience : 'leads',
        audienceFilter ? JSON.stringify(audienceFilter) : null,
        Math.max(campaigns.MIN_THROTTLE, Math.min(Number(throttlePerMinute) || 60, campaigns.MAX_THROTTLE)),
        scheduledAt || null,
        req.user?.email || req.staffRecord?.name || 'admin',
      ]
    );
    const [[row]] = await pool.query(`SELECT ${COLUMNS} FROM whatsapp_campaigns WHERE id=? AND tenant_id=?`, [id, req.tenantId]);
    res.status(201).json({ ...row, audience_filter: tryJson(row.audience_filter, {}) });
  } catch (error) { fail(res, error, 'campaign create failed'); }
});

router.patch('/api/admin/whatsapp-campaigns/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_wa_campaigns'), async (req, res) => {
  try {
    const [[existing]] = await pool.query(
      'SELECT id, status FROM whatsapp_campaigns WHERE id=? AND tenant_id=? LIMIT 1',
      [req.params.id, req.tenantId]
    );
    if (!existing) return res.status(404).json({ error: 'الحملة غير موجودة' });
    // Editing a campaign mid-flight would mean some recipients got the old text
    // and some the new one, with no record of which.
    if (!['draft', 'scheduled', 'failed'].includes(existing.status)) {
      return res.status(409).json({ error: 'لا يمكن تعديل حملة بدأ إرسالها' });
    }
    const { name, messageTemplate, audience, audienceFilter, channelId, throttlePerMinute, scheduledAt } = req.body || {};
    const sets = [];
    const params = [];
    if (name !== undefined) { sets.push('name=?'); params.push(String(name).trim().slice(0, 200)); }
    if (messageTemplate !== undefined) { sets.push('message_template=?'); params.push(String(messageTemplate).trim()); }
    if (audience !== undefined) { sets.push('audience=?'); params.push(audience); }
    if (audienceFilter !== undefined) { sets.push('audience_filter=?'); params.push(audienceFilter ? JSON.stringify(audienceFilter) : null); }
    if (channelId) await campaigns.assertCompanyChannel(req.tenantId, channelId, { connected: false });
    if (channelId !== undefined) { sets.push('channel_id=?'); params.push(channelId || null); }
    if (throttlePerMinute !== undefined) {
      sets.push('throttle_per_minute=?');
      params.push(Math.max(campaigns.MIN_THROTTLE, Math.min(Number(throttlePerMinute) || 60, campaigns.MAX_THROTTLE)));
    }
    if (scheduledAt !== undefined) { sets.push('scheduled_at=?'); params.push(scheduledAt || null); }
    if (req.body?.templateName !== undefined) {
      const template = readTemplate(req.body);
      sets.push('template_name=?', 'template_language=?', 'template_params_json=?');
      params.push(template.name, template.language, template.params);
    }
    if (!sets.length) return res.json({ ok: true, unchanged: true });
    params.push(req.params.id, req.tenantId);
    await pool.query(`UPDATE whatsapp_campaigns SET ${sets.join(', ')} WHERE id=? AND tenant_id=?`, params);
    const [[row]] = await pool.query(`SELECT ${COLUMNS} FROM whatsapp_campaigns WHERE id=? AND tenant_id=?`, [req.params.id, req.tenantId]);
    res.json({ ...row, audience_filter: tryJson(row.audience_filter, {}) });
  } catch (error) { fail(res, error, 'campaign update failed'); }
});

router.delete('/api/admin/whatsapp-campaigns/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_wa_campaigns'), async (req, res) => {
  try {
    const [result] = await pool.query(
      "DELETE FROM whatsapp_campaigns WHERE id=? AND tenant_id=? AND status IN ('draft','scheduled','cancelled','failed')",
      [req.params.id, req.tenantId]
    );
    if (!result.affectedRows) return res.status(409).json({ error: 'لا يمكن حذف حملة تم إرسالها' });
    res.json({ ok: true });
  } catch (error) { fail(res, error, 'campaign delete failed'); }
});

/**
 * Dry run: exactly who would receive this, and who would not.
 * Costs nothing and sends nothing — this is what makes a blast reviewable.
 */
router.post('/api/admin/whatsapp-campaigns/:id/preview', ...view, bulkOperationLimiter, async (req, res) => {
  try {
    const [[campaign]] = await pool.query(
      `SELECT ${COLUMNS} FROM whatsapp_campaigns WHERE id=? AND tenant_id=? LIMIT 1`,
      [req.params.id, req.tenantId]
    );
    if (!campaign) return res.status(404).json({ error: 'الحملة غير موجودة' });

    // The first page shows the samples and the reasons; past it, the count is the database's over the whole audience (before duplicates and
    // opt-outs, so «about»): the send walks every page (lib/whatsappCampaigns.js continueQueuedCampaigns), nobody is cut off.
    const filter = tryJson(campaign.audience_filter, {});
    const { recipients, skipped, capReached } = await campaigns.buildAudience({
      tenantId: req.tenantId, audience: campaign.audience, filter, limit: campaigns.PAGE_SIZE,
    });
    const count = capReached ? await campaigns.countAudience({ tenantId: req.tenantId, audience: campaign.audience, filter }) : recipients.length;

    const perMinute = campaign.throttle_per_minute || 60;
    res.json({
      recipientCount: count,
      skippedCount: skipped.length,
      // true: the count is the whole audience before duplicates and opt-outs are taken out (it is sent to in batches)
      capReached,
      estimatedMinutes: Math.ceil(count / perMinute),
      // A handful of rendered examples — enough to catch a broken placeholder
      // without shipping the whole customer list into the browser.
      samples: recipients.slice(0, 5).map(person => ({
        name: person.name,
        phone: person.dialable,
        message: campaigns.renderTemplate(campaign.message_template, campaigns.personValues(person)),
        templateParams: campaigns.templateFor(campaign, person)?.params || null,
      })),
      skipReasons: skipped.slice(0, 20).map(s => ({ name: s.name, phone: s.phone, reason: s.reason })),
    });
  } catch (error) { fail(res, error, 'campaign preview failed'); }
});

/** Queue it. Paced by the outbox; nothing is sent inline. */
router.post('/api/admin/whatsapp-campaigns/:id/send', requireAuth, requireAdminOrStaff, requirePermission('manage_wa_campaigns'), bulkOperationLimiter, async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    await conn.beginTransaction();
    transactionStarted = true;
    const [[campaign]] = await conn.query(
      `SELECT ${COLUMNS} FROM whatsapp_campaigns WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE`,
      [req.params.id, req.tenantId]
    );
    if (!campaign) { await conn.rollback(); transactionStarted = false; return res.status(404).json({ error: 'الحملة غير موجودة' }); }
    // FOR UPDATE plus this check is what stops a double-clicked send from
    // queueing the campaign twice.
    if (!['draft', 'scheduled', 'failed'].includes(campaign.status)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'الحملة قيد الإرسال أو تم إرسالها' });
    }

    // Refuse rather than fall back: an admin who picked a number that is not connected, or is not the company's, and got another
    // would only find out from a customer. A campaign that names none goes from customer service's number (Dokki's for Dokki's branch),
    // kept on the campaign so its later pages go from the same one.
    const filter = tryJson(campaign.audience_filter, {});
    const channelId = await campaigns.resolveCampaignChannel({ tenantId: req.tenantId, channelId: campaign.channel_id, filter }, conn);
    if (channelId) await campaigns.assertCompanyChannel(req.tenantId, channelId, {}, conn);
    if (channelId && !campaign.channel_id) await conn.query('UPDATE whatsapp_campaigns SET channel_id=? WHERE id=? AND tenant_id=?', [channelId, campaign.id, req.tenantId]);

    // Refused before anything is queued: a closed category would have every
    // message dead-lettered on its first attempt, a campaign that "sent" nothing.
    if (!await require('../lib/whatsapp').isCategoryOpen('broadcast', req.tenantId)) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({
        error: 'إرسال الحملات مقفول — افتحه من «صحة الرسايل ← أنواع رسايل الواتساب المسموح بيها» (الحملات الجماعية)',
        code: 'BROADCAST_DISABLED',
      });
    }

    // The first page now; the rest a page at a time while the queue runs (continueQueuedCampaigns) — everyone in the audience, not the
    // newest 20,000 (18 Nov 2026).
    const page = await campaigns.queueCampaignPage({
      tenantId: req.tenantId, campaign: { ...campaign, filter }, channelId,
    }, conn);
    if (!page.queued && !page.nextCursor) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'لا يوجد مستقبلون لهذه الحملة', skippedCount: page.skipped });
    }
    const queued = page.queued;
    const total = page.nextCursor ? await campaigns.countAudience({ tenantId: req.tenantId, audience: campaign.audience, filter }, conn) : queued;
    const estimatedMinutes = Math.ceil(total / page.perMinute);
    await conn.query('UPDATE whatsapp_campaigns SET audience_cursor=?, audience_done=? WHERE id=? AND tenant_id=?',
      [page.nextCursor, page.nextCursor ? 0 : 1, campaign.id, req.tenantId]);

    // Queued messages sit in the outbox until scheduled_at, so saying "sending"
    // now would have the screen claim messages are going out hours before any
    // do. sent_at is only stamped when delivery actually starts.
    const startsLater = campaign.scheduled_at && new Date(campaign.scheduled_at).getTime() > Date.now();
    await conn.query(
      `UPDATE whatsapp_campaigns
          SET status=?, recipient_count=?, skipped_count=?, sent_at=?
        WHERE id=? AND tenant_id=?`,
      [startsLater ? 'scheduled' : 'sending', queued, page.skipped,
       startsLater ? null : new Date(), campaign.id, req.tenantId]
    );
    await conn.commit();
    transactionStarted = false;
    res.json({
      ok: true, queued, total, skipped: page.skipped, estimatedMinutes,
      scheduled: Boolean(startsLater), startsAt: startsLater ? campaign.scheduled_at : null,
    });
  } catch (error) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    fail(res, error, 'campaign send failed');
  } finally { conn.release(); }
});

/** Stop a campaign mid-flight — the pacing is what makes this useful. */
router.post('/api/admin/whatsapp-campaigns/:id/cancel', requireAuth, requireAdminOrStaff, requirePermission('manage_wa_campaigns'), async (req, res) => {
  try {
    const [[campaign]] = await pool.query(
      'SELECT id, status FROM whatsapp_campaigns WHERE id=? AND tenant_id=? LIMIT 1',
      [req.params.id, req.tenantId]
    );
    if (!campaign) return res.status(404).json({ error: 'الحملة غير موجودة' });
    if (campaign.status !== 'sending' && campaign.status !== 'scheduled') {
      return res.status(409).json({ error: 'لا يوجد إرسال جارٍ لإيقافه' });
    }
    // Only messages that have not gone out yet. Anything already delivered
    // cannot be recalled, and pretending otherwise would misreport the result.
    const [stopped] = await pool.query(
      `UPDATE message_outbox SET status='dead', last_error='أُلغيت الحملة'
        WHERE tenant_id=? AND ref_type='whatsapp_campaign' AND ref_id=? AND status='pending'`,
      [req.tenantId, campaign.id]
    );
    // Cancelling writes to the outbox directly, so it never passes through the
    // drain's finalizeCampaign. Without this the recipient rows would sit at
    // 'queued' forever and the campaign report would claim messages are still
    // on their way.
    await pool.query(
      `UPDATE whatsapp_campaign_recipients r
         JOIN message_outbox o ON o.id = r.outbox_id
          SET r.status='skipped', r.skip_reason='أُلغيت الحملة'
        WHERE r.tenant_id=? AND r.campaign_id=? AND r.status='queued' AND o.status='dead'`,
      [req.tenantId, campaign.id]
    ).catch(() => {});
    await pool.query(
      "UPDATE whatsapp_campaigns SET status='cancelled', audience_done=1 WHERE id=? AND tenant_id=?",
      [campaign.id, req.tenantId]
    );
    res.json({ ok: true, stopped: stopped.affectedRows });
  } catch (error) { fail(res, error, 'campaign cancel failed'); }
});

/** Per-recipient outcome — answers "why didn't Ahmed get it?". */
router.get('/api/admin/whatsapp-campaigns/:id/recipients', ...view, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT r.id, r.subject_type, r.subject_id, r.phone, r.name, r.status, r.skip_reason,
              o.status AS delivery_status, o.delivery_status AS provider_status, o.last_error,
              ${DELIVERED} AS delivered, ${READ} AS was_read,
              (o.sent_at IS NOT NULL AND ${REPLIED}) AS replied
         FROM whatsapp_campaign_recipients r
         LEFT JOIN message_outbox o ON o.id = r.outbox_id
        WHERE r.tenant_id=? AND r.campaign_id=?
        ORDER BY r.status, r.created_at LIMIT 2000`,
      [req.tenantId, req.params.id]
    );
    res.json(rows);
  } catch (error) { fail(res, error, 'campaign recipients failed'); }
});

module.exports = router;
