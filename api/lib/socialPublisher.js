'use strict';

/**
 * Posts for the Facebook page and its Instagram account (30 Nov 2026, the owner). A post waits in social_posts until its hour, is claimed by one process and sent to each of
 * its targets with the page's own token — the Messenger channel's. What Meta answers is kept per target. A request whose answer never came (a timeout) may have been
 * published: that target is UNKNOWN and nothing sends it again by itself; a refusal (FAILED) is sent again only when somebody presses «إعادة المحاولة».
 */

const { GRAPH } = require('./metaGraph');
const logger = require('./logger').child({ module: 'social-publisher' });

const TARGETS = ['facebook', 'instagram'];
const IMAGE = /^\/api\/media\/([A-Za-z0-9_-]+)\/([a-f0-9]{24})\.webp$/;
const TIMEOUT_MS = 30_000;

class Refused extends Error {}

/** One call to Meta. A refusal is thrown as Refused (nothing was made); a lost answer as any other error. */
async function graph(path, params, { method = 'POST' } = {}) {
  const body = new URLSearchParams(params);
  const response = await fetch(method === 'GET' ? `${GRAPH}/${path}?${body}` : `${GRAPH}/${path}`, { method, ...(method === 'GET' ? {} : { body }), signal: AbortSignal.timeout(TIMEOUT_MS) });
  const data = await response.json().catch(() => null);
  if (data?.error) throw new Refused(`${data.error.error_user_msg || data.error.message}${data.error.code ? ` (كود ${data.error.code})` : ''}`);
  if (!response.ok || !data) throw new Error(`HTTP ${response.status}`);
  return data;
}

/** The picture's public address. Instagram takes JPEG only and the stored pictures are WebP (routes/social-posts.js serves the JPEG). */
function imageAddress(imageUrl) {
  const match = IMAGE.exec(String(imageUrl || ''));
  return match ? `${String(process.env.PUBLIC_SITE_URL || 'https://mahadnafsy.com').replace(/\/$/, '')}/api/social-image/${match[1]}/${match[2]}.jpg` : null;
}

async function toFacebook(post, { pageId, token }) {
  const url = imageAddress(post.image_url);
  const made = url
    ? await graph(`${pageId}/photos`, { url, caption: post.message, access_token: token })
    : await graph(`${pageId}/feed`, { message: post.message, access_token: token });
  return made.post_id || made.id;
}

async function toInstagram(post, { pageId, token }) {
  const url = imageAddress(post.image_url);
  if (!url) throw new Refused('انستجرام محتاج صورة مع المنشور');
  const page = await graph(pageId, { fields: 'instagram_business_account', access_token: token }, { method: 'GET' });
  const account = page.instagram_business_account?.id;
  if (!account) throw new Refused('حساب انستجرام مش مربوط بالصفحة — اربطه من إعدادات الصفحة على ميتا');
  // The container is prepared first and nothing is public until it is published: a failure here made nothing.
  let container;
  try {
    container = (await graph(`${account}/media`, { image_url: url, caption: post.message, access_token: token })).id;
    for (let i = 0; i < 10; i += 1) {
      const { status_code: status, status: detail } = await graph(container, { fields: 'status_code,status', access_token: token }, { method: 'GET' });
      if (status === 'FINISHED') break;
      if (status === 'ERROR' || status === 'EXPIRED') throw new Refused(`انستجرام رفض الصورة: ${detail || status}`);
      if (i === 9) throw new Refused('انستجرام لسه بيجهّز الصورة — جرّب بعد شوية');
      await new Promise(resolve => setTimeout(resolve, Number(process.env.SOCIAL_POLL_MS || 3000)));
    }
  } catch (error) {
    throw error instanceof Refused ? error : new Refused(`تعذر تجهيز الصورة على انستجرام: ${error.message}`);
  }
  return (await graph(`${account}/media_publish`, { creation_id: container, access_token: token })).id;
}

const SEND = { facebook: toFacebook, instagram: toInstagram };

async function pageOf(db, tenantId) {
  const { getSendableChannel } = require('./messagingChannels');
  const channel = await getSendableChannel({ tenantId, kind: 'messenger' }, db).catch(() => null);
  const token = channel?.credentials?.pageAccessToken || channel?.credentials?.accessToken;
  return token && channel.credentials.pageId ? { pageId: channel.credentials.pageId, token } : null;
}

const parse = text => { try { return JSON.parse(text || '{}') || {}; } catch { return {}; } };

/** Sends a post this process has claimed (PUBLISHING) to every target not yet sent, and says how it ended. */
async function publish(db, post) {
  const results = parse(post.results);
  const save = status => db.query('UPDATE social_posts SET results=?, status=COALESCE(?, status), published_at=IF(? IN (\'PUBLISHED\',\'PARTIAL\'), NOW(), published_at) WHERE id=?',
    [JSON.stringify(results), status, status, post.id]);
  const page = await pageOf(db, post.tenant_id);
  for (const target of String(post.targets).split(',').filter(key => TARGETS.includes(key))) {
    // Published already, or perhaps published: not twice.
    if (['PUBLISHED', 'UNKNOWN'].includes(results[target]?.state)) continue;
    // Written before the call: a process that dies in the middle leaves «unknown», not something to send again.
    results[target] = { state: 'UNKNOWN', error: 'النشر بدأ وماوصلش رد — راجع الصفحة قبل ما تعيد' };
    if (!page) results[target] = { state: 'FAILED', error: 'مفيش صفحة فيسبوك متصلة في «قنوات المراسلة»' };
    else {
      await save(null);
      try { results[target] = { state: 'PUBLISHED', id: String(await SEND[target](post, page)) }; } catch (error) {
        if (error instanceof Refused) results[target] = { state: 'FAILED', error: error.message.slice(0, 400) };
        logger.warn('[social] not published', { target, post: post.id, error: error.message });
      }
    }
    await save(null);
  }
  const states = Object.values(results).map(result => result.state);
  const status = states.every(state => state === 'PUBLISHED') ? 'PUBLISHED' : states.some(state => state === 'PUBLISHED' || state === 'UNKNOWN') ? 'PARTIAL' : 'FAILED';
  await save(status);
  return { status, results };
}

/** Claims and publishes whatever is due. Two processes cannot take the same post: the claim is one conditional UPDATE. */
async function publishDue(db = require('./db').pool) {
  const [due] = await db.query("SELECT id FROM social_posts WHERE status='SCHEDULED' AND scheduled_at <= ? ORDER BY scheduled_at LIMIT 10", [new Date()]);
  let sent = 0;
  for (const { id } of due) {
    const [claim] = await db.query("UPDATE social_posts SET status='PUBLISHING' WHERE id=? AND status='SCHEDULED'", [id]);
    if (!claim.affectedRows) continue;
    const [[post]] = await db.query('SELECT * FROM social_posts WHERE id=?', [id]);
    await publish(db, post).catch(error => logger.error('[social] publish', { id, error: error.message }));
    sent += 1;
  }
  return sent;
}

function scheduleSocialPosts() {
  const { withJobLock } = require('./jobLock');
  setInterval(() => { withJobLock('social_posts', () => publishDue()).catch(error => logger.error('[social] run', error.message)); }, 60_000).unref?.();
}

module.exports = { IMAGE, TARGETS, imageAddress, parse, publish, publishDue, scheduleSocialPosts };
