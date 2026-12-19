'use strict';
// Paymob settlements recorded by themselves (lib/paymobSettlements.js): the settings (which box receives, the schedule), «اسحب دلوقتي» from Paymob's API,
// and the upload of Paymob's settlement sheet — previewed first, recorded on confirmation. The institute's main books only, like every box change.
const { Router } = require('express');
const { pool, requireAuth, requireAdminOrStaff, requirePermission, dateOnlyInTimeZone, logger } = require('./_shared');
const { mainBooksOnly } = require('../../lib/boxLock');
const settlements = require('../../lib/paymobSettlements');

const router = Router();
const read = [requireAuth, requireAdminOrStaff, requirePermission('view_financial')];
const write = [requireAuth, requireAdminOrStaff, requirePermission('manage_financial')];
const MAIN_ONLY = { error: 'تسويات Paymob بتتسجل من الحسابات الرئيسية بس', code: 'BOXES_MAIN_BOOKS_ONLY' };

function guarded(work) {
  return async (req, res) => {
    try {
      let main = false;
      try { main = mainBooksOnly(req); } catch { main = false; }
      if (!main) return res.status(403).json(MAIN_ONLY);
      res.json(await work(req));
    } catch (error) {
      const status = error.statusCode || 500;
      if (status >= 500) logger.error('[paymob-settlements]', error.message);
      res.status(status).json({ error: status < 500 ? error.message : 'Internal server error', code: error.code });
    }
  };
}
const actorOf = req => req.staffRecord?.name || req.user?.email || 'system';

/** The table a sheet was read into, or records already parsed — what the screen sends. */
function parsedBody(body) {
  if (Array.isArray(body?.table)) {
    if (body.table.length > 5000) throw Object.assign(new Error('الملف كبير — ارفع كشف أقل من 5000 سطر'), { statusCode: 400 });
    return settlements.parseSettlementTable(body.table);
  }
  throw Object.assign(new Error('ارفع ملف التسويات الأول'), { statusCode: 400 });
}

router.get('/api/admin/finance/paymob-settlements', ...read, guarded(async req => {
  const [settings, recent] = await Promise.all([settlements.getSettings(req.tenantId), settlements.listRecorded(req.tenantId)]);
  const { getPaymentGatewaySettings } = require('../../lib/saasSettings');
  const gateway = await getPaymentGatewaySettings(req.tenantId);
  return { settings: { bank_box: settings.bank_box, auto_pull: Boolean(settings.auto_pull), last_pull_at: settings.last_pull_at, last_pull_status: settings.last_pull_status, last_pull_message: settings.last_pull_message }, apiKeySaved: Boolean(String(gateway?.paymob?.api_key || '').trim()), recent };
}));

router.post('/api/admin/finance/paymob-settlements/settings', requireAuth, requireAdminOrStaff, requirePermission('reconcile_accounts'), guarded(async req => {
  const bank = String(req.body?.bank_box ?? '').trim().slice(0, 191);
  const saved = await settlements.saveSettings(req.tenantId, { bank_box: bank, auto_pull: Boolean(req.body?.auto_pull) });
  return { ok: true, settings: { bank_box: saved.bank_box, auto_pull: saved.auto_pull } };
}));

router.post('/api/admin/finance/paymob-settlements/preview', requireAuth, requireAdminOrStaff, requirePermission('reconcile_accounts'), guarded(async req => {
  const parsed = parsedBody(req.body);
  if (parsed.error) throw Object.assign(new Error(parsed.error), { statusCode: 400 });
  return { rows: await settlements.previewSettlements(req.tenantId, parsed.settlements), skipped: parsed.skipped };
}));

router.post('/api/admin/finance/paymob-settlements/import', requireAuth, requireAdminOrStaff, requirePermission('reconcile_accounts'), guarded(async req => {
  const parsed = parsedBody(req.body);
  if (parsed.error) throw Object.assign(new Error(parsed.error), { statusCode: 400 });
  return { ok: true, skipped: parsed.skipped, ...(await settlements.recordSettlements(req.tenantId, parsed.settlements, { actor: actorOf(req), today: dateOnlyInTimeZone() })) };
}));

router.post('/api/admin/finance/paymob-settlements/pull', requireAuth, requireAdminOrStaff, requirePermission('reconcile_accounts'), guarded(async req => settlements.pullFromPaymob(req.tenantId, { actor: actorOf(req), today: dateOnlyInTimeZone() })));

module.exports = router;
