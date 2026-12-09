'use strict';
// The site's pictures as files — lib/mediaImages.js.

const express = require('express');
const fs = require('node:fs');
const router = express.Router();

const { requireAuth, requireAdminOrStaff, requireAnyPermission } = require('../middleware/auth');
const { sendRouteError } = require('../lib/helpers');
const { imageProxyLimiter } = require('../middleware/rateLimits');
const { KIND_PX, mediaImagePath, storeMediaImage } = require('../lib/mediaImages');
const { bucketUrlFor } = require('../lib/storedFiles');
const { pool } = require('../lib/db');
const courseMedia = require('../lib/courseMediaDrive');
const { describeDriveError } = require('../lib/googleDrive');
const { sendShareCard } = require('../lib/shareCard');

// Whoever adds the pictures the site shows: events, courses and their gallery,
// instructors, the institute's gallery.
router.post('/api/admin/media/images', requireAuth, requireAdminOrStaff,
  requireAnyPermission('manage_community', 'manage_courses', 'manage_instructors', 'manage_content'), async (req, res) => {
    try {
      const kind = String(req.body?.kind || 'cover');
      if (!KIND_PX[kind]) return res.status(400).json({ error: 'نوع الصورة غير معروف' });
      res.json(await storeMediaImage({ tenantId: req.tenantId, dataUrl: req.body?.dataUrl, kind }));
    } catch (error) { sendRouteError(res, error); }
  });

// A course's picture (its cover, its gallery) or a lecturer's photo (kind 'photo', 7 Dec 2026): squeezed as small as it goes and kept on Google Drive
// (lib/courseMediaDrive.js, 6 Dec 2026).
router.post('/api/admin/media/course-images', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_courses', 'manage_content', 'manage_instructors'), async (req, res) => {
  try {
    const kind = req.body?.kind === 'photo' ? 'photo' : 'cover';
    res.json(await courseMedia.storeCourseImage(pool, { tenantId: req.tenantId, dataUrl: req.body?.dataUrl, staffId: req.user?.uid || null, kind }));
  } catch (error) {
    if (error.statusCode) return sendRouteError(res, error);
    if (/^DRIVE_/.test(String(error.code || ''))) return res.status(502).json({ error: describeDriveError(error), code: error.code });
    sendRouteError(res, error);
  }
});

// Only a stored picture's own name (lib/mediaImages.js: 24 hex + .webp).
// Matching any /api/media/:x/:y also took /api/media/lectures/:lectureId —
// registered later, in routes/lms.js — and answered every paid lecture 404 for
// the eleven hours after 29 September's release: only the free first lecture,
// which plays from YouTube directly, still opened.
router.get('/api/media/:tenant/:file([a-f0-9]{24}\\.webp)', imageProxyLimiter, async (req, res) => {
  const file = mediaImagePath(req.params.tenant, req.params.file);
  if (!file) return res.status(404).end();
  try {
    await fs.promises.access(file);
  } catch {
    // Not on this disk: in the bucket (lib/objectStorage.js) — through the CDN
    // address when one is set, else a presigned URL. These pictures are public
    // on the site already; the redirect is cached for less than the URL lives.
    try {
      const remote = await bucketUrlFor(`media/${req.params.tenant}/${req.params.file}`, { expiresIn: 3600, preferPublic: true });
      if (remote) {
        res.set('Cache-Control', 'public, max-age=600');
        return res.redirect(302, remote);
      }
    } catch { /* answered below */ }
    // A course picture kept on Google Drive: only a name drive_media holds is read from there.
    try {
      const kept = await courseMedia.driveImage(pool, req.params.tenant, req.params.file);
      if (kept) {
        if (req.query.share) return await sendShareCard(res, kept.buffer);
        res.set('Cache-Control', 'public, max-age=31536000, immutable');
        res.type(kept.mime);
        return res.end(kept.buffer);
      }
    } catch { /* answered below */ }
    // Not cached: the file may yet arrive (a sweep, a restore).
    res.set('Cache-Control', 'no-store');
    return res.status(404).end();
  }
  if (req.query.share) {
    try { return await sendShareCard(res, await fs.promises.readFile(file)); } catch { /* the picture itself, below */ }
  }
  // A file's name is its content, so it never changes under its address.
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.type('image/webp');
  res.sendFile(file, error => { if (error && !res.headersSent) res.status(404).end(); });
});

module.exports = router;
