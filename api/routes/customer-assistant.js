'use strict';
// «مساعد خدمة العملاء» behind the site's customer-service button (15 Nov 2026, the owner): anyone may ask about the courses, their prices at the visitor's own site version, the schedule,
// how to book and pay, certificates and the policies; a signed-in client also gets their own bookings, payments, certificates and access — never another client's, never staff data.
// The model calls functions (lib/customerAiTools.js); when it cannot answer it hands the conversation to people (a lead for sales, a ticket for customer service, the WhatsApp number).
// Bounded per address (middleware/rateLimits.js customerAiLimiters) and every exchange is logged (activity_logs, action customer_ai_chat) without the conversation's personal details.

const crypto = require('crypto');
const express = require('express');
const router = express.Router();

const { pool } = require('../lib/db');
const logger = require('../lib/logger').child({ module: 'customer-assistant' });
const { optionalAuth } = require('../middleware/auth');
const { customerAiLimiters } = require('../middleware/rateLimits');
const { getTenantSetting } = require('../lib/tenantSettings');
const { resolveAiConfig } = require('../lib/adminAi');
const { runToolLoop } = require('../lib/aiToolLoop');
const { buildCustomerTools, CUSTOMER_SYSTEM_PROMPT } = require('../lib/customerAiTools');
const { resolveSubscriberRow } = require('../lib/subscriberIdentity');
const { resolveClientContext, getClientIp } = require('../lib/clientContext');
const { cairoToday } = require('../lib/dates');
const { uuidv4 } = require('../lib/id');
const { loadEnquiry } = require('../lib/enquiryToken');

const clip = (value, max) => String(value || '').trim().slice(0, max);

const FALLBACK = 'مقدرتش أجاوب دلوقتي. تقدر تكلّم فريق خدمة العملاء على الواتساب وهيردّوا عليك في أقرب وقت.';

async function logExchange({ tenantId, req, subscriber, question, calls, source, handoffs, enquiry }) {
  const ip = getClientIp(req);
  const who = subscriber?.email || (ip ? `visitor:${crypto.createHash('sha256').update(ip).digest('hex').slice(0, 10)}` : 'visitor');
  await pool.query(
    'INSERT INTO activity_logs (id, tenant_id, action, entity, entity_id, label, actor, details) VALUES (?,?,?,?,?,?,?,?)',
    [uuidv4(), tenantId, 'customer_ai_chat', 'customer_assistant', subscriber?.id || null, clip(question, 180), who,
      JSON.stringify({ source, tools: calls.map(call => call.name), handoffs, ...(enquiry ? { enquiryTicket: enquiry.ticketId } : {}) })]);
}

router.post('/chat', optionalAuth, ...customerAiLimiters, async (req, res) => {
  try {
    const messages = (Array.isArray(req.body?.messages) ? req.body.messages : [])
      .filter(item => item && (item.role === 'user' || item.role === 'assistant') && item.content)
      .slice(-10).map(item => ({ role: item.role, content: clip(item.content, 1200) }));
    if (!messages.length || messages.at(-1).role !== 'user') return res.status(400).json({ error: 'اكتب سؤالك.' });

    const tenantId = req.tenantId;
    const subscriber = req.user?.uid ? await resolveSubscriberRow(req, ['id', 'name', 'email', 'phone']).catch(() => null) : null;
    // A visitor who has just sent the «استفسر الآن» form comes with the token of his enquiry: from it the assistant knows his name, his question and his number.
    const enquiry = req.body?.enquiryToken ? await loadEnquiry(pool, tenantId, String(req.body.enquiryToken)).catch(() => null) : null;
    const client = await resolveClientContext(req).catch(() => ({ currency: 'EGP', branch: 'ONLINE_EGYPT' }));
    const settings = await getTenantSetting('settings', { tenantId, fallback: {} }).catch(() => ({}));
    const config = resolveAiConfig(settings, 'agent');
    const built = buildCustomerTools({ tenantId, currency: client.currency, branch: client.branch, subscriber, email: req.user?.email || null, visitor: enquiry });
    const today = cairoToday();
    const question = messages.at(-1).content;

    let reply = '';
    let calls = [];
    let source = 'ai';
    if (config) {
      try {
        const custom = clip(config.systemPrompt, 3000);
        const system = `${CUSTOMER_SYSTEM_PROMPT({ today, currency: client.currency || 'EGP', signedIn: Boolean(subscriber?.id), name: subscriber?.name, enquiry })}${custom ? `\n\nتعليمات إضافية من الإدارة:\n${custom}` : ''}`;
        ({ text: reply, calls } = await runToolLoop({ ...config, maxTokens: 700, temperature: 0.3 }, { system, messages, tools: built.tools, runTool: built.runTool, maxSteps: 5 }));
      } catch (error) {
        logger.warn('[customer-assistant] the model did not answer', { error: error.message });
      }
    }
    if (!reply) {
      source = 'fallback';
      const content = await getTenantSetting('content', { tenantId, fallback: {} }).catch(() => ({}));
      // The institute's own number, stored with its country code (content «footer.whatsapp»).
      const digits = clip(content['footer.whatsapp'], 20).split('').filter(char => char >= '0' && char <= '9').join('');
      reply = digits ? `${FALLBACK}\nواتساب: https://wa.me/${digits}` : FALLBACK;
    }
    res.json({ ok: true, reply, source, handoff: built.handoffs[0] || null });
    void logExchange({ tenantId, req, subscriber, question, calls, source, handoffs: built.handoffs, enquiry })
      .catch(error => logger.warn('[customer-assistant] could not log', { error: error.message }));
  } catch (error) {
    logger.error('[customer-assistant] failed', { message: error.message });
    res.status(500).json({ error: 'حصل خطأ أثناء تجهيز الرد. جرّب تاني.' });
  }
});

module.exports = router;
