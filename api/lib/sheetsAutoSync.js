'use strict';
// The sheets' auto-import timer (A1, 6 Dec 2026: it lived in routes/gsheets.js; lib/routeJobs.js starts it in the jobs' process).
const logger = require('./logger');
const { pool } = require('./db');
const { getTenantSetting } = require('./tenantSettings');
const { withJobLock } = require('./jobLock');
const { syncAllConfiguredSheets } = require('./sheets');

// Auto-sync cron: every 15 minutes, sync sheets the ADMIN has explicitly enabled.
// Auto-import is OPT-IN: it runs ONLY when crm_settings.sheets (saved from the admin
// CRM settings UI) contains a sheet with autoSync:true. It intentionally does NOT
// look at the hardcoded DEFAULT_GSHEETS — those are a manual-sync convenience seed,
// never an automatic importer. A fresh/empty install therefore never auto-imports
// anything until the admin deliberately configures and enables a sheet.
// (Guarded root cause of the 2026-07-10 incident where an empty test box silently
//  pulled 10k+ real customer leads from the hardcoded sheets on a timer.)
// Under the same lock as lib/backgroundScheduler.js's sheet sync: both import
// the default tenant's sheets, and two processes (a release overlapping the old
// one) each ran this one too.
let _gsheetAutoRunning = false;
function startSheetsAutoSync() { setInterval(async () => {
  if (_gsheetAutoRunning) return;
  _gsheetAutoRunning = true;
  try {
    await withJobLock('sheets_sync', async () => {
      const [tenants] = await pool.query("SELECT id FROM tenants WHERE status='active'").catch(() => [[{ id: 'tenant-default' }]]);
      for (const { id: tenantId } of tenants) {
        const settings = await getTenantSetting('crm_settings', { tenantId, fallback: {} });
        const sheets = Array.isArray(settings?.sheets) ? settings.sheets : [];
        if (sheets.some(s => s.autoSync)) {
          const r = await syncAllConfiguredSheets(tenantId, { autoOnly: true });
          if (r.imported > 0) logger.info(`[gsheet-auto] tenant=${tenantId} imported ${r.imported} leads`);
        }
      }
    });
  } catch(e) { logger.error('[gsheet-auto]', e.message); }
  finally { _gsheetAutoRunning = false; }
// unref: a timer is not a reason for the process to stay up (a test or a tool
// that loads this file would otherwise never exit).
}, 15 * 60 * 1000).unref?.(); }

module.exports = { startSheetsAutoSync };
