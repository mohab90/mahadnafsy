'use strict';
// «اسأل AI» — the admin assistant that reads the system through functions (lib/adminAiTools.js), for an account with ask_ai: «رودينا عملت ايه»، عميل بالاسم أو التليفون أو الكود.

const express = require('express');
const router = express.Router();

const logger = require('../lib/logger');
const { requireAuth, requireAdminOrStaff } = require('../middleware/auth');
const { aiLimiter } = require('../middleware/rateLimits');
const { requireAdministration } = require('../lib/administration');
const { getTenantSetting } = require('../lib/tenantSettings');
const { resolveAiConfig } = require('../lib/adminAi');
const { runToolLoop } = require('../lib/aiToolLoop');
const { buildAdminTools, ADMIN_SYSTEM_PROMPT } = require('../lib/adminAiTools');
const { writeAuditEvent } = require('../lib/auditTrail');
const { cairoToday } = require('../lib/dates');

// The assistant is the administration's only (the owner, 3 Dec 2026: Hazem and the administration) — api/lib/administration.js.
router.post('/api/admin/ai/ask', requireAuth, requireAdminOrStaff, requireAdministration, aiLimiter, async (req, res) => {
  try {
    const settings = await getTenantSetting('settings', { tenantId: req.tenantId, fallback: {} });
    const config = resolveAiConfig(settings, 'admin');
    if (!config) return res.status(409).json({ error: 'مزوّد الذكاء الاصطناعي مش متضبط — الإعدادات ← الذكاء الاصطناعي' });
    const today = cairoToday();
    const { tools, runTool } = buildAdminTools(req, { today });
    // The institute's own instructions come after the rules, never in place of them.
    const custom = String(config.systemPrompt || '').trim().slice(0, 4_000);
    const system = `${ADMIN_SYSTEM_PROMPT(today)}${custom ? `\n\nتعليمات إضافية من الإدارة:\n${custom}` : ''}`;
    const { text, calls } = await runToolLoop(config, { system, messages: Array.isArray(req.body?.messages) ? req.body.messages : [], tools, runTool });
    await writeAuditEvent({
      action: 'admin_ai.ask', entityType: 'ai_assistant',
      metadata: { provider: config.provider, model: config.model, tools: calls.map(call => ({ name: call.name, ok: call.ok, args: call.args })) },
      req,
    }).catch(error => logger.warn('[admin-ai/ask] audit failed', error.message));
    if (!text) return res.status(502).json({ error: 'مزوّد الذكاء الاصطناعي رجّع رد فاضي' });
    res.json({ text, toolsUsed: calls.map(call => call.name) });
  } catch (error) {
    const status = Number(error.status);
    if (status >= 400 && status < 500) return res.status(status).json({ error: error.message });
    logger.error('[admin-ai/ask]', { tenantId: req.tenantId, message: error.message });
    res.status(502).json({ error: error.providerMessage ? `مزود الذكاء الاصطناعي رفض الطلب (${error.providerStatus}): ${error.providerMessage}` : 'تعذر الوصول لمزود الذكاء الاصطناعي' });
  }
});

module.exports = router;
