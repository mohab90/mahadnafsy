'use strict';
const logger = require('../lib/logger');
const express = require('express');
const router  = express.Router();
const { uuidv4 } = require('../lib/id');

const { pool } = require('../lib/db');
const { tryJson } = require('../lib/helpers');
const { runAutomationWorkflows, matchTrigger } = require('../lib/automationEngine');
const { applyConditions } = require('../lib/automationConditions');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');

// ── Automation Workflows ──────────────────────────────────────────────────────
router.get('/api/admin/automation-workflows', requireAuth, requireAdminOrStaff, requirePermission('manage_automation'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, name, \`trigger\`, action, enabled, conditions_json AS conditions, action_config_json AS action_config,
       last_triggered_at, trigger_count, created_at
       FROM automation_workflows WHERE tenant_id=? ORDER BY created_at DESC LIMIT 500`, [req.tenantId]);
    res.json(rows.map(r => ({
      ...r, enabled: !!r.enabled,
      conditions: tryJson(r.conditions, []),
      action_config: tryJson(r.action_config, {}),
    })));
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
// The screen sends its dates as ISO text («…Z»), which a strict database refuses for a DATETIME: they go as dates.
const asDate = value => { const date = value ? new Date(value) : null; return date && Number.isFinite(date.getTime()) ? date : null; };
router.post('/api/admin/automation-workflows', requireAuth, requireAdminOrStaff, requirePermission('manage_automation'), async (req, res) => {
  try {
    const w = req.body;
    const id = w.id || uuidv4();
    const [[foreign]] = await pool.query('SELECT id FROM automation_workflows WHERE id=? AND tenant_id<>? LIMIT 1', [id, req.tenantId]);
    if (foreign) return res.status(409).json({ error: 'Workflow id is unavailable' });
    const [[existing]] = await pool.query('SELECT id FROM automation_workflows WHERE id=? AND tenant_id=? LIMIT 1', [id, req.tenantId]);
    const values = [String(w.name||'').slice(0, 200), String(w.trigger||'').slice(0, 100), String(w.action||'').slice(0, 100), w.enabled?1:0,
      JSON.stringify(w.conditions||[]), JSON.stringify(w.actionConfig||w.action_config||{}), asDate(w.lastTriggeredAt), Number(w.triggerCount)||0];
    if (existing) {
      await pool.query(
        `UPDATE automation_workflows SET name=?, \`trigger\`=?, action=?, enabled=?, conditions_json=?, action_config_json=?, last_triggered_at=?, trigger_count=?
         WHERE id=? AND tenant_id=?`, [...values, id, req.tenantId]
      );
    } else {
      await pool.query(
        `INSERT INTO automation_workflows (id, tenant_id, name, \`trigger\`, action, enabled, conditions_json, action_config_json, last_triggered_at, trigger_count, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [id, req.tenantId, ...values, asDate(w.createdAt) || new Date()]
      );
    }
    res.json({ ok: true, id });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});
router.delete('/api/admin/automation-workflows/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_automation'), async (req, res) => {
  try { const [result] = await pool.query('DELETE FROM automation_workflows WHERE id = ? AND tenant_id=?', [req.params.id, req.tenantId]); if (!result.affectedRows) return res.status(404).json({ error: 'Workflow not found' }); res.json({ ok: true }); }
  catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

// ── Automation Engine: Execute enabled workflows ──────────────────────────────
// POST /api/admin/automation-workflows/run  — the manual "تشغيل الآن" button.
// Delegates to lib/automationEngine.js — the SAME code the daily cron
// (server.js) calls, scoped to just this admin's tenant (MKT-04).
router.post('/api/admin/automation-workflows/run', requireAuth, requireAdminOrStaff, requirePermission('run_automations'), async (req, res) => {
  try {
    const results = await runAutomationWorkflows({ tenantId: req.tenantId, actor: req.user?.email || 'automation' });
    res.json({ ok: true, ran: results.length, results });
  } catch (e) {
    logger.error('[automation-run]', e.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/admin/automation-workflows/run-single  — test run one workflow
router.post('/api/admin/automation-workflows/run-single/:id', requireAuth, requireAdminOrStaff, requirePermission('run_automations'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, name, \`trigger\`, action, enabled, conditions_json AS conditions, action_config_json AS action_config,
       last_triggered_at, trigger_count, created_at
       FROM automation_workflows WHERE id = ? AND tenant_id=?`, [req.params.id, req.tenantId]);
    if (!rows.length) return res.status(404).json({ error: 'workflow not found' });
    // Delegate to run logic by temporarily enabling
    const wf = rows[0];
    // Return match count only (dry run): the engine's own matching for every trigger it supports, and the workflow's conditions.
    const actionCfg = tryJson(wf.action_config, {});
    const { matchedLeads: found } = await matchTrigger({ ...wf, tenant_id: req.tenantId }, req.tenantId, actionCfg);
    const matchedLeads = applyConditions(found, wf.conditions).length;
    res.json({ ok: true, dryRun: true, workflowId: wf.id, trigger: wf.trigger, action: wf.action, matchedLeads });
  } catch (e) { logger.error('[route]', e.message); res.status(500).json({ error: 'Internal server error' }); }
});

module.exports = router;
