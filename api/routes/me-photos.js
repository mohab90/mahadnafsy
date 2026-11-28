'use strict';

// The client's own pictures from «حسابي» on the site: their personal photo and their identity
// card, for the certificates. They go to Google Drive; the client's row keeps the link only
// (lib/clientPhotos.js). The record is ALWAYS the signed-in client's own: a subscriber id in the
// body that is not theirs is refused, never followed.
//
//   GET  /api/me/photos     { driveOn, personal: bool, id: bool } — whether each is on file
//   POST /api/me/photos     { kind: 'personal'|'id'|'qualification', dataUrl } — upload one

const express = require('express');
const logger = require('../lib/logger').child({ module: 'me-photos-route' });
const { requireAuth } = require('../middleware/auth');
const { resolveSubscriberRow } = require('../lib/subscriberIdentity');
const { isConfigured } = require('../lib/googleDrive');
const { storeClientPhoto, clientPhotoLinks, sendPhotoError } = require('../lib/clientPhotos');

const router = express.Router();
// A phone photo, compressed in the browser, is a few hundred KB; 5 MB is room enough.
const CLIENT_MAX_BYTES = 5 * 1024 * 1024;

router.get('/api/me/photos', requireAuth, async (req, res) => {
  try {
    const me = await resolveSubscriberRow(req, ['id']);
    if (!me) return res.json({ driveOn: isConfigured(), personal: false, id: false, qualification: false });
    const links = await clientPhotoLinks({ tenantId: req.tenantId, subscriberId: me.id });
    // The client is told it is on file, not given the link: the Drive file opens for the institute only.
    res.json({ driveOn: isConfigured(), personal: Boolean(links.personal), id: Boolean(links.id), qualification: Boolean(links.qualification) });
  } catch (error) {
    logger.error('[me/photos/get]', error.message);
    res.status(500).json({ error: 'تعذّر تحميل صورك — جرّب تاني.' });
  }
});

router.post('/api/me/photos', requireAuth, async (req, res) => {
  try {
    const me = await resolveSubscriberRow(req, ['id', 'name']);
    if (!me) return res.status(403).json({ error: 'الحساب ده مش مربوط بملف عميل — كلّم الدعم.', code: 'NO_CLIENT_RECORD' });
    const asked = req.body?.subscriberId ?? req.body?.subscriber_id;
    if (asked != null && String(asked) !== String(me.id)) {
      logger.warn('[me/photos] a client tried to upload to another record', { tenantId: req.tenantId, me: me.id });
      return res.status(403).json({ error: 'تقدر ترفع صورك على ملفك بس.', code: 'NOT_YOUR_RECORD' });
    }
    const stored = await storeClientPhoto({
      tenantId: req.tenantId, subscriberId: me.id, kind: String(req.body?.kind || ''), dataUrl: req.body?.dataUrl,
      actor: me.name || req.user?.email || 'العميل', source: 'client', maxBytes: CLIENT_MAX_BYTES,
    });
    res.json({ ok: true, onFile: Boolean(stored.url) });
  } catch (error) {
    // What Google refused is for the institute (logged, and «اختبار الاتصال» says it); the client is told plainly.
    if (error?.arabic && String(error.code).startsWith('DRIVE_')) {
      logger.error('[me/photos/post] Drive refused a client upload', { code: error.code, why: error.arabic });
      return res.status(error.status).json({
        error: error.code === 'DRIVE_NOT_CONFIGURED'
          ? 'رفع الصور مش متاح دلوقتي — ابعتها للدعم على واتساب لحد ما يتفعّل.'
          : 'معرفناش نحفظ صورتك دلوقتي — جرّب تاني بعد شوية، ولو فضلت المشكلة كلّم الدعم.',
        code: error.code,
      });
    }
    sendPhotoError(res, error, logger, '[me/photos/post]');
  }
});

module.exports = router;
