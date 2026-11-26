'use strict';

// What Meta's webhooks (WhatsApp Cloud API and Messenger/Instagram) need to reach the inbox, kept where the institute can set it
// (26 Nov 2026, «الواتساب في صندوق الرسايل مش بيستقبل اي رسايل رغم اني ربطته … وكذلك ماسنجر»). The number and the page were
// subscribed to the «Mahad System» app, but the server held neither that app's secret nor any verify token: Meta could not verify the
// callback address, and a signed post could not have been checked. Both lived only in the server's .env, which nobody at the institute
// can edit. Now:
//   - the app secret is typed once in «قنوات المراسلة» and kept sealed (lib/secretBox.js) in tenant_settings section 'meta_webhook';
//   - the verify token is made by the server, shown on that screen to copy into Meta, and kept beside it.
// The .env values, where a server has them, still count; a post is accepted when its signature matches any known secret of the app(s).

const crypto = require('node:crypto');
const { getTenantSetting, setTenantSetting } = require('./tenantSettings');
const { seal, open } = require('./secretBox');
const { resolveSecret } = require('./secretResolver');
const { getFbLeadConfig } = require('./facebookLeadAds');
const { DEFAULT_TENANT_ID, platformFallback } = require('./tenantScope');
const logger = require('./logger');

const SECTION = 'meta_webhook';
const secretOf = name => { try { return resolveSecret(name) || ''; } catch (_) { return ''; } };

async function stored(tenantId) {
  return (await getTenantSetting(SECTION, { tenantId: tenantId || DEFAULT_TENANT_ID, fallback: {} }).catch(() => ({}))) || {};
}

function openSecret(config) {
  if (!config?.appSecretSealed) return '';
  try { return String(open(config.appSecretSealed) || ''); } catch (error) {
    logger.error('[meta-webhook] the stored app secret could not be opened', { error: error.message });
    return '';
  }
}

/** The verify token Meta must send back: the server's own, made once and kept. */
async function verifyTokenFor(tenantId) {
  const config = await stored(tenantId);
  if (config.verifyToken) return config.verifyToken;
  const verifyToken = crypto.randomBytes(18).toString('base64url');
  await setTenantSetting(SECTION, { ...config, verifyToken }, { tenantId: tenantId || DEFAULT_TENANT_ID });
  return verifyToken;
}

/** Every token a subscription request may carry: the stored one, then the .env ones of the old setup. */
async function acceptedVerifyTokens(tenantId) {
  const fb = await getFbLeadConfig(tenantId || DEFAULT_TENANT_ID).catch(() => ({}));
  return [
    // a settings table that cannot be read or written leaves the .env tokens working
    await verifyTokenFor(tenantId).catch(() => ''),
    secretOf('WHATSAPP_WEBHOOK_VERIFY_TOKEN'), secretOf('MESSENGER_WEBHOOK_VERIFY_TOKEN'), fb.verifyToken,
    platformFallback(tenantId || DEFAULT_TENANT_ID, process.env.FB_VERIFY_TOKEN),
  ].filter(Boolean);
}

/** Every secret a signed post may be signed with: the one typed in the screen, then the .env ones. */
async function acceptedAppSecrets(tenantId) {
  const fb = await getFbLeadConfig(tenantId || DEFAULT_TENANT_ID).catch(() => ({}));
  return [...new Set([
    openSecret(await stored(tenantId)),
    secretOf('WHATSAPP_APP_SECRET'), secretOf('MESSENGER_APP_SECRET'), fb.appSecret,
    platformFallback(tenantId || DEFAULT_TENANT_ID, process.env.FB_APP_SECRET),
  ].filter(Boolean))];
}

const sameText = (left, right) => {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/** Meta's subscription handshake: the challenge when the token is ours, else null. */
async function answerSubscription(query, tenantId) {
  if (query['hub.mode'] !== 'subscribe') return null;
  const tokens = await acceptedVerifyTokens(tenantId);
  return tokens.some(token => sameText(query['hub.verify_token'], token)) ? String(query['hub.challenge'] || '') : null;
}

/** 'ok' when the post is signed with a known secret, 'unsigned' when it does not match, 'no-secret' when none is known. */
async function checkSignature(rawBody, header, tenantId) {
  const secrets = await acceptedAppSecrets(tenantId);
  if (!secrets.length) return 'no-secret';
  const body = rawBody || Buffer.alloc(0);
  const matches = secrets.some(secret => sameText(header, `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`));
  if (!matches) logger.warn('[meta-webhook] a post signed with no known app secret was refused', { secrets: secrets.length });
  return matches ? 'ok' : 'unsigned';
}

/** Saves the app secret typed in «قنوات المراسلة» (sealed), or removes it with ''. */
async function saveAppSecret(tenantId, appSecret) {
  const value = String(appSecret || '').trim();
  if (value && !/^[a-f0-9]{32}$/i.test(value)) {
    throw Object.assign(new Error('الـ App Secret بتاع ميتا 32 حرف ورقم (من Settings ← Basic في التطبيق)'), { statusCode: 400 });
  }
  const config = await stored(tenantId);
  const next = { ...config, appSecretSealed: value ? seal(value) : null, appSecretTail: value ? value.slice(-4) : null };
  await setTenantSetting(SECTION, next, { tenantId: tenantId || DEFAULT_TENANT_ID });
  return { saved: Boolean(value), tail: next.appSecretTail };
}

/** What the screen shows: whether a secret is known (and its last four characters), and the verify token to copy. */
async function webhookSettings(tenantId) {
  const config = await stored(tenantId);
  return {
    appSecret: Boolean(openSecret(config)) || (await acceptedAppSecrets(tenantId)).length > 0,
    appSecretTail: config.appSecretTail || null,
    appSecretInScreen: Boolean(config.appSecretSealed),
    verifyToken: await verifyTokenFor(tenantId).catch(error => { logger.warn('[meta-webhook] verify token not kept', { error: error.message }); return ''; }),
  };
}

module.exports = { answerSubscription, checkSignature, saveAppSecret, webhookSettings, acceptedAppSecrets };
