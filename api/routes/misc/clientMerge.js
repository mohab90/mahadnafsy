'use strict';

// «دمج» in «قاعدة العملاء» (10 Dec 2026, the owner: «محتاج يبقي زر اسمه دمج انا اعرف ادمج حساب علي حساب تاني في قاعده العملاء»). The merge is lib/clientMerge.js,
// the one the duplicate tools use. The administration's, like the leads' merge (routes/admin/leads/dedup.js): it closes a file.
//
//   GET  /api/admin/clients/merge/preview?keepId=&mergeId=  — the two files side by side, what the kept one becomes, what refuses the merge. Writes nothing.
//   POST /api/admin/clients/merge  { keepId, mergeId, reason?, confirmBranches?, keepLogin? }  — merges in one transaction; answers the undo record's id.
//        keepLogin: when both files have a site login, the one that stays (users.id, one of the preview's logins.options); the other is closed.
//   POST /api/admin/clients/merge/:id/undo  — «تراجع».

const express = require('express');
const { pool } = require('../../lib/db');
const logger = require('../../lib/logger');
const { requireAuth, requireAdmin, requirePermission } = require('../../middleware/auth');
const { actorName } = require('../../lib/clientHistory');
const { staffNames } = require('../../lib/staffNames');
const { previewMerge, mergeClientFiles, undoClientMerge } = require('../../lib/clientMerge');

const router = express.Router();
const gate = [requireAuth, requireAdmin, requirePermission('manage_subscribers')];

// Who merged, by name: an administrator's sign-in carries no name (signerName writes «الإدارة»), so the employee is looked up — the owner asked who did it.
const whoIs = async req => {
  const id = req.staffRecord?.id;
  const name = id ? (await staffNames(req.tenantId, [id])).get(String(id)) : null;
  return name && name !== String(id) ? name : actorName(req);
};

const answer = (res, error, tag, fallback) => {
  if (error.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code });
  logger.error(tag, error.message);
  return res.status(500).json({ error: fallback });
};

router.get('/api/admin/clients/merge/preview', ...gate, async (req, res) => {
  try {
    res.json(await previewMerge(pool, { tenantId: req.tenantId, keepId: String(req.query.keepId || ''), mergeId: String(req.query.mergeId || '') }));
  } catch (error) { answer(res, error, '[client-merge-preview]', 'تعذّر عرض الملفين'); }
});

router.post('/api/admin/clients/merge', ...gate, async (req, res) => {
  try {
    const body = req.body || {};
    const result = await mergeClientFiles(pool, {
      tenantId: req.tenantId, keepId: String(body.keepId || ''), mergeId: String(body.mergeId || ''),
      actor: await whoIs(req), reason: body.reason, confirmBranches: body.confirmBranches === true,
      keepLogin: body.keepLogin ? String(body.keepLogin) : '',
    });
    logger.info(`[client-merge] ${body.mergeId} → ${body.keepId} undo=${result.id} tenant=${req.tenantId}`);
    res.json({ ok: true, ...result });
  } catch (error) { answer(res, error, '[client-merge]', 'تعذّر الدمج — ولا حاجة اتغيرت'); }
});

router.post('/api/admin/clients/merge/:id/undo', ...gate, async (req, res) => {
  try {
    const result = await undoClientMerge(pool, { tenantId: req.tenantId, id: String(req.params.id), actor: await whoIs(req) });
    logger.info(`[client-unmerge] ${result.mergedId} ← ${result.keepId} tenant=${req.tenantId}`);
    res.json({ ok: true, ...result });
  } catch (error) { answer(res, error, '[client-unmerge]', 'تعذّر التراجع — ولا حاجة اتغيرت'); }
});

module.exports = router;
