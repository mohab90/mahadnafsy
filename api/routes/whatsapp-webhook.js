'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { resolveSecret } = require('../lib/secretResolver');
const { applyDeliveryStatus } = require('../lib/whatsappDelivery');
const {
  recordInboundMessage, extractMetaMessages, extractGreenApiMessage, extractUltraMsgMessage,
} = require('../lib/whatsappInbound');
const { channelByExternalId } = require('../lib/messagingChannels');
const { whatsappWebhookLimiter } = require('../middleware/rateLimits');
const metaWebhook = require('../lib/metaWebhook');
const logger = require('../lib/logger');

const router = express.Router();

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// The verify token and the app secret are the ones «قنوات المراسلة» shows and keeps (lib/metaWebhook.js), the .env ones still counting.
router.get('/api/webhooks/whatsapp/meta', whatsappWebhookLimiter, async (req, res) => {
  const challenge = await metaWebhook.answerSubscription(req.query, req.tenantId).catch(() => null);
  if (challenge === null) return res.sendStatus(403);
  return res.status(200).send(challenge);
});

router.post('/api/webhooks/whatsapp/meta', whatsappWebhookLimiter, async (req, res) => {
  const signature = await metaWebhook.checkSignature(req.rawBody, req.headers['x-hub-signature-256'], req.tenantId);
  if (signature === 'no-secret') return res.status(503).json({ error: 'WhatsApp webhook secret is not configured' });
  if (signature !== 'ok') return res.status(401).json({ error: 'Invalid WhatsApp webhook signature' });

  try {
    // The number a change was sent to says whose it is: one Meta app can carry
    // the numbers of more than one tenant, and the host the webhook reached
    // says nothing about that.
    const routes = new Map();
    const route = async phoneNumberId => {
      if (!routes.has(phoneNumberId)) {
        const channel = await channelByExternalId(phoneNumberId).catch(() => null);
        // A number no channel of ours holds is not the default institute's by default (C2, 25 Nov 2026): it is logged and dropped.
        if (!channel) logger.warn('[WhatsApp webhook] a number no channel holds — dropped', { phoneNumberId: phoneNumberId || null });
        routes.set(phoneNumberId, channel ? { tenantId: channel.tenant_id, channelId: channel.id } : null);
      }
      return routes.get(phoneNumberId);
    };
    const statuses = (req.body?.entry || []).flatMap(entry =>
      (entry.changes || []).flatMap(change => (change.value?.statuses || [])
        .map(status => ({ ...status, phoneNumberId: change.value?.metadata?.phone_number_id || null }))));
    const updated = [];
    for (const status of statuses) {
      const routed = await route(status.phoneNumberId);
      if (!routed) continue;
      const { tenantId } = routed;
      updated.push(await applyDeliveryStatus({
        provider: 'meta',
        tenantId,
        messageId: status.id,
        status: status.status,
        timestamp: status.timestamp,
        error: status.errors?.length ? JSON.stringify(status.errors) : null,
      }));
    }
    // Inbound replies ride in the same payload as statuses and used to be
    // dropped: the customer answered and nobody in the institute ever knew.
    const inbound = [];
    for (const { phoneNumberId, ...message } of extractMetaMessages(req.body)) {
      const routed = await route(phoneNumberId);
      if (!routed) continue;
      const { tenantId, channelId } = routed;
      inbound.push(await recordInboundMessage({ tenantId, channelId, ...message }));
    }
    return res.json({
      received: true,
      updated: updated.filter(Boolean).length,
      inbound: inbound.filter(result => result.recorded).length,
    });
  } catch (error) {
    logger.error('[WhatsApp webhook] Meta status processing failed', error.message);
    return res.status(500).json({ error: 'WhatsApp delivery status processing failed' });
  }
});

router.post('/api/webhooks/whatsapp/green-api', whatsappWebhookLimiter, async (req, res) => {
  let webhookSecret = '';
  try { webhookSecret = resolveSecret('WHATSAPP_GREEN_WEBHOOK_SECRET'); } catch (_) {}
  const supplied = req.headers['x-webhook-token'] || req.query.token;
  if (!webhookSecret) return res.status(503).json({ error: 'WhatsApp webhook secret is not configured' });
  if (!safeEqual(supplied, webhookSecret)) {
    return res.status(401).json({ error: 'Invalid WhatsApp webhook token' });
  }
  const configuredInstance = String(process.env.WA_INSTANCE_ID || '').trim();
  const receivedInstance = String(req.body?.instanceData?.idInstance || '').trim();
  if (configuredInstance && receivedInstance && configuredInstance !== receivedInstance) {
    return res.status(401).json({ error: 'WhatsApp instance mismatch' });
  }
  // An incoming reply is not a status callback, and used to fall through here
  // and be discarded — the rep never learned the customer had answered.
  if (req.body?.typeWebhook === 'incomingMessageReceived') {
    try {
      const message = extractGreenApiMessage(req.body);
      const result = message
        ? await recordInboundMessage({ tenantId: req.tenantId, ...message })
        : { recorded: false };
      return res.json({ received: true, inbound: result.recorded ? 1 : 0 });
    } catch (error) {
      logger.error('[WhatsApp webhook] Green API inbound processing failed', error.message);
      return res.status(500).json({ error: 'WhatsApp inbound processing failed' });
    }
  }
  if (req.body?.typeWebhook !== 'outgoingMessageStatus') {
    return res.json({ received: true, updated: 0 });
  }

  try {
    const updated = await applyDeliveryStatus({
      provider: 'green-api',
      messageId: req.body.idMessage,
      status: req.body.status,
      timestamp: req.body.timestamp,
      error: req.body.description || null,
    });
    return res.json({ received: true, updated: updated ? 1 : 0 });
  } catch (error) {
    logger.error('[WhatsApp webhook] Green API status processing failed', error.message);
    return res.status(500).json({ error: 'WhatsApp delivery status processing failed' });
  }
});

// UltraMsg: the provider the institute's own number is on. It does not sign its callbacks, so the address carries a secret of ours
// (`?token=` or `x-webhook-token`), set in the instance's webhook settings with «Webhook on received» on.
router.post('/api/webhooks/whatsapp/ultramsg', whatsappWebhookLimiter, async (req, res) => {
  let webhookSecret = '';
  try { webhookSecret = resolveSecret('WHATSAPP_ULTRAMSG_WEBHOOK_SECRET'); } catch (_) {}
  if (!webhookSecret) return res.status(503).json({ error: 'WhatsApp webhook secret is not configured' });
  if (!safeEqual(req.headers['x-webhook-token'] || req.query.token, webhookSecret)) {
    return res.status(401).json({ error: 'Invalid WhatsApp webhook token' });
  }
  const configuredInstance = String(process.env.ULTRAMSG_INSTANCE_ID || '').replace(/^instance/i, '').trim();
  const received = String(req.body?.instanceId || '').replace(/^instance/i, '').trim();
  if (configuredInstance && received && configuredInstance !== received) {
    return res.status(401).json({ error: 'WhatsApp instance mismatch' });
  }
  try {
    const message = extractUltraMsgMessage(req.body);
    const result = message ? await recordInboundMessage({ tenantId: req.tenantId, ...message }) : { recorded: false };
    return res.json({ received: true, inbound: result.recorded ? 1 : 0 });
  } catch (error) {
    logger.error('[WhatsApp webhook] UltraMsg inbound processing failed', error.message);
    return res.status(500).json({ error: 'WhatsApp inbound processing failed' });
  }
});

module.exports = router;
