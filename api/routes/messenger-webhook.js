'use strict';
/**
 * Facebook Messenger webhook.
 *
 * Same signature scheme as the WhatsApp/Meta webhook — the payload is signed
 * with the app secret and verified before anything is read from it, because an
 * unsigned webhook is an open endpoint for writing into the CRM.
 */
const express = require('express');
const { describeMessengerPayload, extractMessengerMessages, extractMessengerEchoes, recordInboundMessenger, recordMessengerEcho } = require('../lib/messenger');
const { getSendableChannel, channelByExternalId } = require('../lib/messagingChannels');
const { whatsappWebhookLimiter } = require('../middleware/rateLimits');
const logger = require('../lib/logger');
const { DEFAULT_TENANT_ID } = require('../lib/tenantScope');
const metaWebhook = require('../lib/metaWebhook');

// One Meta app has one callback address for its Page events, so a page's messages and its Lead Ads arrive at whichever of the two addresses
// was set, signed with that app's secret and verified with its token — both kept by lib/metaWebhook.js.

/** The messages a verified Page event carries, recorded on their channel. */
async function recordMessengerPayload(body, tenantId) {
  const messages = extractMessengerMessages(body);
  const echoes = extractMessengerEchoes(body);
  // The team's replies typed in Meta's inbox, filed on their conversations (lib/messenger.js recordMessengerEcho).
  for (const echo of echoes) {
    const routed = await channelByExternalId(echo.pageId).catch(() => null);
    if (!routed && echo.platform !== 'instagram') continue;
    const fallback = routed ? null : await getSendableChannel({ tenantId, kind: 'messenger' }).catch(() => null);
    await recordMessengerEcho({ tenantId: routed?.tenant_id || tenantId, channelId: routed?.id || fallback?.row?.id || null, ...echo })
      .catch(error => logger.warn('[Messenger webhook] a reply from the Meta inbox was not filed', { error: error.message }));
  }
  if (!messages.length) {
    if (echoes.length) return 0;
    logger.info('[Messenger webhook] a verified post carried no message', describeMessengerPayload(body));
    return 0;
  }
  // The page a message came to says whose it is (Instagram names the account
  // instead, so it falls back to the tenant's page). The reply window is kept
  // on the lead by recordInboundMessenger.
  const fallback = await getSendableChannel({ tenantId, kind: 'messenger' }).catch(() => null);
  let recorded = 0;
  for (const message of messages) {
    const routed = await channelByExternalId(message.pageId).catch(() => null);
    // A Page no channel of ours holds is dropped and logged, not recorded under the default institute (C2, 25 Nov 2026). Instagram names its account, not the Page, so
    // it keeps the tenant's own Messenger channel as before — and with none, it is dropped too.
    if (!routed && !(message.platform === 'instagram' && fallback?.row?.id)) {
      logger.warn('[Messenger webhook] a page no channel holds — dropped', { pageId: message.pageId || null, platform: message.platform });
      continue;
    }
    const { shape, ...fields } = message;
    const result = await recordInboundMessenger({
      tenantId: routed?.tenant_id || tenantId,
      channelId: routed?.id || fallback?.row?.id || null,
      ...fields,
    });
    if (result?.recorded) recorded += 1;
    else logger.info('[Messenger webhook] a message was not recorded', { reason: result?.reason || 'unknown', platform: message.platform, ...(result?.reason === 'incomplete' ? { shape } : {}) });
  }
  return recorded;
}

const router = express.Router();

// The verify token and the app secret are the ones «قنوات المراسلة» shows and keeps (lib/metaWebhook.js), the old .env / «مصادر الليد» ones still counting.
router.get('/api/webhooks/messenger', whatsappWebhookLimiter, async (req, res) => {
  const challenge = await metaWebhook.answerSubscription(req.query, req.tenantId).catch(() => null);
  if (challenge === null) return res.sendStatus(403);
  return res.status(200).send(challenge);
});

router.post('/api/webhooks/messenger', whatsappWebhookLimiter, async (req, res) => {
  const signature = await metaWebhook.checkSignature(req.rawBody, req.headers['x-hub-signature-256'], req.tenantId);
  if (signature === 'no-secret') return res.status(503).json({ error: 'Messenger webhook secret is not configured' });
  if (signature !== 'ok') return res.status(401).json({ error: 'Invalid Messenger webhook signature' });

  try {
    // Lead Ads on the same Page event go where the Lead Ads route sends them.
    if (hasLeadgen(req.body)) await require('./facebook-leads-webhook').enqueueLeadPayload(req.body, req.rawBody, req.tenantId || DEFAULT_TENANT_ID);
    const inbound = await recordMessengerPayload(req.body, req.tenantId);
    return res.json({ received: true, inbound });
  } catch (error) {
    logger.error('[Messenger webhook] processing failed', error.message);
    return res.status(500).json({ error: 'Messenger inbound processing failed' });
  }
});

const hasLeadgen = body => (body?.entry || []).some(entry => (entry?.changes || []).some(change => change?.field === 'leadgen'));

module.exports = router;
module.exports.recordMessengerPayload = recordMessengerPayload;
