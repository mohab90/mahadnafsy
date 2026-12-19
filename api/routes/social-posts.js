'use strict';
// «النشر والجدولة» (30 Nov 2026): the posts of the Facebook page and Instagram — lib/socialPublisher.js sends them.

const fs = require('node:fs');
const express = require('express');
const router = express.Router();
const logger = require('../lib/logger').child({ module: 'social-posts' });
const { pool } = require('../lib/db');
const { uuidv4 } = require('../lib/id');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { imageProxyLimiter, aiLimiter } = require('../middleware/rateLimits');
const { describeAiFailure } = require('../lib/adminAi');
const { writeSocialSeries } = require('../lib/socialSeries');
const { IMAGE, TARGETS, parse } = require('../lib/socialPublisher');
const { mediaImagePath } = require('../lib/mediaImages');
const { bucketUrlFor } = require('../lib/storedFiles');
const { writeAuditEvent } = require('../lib/auditTrail');

const guard = [requireAuth, requireAdminOrStaff, requirePermission('manage_channel_settings')];
const fail = (res, error, where) => { logger.error(where, error.message); res.status(500).json({ error: 'Internal server error' }); };
const audit = (req, action, id, metadata = {}) => writeAuditEvent({ action, entityType: 'social_post', entityId: id, severity: 'info', metadata, req }).catch(error => logger.warn('[social-posts] audit', error.message));

/** A post as it was typed, checked: { value } or { error }. */
function readPost(body) {
  const message = String(body?.message || '').trim();
  const targets = TARGETS.filter(target => Array.isArray(body?.targets) && body.targets.includes(target));
  const imageUrl = body?.imageUrl ? String(body.imageUrl) : null;
  const at = body?.scheduledAt ? new Date(body.scheduledAt) : new Date();
  if (!targets.length) return { error: 'اختار فيسبوك أو انستجرام' };
  if (!message && !imageUrl) return { error: 'اكتب المنشور أو ضيف صورة' };
  if (message.length > 2200 && targets.includes('instagram')) return { error: 'انستجرام بيقبل 2200 حرف بالكتير' };
  if (message.length > 10000) return { error: 'المنشور طويل جداً' };
  if (imageUrl && !IMAGE.test(imageUrl)) return { error: 'الصورة لازم تترفع من السيستم' };
  if (targets.includes('instagram') && !imageUrl) return { error: 'انستجرام محتاج صورة مع المنشور' };
  if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() - 5 * 60_000) return { error: 'ميعاد النشر عدّى' };
  return { value: { message, imageUrl, targets: targets.join(','), at } };
}

router.get('/api/admin/social-posts', requireAuth, requireAdminOrStaff, requirePermission('publish_posts'), async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM social_posts WHERE tenant_id=? ORDER BY scheduled_at DESC LIMIT 200', [req.tenantId]);
    res.json({
      posts: rows.map(row => ({
        id: row.id, message: row.message, imageUrl: row.image_url, targets: row.targets.split(','), scheduledAt: row.scheduled_at, status: row.status,
        results: parse(row.results), by: row.created_by_name,
      })),
    });
  } catch (error) { fail(res, error, '[social-posts list]'); }
});

router.post('/api/admin/social-posts', requireAuth, requireAdminOrStaff, requirePermission('publish_posts'), async (req, res) => {
  try {
    const { value, error } = readPost(req.body);
    if (error) return res.status(400).json({ error });
    const id = uuidv4();
    await pool.query('INSERT INTO social_posts (id, tenant_id, message, image_url, targets, scheduled_at, created_by, created_by_name) VALUES (?,?,?,?,?,?,?,?)',
      [id, req.tenantId, value.message, value.imageUrl, value.targets, value.at, req.staffRecord?.id || null, req.staffRecord?.name || null]);
    await audit(req, 'social_post.scheduled', id, { targets: value.targets, at: value.at });
    res.json({ ok: true, id });
  } catch (error) { fail(res, error, '[social-posts add]'); }
});

// «مساعد النشر» (3 Dec 2026, the owner): the AI writes a series from the institute's real courses (lib/socialSeries.js). Nothing is published here: the page
// shows the drafts, and each one is scheduled through POST /api/admin/social-posts above.
router.post('/api/admin/social-posts/ai-series', requireAuth, requireAdminOrStaff, requirePermission('publish_posts'), aiLimiter, async (req, res) => {
  try {
    const courseIds = Array.isArray(req.body?.courseIds) ? req.body.courseIds.map(String).slice(0, 20) : [];
    const written = Array.isArray(req.body?.written) ? req.body.written.map(String).slice(0, 30) : [];
    const part = req.body?.part && Number(req.body.part.of) > 1 ? { index: Number(req.body.part.index) || 1, of: Number(req.body.part.of) } : null;
    const result = await writeSocialSeries(pool, { tenantId: req.tenantId, brief: req.body?.brief, count: req.body?.count, courseIds, written, part });
    await audit(req, 'social_post.ai_series', null, { count: result.posts.length, courses: courseIds.length });
    if (!result.posts.length) {
      const reason = result.emptyReason === 'UNREADABLE' ? null : describeAiFailure(null, result.emptyReason).message;
      return res.status(502).json({ error: reason || 'الذكاء الاصطناعي رجّع رد مش مفهوم — جرّب تاني أو قلّل عدد المنشورات' });
    }
    res.json(result);
  } catch (error) {
    // A refusal of the AI provider is said as it is (no key, quota, timeout); anything else is ours.
    if (!(error.providerStatus || error.timedOut || error.status)) return fail(res, error, '[social-posts ai-series]');
    const failure = describeAiFailure(error);
    res.status(failure.status).json({ error: failure.message || `مزود الذكاء الاصطناعي رفض الطلب (${error.providerStatus}): ${error.providerMessage || ''}`, code: failure.cause });
  }
});

// Only a post that has not started to go out is changed or cancelled.
router.put('/api/admin/social-posts/:id', requireAuth, requireAdminOrStaff, requirePermission('publish_posts'), async (req, res) => {
  try {
    const { value, error } = readPost(req.body);
    if (error) return res.status(400).json({ error });
    const [done] = await pool.query("UPDATE social_posts SET message=?, image_url=?, targets=?, scheduled_at=? WHERE id=? AND tenant_id=? AND status='SCHEDULED'",
      [value.message, value.imageUrl, value.targets, value.at, req.params.id, req.tenantId]);
    if (!done.affectedRows) return res.status(409).json({ error: 'المنشور ده بدأ نشره أو اتلغى — مينفعش يتعدل' });
    await audit(req, 'social_post.edited', req.params.id, { targets: value.targets, at: value.at });
    res.json({ ok: true });
  } catch (error) { fail(res, error, '[social-posts edit]'); }
});

router.post('/api/admin/social-posts/:id/cancel', requireAuth, requireAdminOrStaff, requirePermission('publish_posts'), async (req, res) => {
  try {
    const [done] = await pool.query("UPDATE social_posts SET status='CANCELLED' WHERE id=? AND tenant_id=? AND status='SCHEDULED'", [req.params.id, req.tenantId]);
    if (!done.affectedRows) return res.status(409).json({ error: 'المنشور ده بدأ نشره أو اتلغى قبل كده' });
    await audit(req, 'social_post.cancelled', req.params.id);
    res.json({ ok: true });
  } catch (error) { fail(res, error, '[social-posts cancel]'); }
});

// «إعادة المحاولة»: what Meta refused goes again; what was published, or may have been, does not (lib/socialPublisher.js publish).
router.post('/api/admin/social-posts/:id/retry', requireAuth, requireAdminOrStaff, requirePermission('publish_posts'), async (req, res) => {
  try {
    const [[post]] = await pool.query("SELECT results FROM social_posts WHERE id=? AND tenant_id=? AND status IN ('FAILED','PARTIAL')", [req.params.id, req.tenantId]);
    if (!post || !Object.values(parse(post.results)).some(result => result.state === 'FAILED')) return res.status(409).json({ error: 'مفيش حاجة اترفضت عشان تتعاد' });
    await pool.query("UPDATE social_posts SET status='SCHEDULED', scheduled_at=? WHERE id=? AND tenant_id=? AND status IN ('FAILED','PARTIAL')", [new Date(), req.params.id, req.tenantId]);
    await audit(req, 'social_post.retried', req.params.id);
    res.json({ ok: true });
  } catch (error) { fail(res, error, '[social-posts retry]'); }
});

// The picture as JPEG, for Meta to fetch: only one a post holds, so this is not a converter for the world.
router.get('/api/social-image/:tenant/:file([a-f0-9]{24}).jpg', imageProxyLimiter, async (req, res) => {
  try {
    const [[used]] = await pool.query('SELECT 1 AS yes FROM social_posts WHERE tenant_id=? AND image_url=? LIMIT 1', [req.params.tenant, `/api/media/${req.params.tenant}/${req.params.file}.webp`]);
    const file = used && mediaImagePath(req.params.tenant, `${req.params.file}.webp`);
    if (!file) return res.status(404).end();
    // On this disk, else in the bucket (routes/media.js reads it the same way).
    const key = `media/${req.params.tenant}/${req.params.file}.webp`;
    const remote = fs.existsSync(file) ? null : await bucketUrlFor(key, { expiresIn: 300 });
    const source = remote ? Buffer.from(await (await fetch(remote, { signal: AbortSignal.timeout(10_000) })).arrayBuffer()) : file;
    const jpeg = await require('sharp')(source).flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer();
    res.set('Cache-Control', 'public, max-age=86400');
    res.type('image/jpeg').send(jpeg);
  } catch (error) { logger.warn('[social-image]', error.message); res.status(404).end(); }
});

module.exports = router;
