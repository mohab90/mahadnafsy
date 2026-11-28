'use strict';

// A client's pictures — personal photo and identity card — go to Google Drive; the system keeps
// their LINKS on the client (subscribers.personal_photo_url / id_photo_url). lib/clientPhotos.js
// is the one path; the client's own upload from the site is routes/me-photos.js.
//
//   GET  /api/admin/drive/status                 is Drive set up? (the payment dialog asks)
//   POST /api/admin/drive/photo                  one picture → Drive → its link (saved with the payment)
//   POST /api/admin/drive/receipt                an expense's receipt → Drive → its link (saved with the expense)
//   GET  /api/admin/subscribers/:id/photos       the links on a client's file
//   POST /api/admin/subscribers/:id/photos       one picture → Drive → saved on the client's file now
//   GET  /api/admin/drive/settings               the settings panel (admin): set up, how, which folder
//   POST /api/admin/drive/test                   «اختبار الاتصال» (admin): upload, read back, bin a 1-pixel file
//
// «لما نرفع صورة اتوماتيك تروح لجوجل درايف ويبقى على السيستم لينك الصورة فقط».

const express = require('express');
const { pool } = require('../../lib/db');
const logger = require('../../lib/logger');
const { requireAuth, requireAdmin, requireAdminOrStaff, requirePermission, requireAnyPermission } = require('../../middleware/auth');
const { isConfigured, publicStatus, testConnection, readFile, fileIdOf } = require('../../lib/googleDrive');
const { KINDS, uploadClientPhoto, storeClientPhoto, clientPhotoLinks, sendPhotoError } = require('../../lib/clientPhotos');
const { financialRecordMatches, resolveFinancialScope } = require('../../lib/financialScope');

const router = express.Router();
const GUARD = [requireAuth, requireAdminOrStaff, requirePermission('manage_payments')];
// The client's file: whoever opens «بيانات الشهادة» (routes/misc/clientCertificateData.js).
const FILE_GUARD = [requireAuth, requireAdminOrStaff, requireAnyPermission('manage_certificates', 'manage_financial', 'manage_payments')];

router.get('/api/admin/drive/status', requireAuth, requireAdminOrStaff, (req, res) => {
  res.json({ configured: isConfigured() });
});

router.post('/api/admin/drive/photo', ...GUARD, async (req, res) => {
  try {
    const url = await uploadClientPhoto({
      kind: String(req.body?.kind || ''), dataUrl: req.body?.dataUrl,
      who: req.body?.clientCode || req.body?.clientName || '',
    });
    res.json({ ok: true, url });
  } catch (error) {
    sendPhotoError(res, error, logger, '[drive-photo]');
  }
});

// An expense's receipt (the accounts' «إضافة مصروف»): the picture to Drive, its link back for the expense to keep. Whoever may record an expense may send it.
router.post('/api/admin/drive/receipt', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_financial', 'manage_payments'), async (req, res) => {
  try {
    const url = await uploadClientPhoto({ kind: 'receipt', dataUrl: req.body?.dataUrl, who: req.body?.label || '' });
    res.json({ ok: true, url });
  } catch (error) {
    sendPhotoError(res, error, logger, '[drive-receipt]');
  }
});

/** The client, if inside this member of staff's scope; else null. */
async function clientInScope(req) {
  const [[row]] = await pool.query(
    `SELECT id, branch_id, assigned_cs_id, assigned_sales_id
       FROM subscribers WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1`,
    [req.tenantId, req.params.id]);
  if (!row) return null;
  let scope = null;
  try { scope = resolveFinancialScope(req, { allowAssigned: true }); } catch { scope = null; }
  return scope && financialRecordMatches(scope, row) ? row : null;
}

router.get('/api/admin/subscribers/:id/photos', ...FILE_GUARD, async (req, res) => {
  try {
    const row = await clientInScope(req);
    if (!row) return res.json({ personal: null, id: null, qualification: null, driveOn: isConfigured() });
    res.json({ ...await clientPhotoLinks({ tenantId: req.tenantId, subscriberId: row.id }), driveOn: isConfigured() });
  } catch (error) {
    logger.error('[drive-photo/links]', error.message);
    res.status(500).json({ error: 'تعذّر قراءة صور العميل' });
  }
});

// 29 Nov 2026, «خلي السيستم يعرض الصورة»: a client's picture opened through the system — read from Drive with the system's own account and sent to the member
// of staff who may see the client (the same scope as the links above), so the Drive folder is shared with nobody and stays private. Never cached by a browser
// or a proxy: an identity card.
router.get('/api/admin/subscribers/:id/photos/:kind/view', ...FILE_GUARD, async (req, res) => {
  try {
    const kind = String(req.params.kind || '');
    if (!KINDS[kind] || !KINDS[kind].column) return res.status(400).json({ error: 'نوع الصورة غير معروف', code: 'PHOTO_KIND_INVALID' });
    const row = await clientInScope(req);
    if (!row) return res.status(403).json({ error: 'العميل ده خارج نطاق صلاحياتك', code: 'OUT_OF_SCOPE' });
    const links = await clientPhotoLinks({ tenantId: req.tenantId, subscriberId: row.id });
    const fileId = fileIdOf(links[kind]);
    if (!fileId) return res.status(404).json({ error: 'الصورة دي مش مرفوعة', code: 'PHOTO_NOT_ON_FILE' });
    const file = await readFile(fileId);
    const type = /^image\/(jpeg|png|webp|gif)$/.test(file.mimeType) ? file.mimeType : 'application/octet-stream';
    res.set({ 'Content-Type': type, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
    res.send(file.buffer);
  } catch (error) {
    logger.error('[drive-photo/view]', error.code || '', error.message);
    res.status(502).json({ error: 'معرفناش نجيب الصورة من جوجل درايف دلوقتي — جرّب تاني.', code: error.code || 'DRIVE_READ_FAILED' });
  }
});

router.post('/api/admin/subscribers/:id/photos', ...FILE_GUARD, async (req, res) => {
  try {
    const row = await clientInScope(req);
    if (!row) return res.status(403).json({ error: 'العميل ده خارج نطاق صلاحياتك', code: 'OUT_OF_SCOPE' });
    const stored = await storeClientPhoto({
      tenantId: req.tenantId, subscriberId: row.id, kind: String(req.body?.kind || ''), dataUrl: req.body?.dataUrl,
      actor: req.staffRecord?.name || req.user?.name || req.user?.email || null,
    });
    res.json({ ok: true, url: stored.url });
  } catch (error) {
    sendPhotoError(res, error, logger, '[drive-photo/client-file]');
  }
});

router.get('/api/admin/drive/settings', requireAuth, requireAdmin, (req, res) => {
  res.json(publicStatus());
});

router.post('/api/admin/drive/test', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await testConnection();
    logger.info('[drive-test]', { ok: result.ok, failed: result.steps.find(step => !step.ok)?.key || null });
    res.json(result);
  } catch (error) {
    logger.error('[drive-test]', error.message);
    res.status(500).json({ error: 'تعذّر تشغيل اختبار الاتصال — جرّب تاني.' });
  }
});

module.exports = router;
