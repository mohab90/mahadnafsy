'use strict';
/**
 * Who is writing on Messenger or Instagram.
 *
 * The webhook of a Page names the sender only by an id (the PSID, or the Instagram-scoped id). The person's name is a second call to the
 * Graph API with the page's token: GET /{psid}?fields=first_name,last_name,name (Messenger) and GET /{igsid}?fields=name,username
 * (Instagram). Until it was made, every Messenger lead was «زائر ماسنجر» and every conversation in the inbox looked the same.
 * WhatsApp needs no call: the webhook carries the profile name beside the number (lib/whatsappInbound.js extractMetaMessages).
 */
const { GRAPH } = require('./metaGraph');
const logger = require('./logger');

const PLACEHOLDER = /^(زائر (ماسنجر|انستجرام)|واتساب \+?\d+)$/;

/** A name the system made up because it did not know the person's: «زائر ماسنجر», «واتساب 0100…». */
const isPlaceholderName = name => !String(name || '').trim() || PLACEHOLDER.test(String(name).trim());

/** What the inbox shows for a conversation: the real name, else the number, else the channel and the end of the id — never blank. */
function displayName({ name, platform, contactKey, phone }) {
  if (!isPlaceholderName(name)) return String(name).trim();
  if (phone) return String(phone);
  if (platform === 'whatsapp') return `+${contactKey}`;
  return `${platform === 'instagram' ? 'انستجرام' : 'ماسنجر'} …${String(contactKey || '').slice(-4)}`;
}

/** The person behind a page-scoped id, or null when Meta will not say (no permission, a person who blocked the page, a timeout). */
async function fetchSocialProfile(platform, id, token, onRefused = null) {
  if (!id || !token) return null;
  const fields = platform === 'instagram' ? 'name,username' : 'first_name,last_name,name';
  try {
    const response = await fetch(`${GRAPH}/${encodeURIComponent(id)}?fields=${fields}&access_token=${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(Number(process.env.MESSENGER_TIMEOUT_MS || 4000)) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      logger.warn('[social-profile] lookup refused', { platform, code: data?.error?.code, message: String(data?.error?.message || '').slice(0, 120) });
      onRefused?.();
      return null;
    }
    const full = data.name || [data.first_name, data.last_name].filter(Boolean).join(' ');
    const name = String(full || (data.username ? `@${data.username}` : '')).trim().slice(0, 120);
    return name ? { name } : null;
  } catch (error) {
    logger.warn('[social-profile] lookup failed', error.message);
    return null;
  }
}

/**
 * The same person, read from the page's own conversation list: who takes part in the conversation with this id. Meta answers it to the page's token without the
 * separate profile permission the lookup above needs, so a page whose app is not yet reviewed for it still sees the names (29 Nov 2026).
 */
async function fetchConversationName(platform, id, pageId, token) {
  if (!id || !pageId || !token) return null;
  try {
    const response = await fetch(`${GRAPH}/${encodeURIComponent(pageId)}/conversations?platform=${platform}&user_id=${encodeURIComponent(id)}&fields=participants&access_token=${encodeURIComponent(token)}`,
      { signal: AbortSignal.timeout(Number(process.env.MESSENGER_TIMEOUT_MS || 4000)) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      logger.warn('[social-profile] conversation lookup refused', { platform, code: data?.error?.code, message: String(data?.error?.message || '').slice(0, 120) });
      return null;
    }
    const person = (data.data || []).flatMap(item => item.participants?.data || []).find(one => String(one.id) === String(id));
    const name = String(person?.name || (person?.username ? `@${person.username}` : '')).trim().slice(0, 120);
    return name ? { name } : null;
  } catch (error) {
    logger.warn('[social-profile] conversation lookup failed', error.message);
    return null;
  }
}

// A person Meta will not name is not asked about on every poll of the list: after ten minutes, then an hour, six hours, a day (1 Dec 2026: every ten minutes for as
// long as the inbox was open, 330 refusals since 27 Nov).
const TRIED = new Map();
const RETRY_MS = [10, 60, 6 * 60, 24 * 60].map(minutes => minutes * 60 * 1000);
// Refused to the app itself (the profile permission is not granted: Meta answers it as a code 100 for every person, seen on production), not to one person: three
// refusals in a row leave the lookup alone for six hours, and the name is read from the page's conversation, which answers without that permission.
const REFUSALS = new Map();
const REFUSALS_IN_A_ROW = 3;
const PROFILE_OFF_MS = 6 * 60 * 60 * 1000;

/**
 * Ask Meta for the name of a conversation that has none, and write it on the conversation and on its lead (only a lead still carrying the
 * placeholder). Never throws.
 * @returns {Promise<string|null>} the name found
 */
async function fillSocialName(db, { tenantId, platform, contactKey, channelId = null, leadId = null }) {
  if (platform === 'whatsapp') return null;
  const key = `${tenantId}|${platform}|${contactKey}`;
  const now = Date.now();
  const last = TRIED.get(key);
  if (last && now - last.at < RETRY_MS[Math.min(last.misses, RETRY_MS.length) - 1]) return null;
  if (TRIED.size > 5000) TRIED.clear();
  TRIED.set(key, { at: now, misses: (last?.misses || 0) + 1 });
  try {
    const { getSendableChannel } = require('./messagingChannels');
    const resolved = (channelId && await getSendableChannel({ tenantId, channelId, kind: 'messenger' }, db).catch(() => null))
      || await getSendableChannel({ tenantId, kind: 'messenger' }, db).catch(() => null);
    const token = resolved?.credentials?.pageAccessToken || resolved?.credentials?.accessToken;
    const channel = `${tenantId}|${platform}|${resolved?.row?.id || ''}`;
    const refused = REFUSALS.get(channel) || { row: 0, until: 0 };
    const asked = now < refused.until ? null : await fetchSocialProfile(platform, contactKey, token, () => {
      const row = refused.row + 1;
      REFUSALS.set(channel, row >= REFUSALS_IN_A_ROW ? { row: 0, until: now + PROFILE_OFF_MS } : { row, until: 0 });
    });
    if (asked) REFUSALS.delete(channel);
    const profile = asked || await fetchConversationName(platform, contactKey, resolved?.credentials?.pageId, token);
    if (!profile) return null;
    // A conversation linked to a client carries the client's name (lib/clientIdentityCopies.js).
    await db.query('UPDATE inbox_threads SET contact_name=? WHERE tenant_id=? AND platform=? AND contact_key=? AND subscriber_id IS NULL', [profile.name, tenantId, platform, contactKey]);
    if (leadId) {
      await db.query(
        `UPDATE leads SET name=?, updated_at=updated_at WHERE tenant_id=? AND id=? AND (name IN ('زائر ماسنجر','زائر انستجرام') OR name='')`,
        [profile.name, tenantId, leadId]);
    }
    return profile.name;
  } catch (error) {
    logger.warn('[social-profile] could not fill a name', error.message);
    return null;
  }
}

module.exports = { isPlaceholderName, displayName, fetchSocialProfile, fetchConversationName, fillSocialName };
