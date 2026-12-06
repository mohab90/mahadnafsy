'use strict';
const { isSalesJob, isCollectionJob } = require('../../../constants/permissions');
// Handing leads to reps and collection officers, and messaging them in bulk.
// One part of routes/admin/leads.js, which puts the parts back together in order.
const { Router } = require('express');
const {
  pool,
  LEAD_STATUSES,
  isOpenLeadStatus,
  sanitize,
  sendRouteError,
  createNotification,
  logLeadEventStrict,
  createRepRotation,
  distributionMode,
  listDistributableReps,
  excludeArchiveSourcesSql,
  uuidv4,
  queueLeadWhatsAppBatch,
  leadScope,
  requireAuth,
  requireAdminOrStaff,
  requirePermission,
  bulkOperationLimiter,
  logger,
} = require('./_shared');

const { isArchiveSource } = require('../../../lib/leadArchive');
const { handOutInChunks, notifyReps } = require('../../../lib/leadHandout');
const { CONVERTED_LEAD_STATUSES } = require('../../../lib/leadStatuses');

const router = Router();

// lead-status-subset: what a lead handed out of «محلي جديد» comes back from — archived by the cold-lead job, or hidden as not interested — as new
const BACK_IN_PLAY = ['archived', 'not_interested_hidden'];

// POST /api/admin/leads/bulk-assign — assign the unassigned open leads to sales round-robin.
// Works through at most HANDOUT_CAP leads per request, in short transactions (lib/leadHandout.js); the answer says how many are still
// waiting (`remaining`) and `skip`, which the next request sends back to carry on past the leads no rep takes.
// statusFilter, when given, must be an OPEN status: it used to be taken as typed, so «converted» handed customers' leads to reps.
router.post('/api/admin/leads/bulk-assign', requireAuth, requireAdminOrStaff, requirePermission('manage_leads'), bulkOperationLimiter, async (req, res) => {
  let conn = null;
  let lockName = null;
  try {
    // Desk work: a rep or a collection officer edits their own leads, not the pool.
    if ((isSalesJob(req.staffRecord?.role) || isCollectionJob(req.staffRecord?.role))) return res.status(403).json({ error: 'غير مصرح' });
    const { statusFilter, skip } = req.body || {};
    // Get unassigned leads (excluding converted/lost/hidden)
    //
    // That is what this always meant, and it now says so. The list used to be
    // ['new','interested'] and their upper-case twins, so a lead the desk had
    // marked interested_booking, interested_followup, contacted or no_answer_wa
    // was silently left out of every distribution — the interested_booking ones
    // being the closest to buying of anything in the table.
    let statusIn = [...LEAD_STATUSES].filter(isOpenLeadStatus);
    if (statusFilter) {
      const wanted = String(statusFilter).trim().toLowerCase();
      if (!statusIn.includes(wanted)) return res.status(400).json({ error: 'حالة غير صالحة للتوزيع' });
      statusIn = [wanted];
    }
    const accessScope = leadScope(req, 'l');
    if (accessScope.none) return res.status(403).json({ error: 'Lead assignment is outside your data scope' });
    conn = await pool.getConnection();
    lockName = `crm-distribute:${req.tenantId}`;
    const [[lock]] = await conn.query('SELECT GET_LOCK(?,5) AS acquired', [lockName]);
    if (Number(lock?.acquired) !== 1) { lockName = null; return res.status(409).json({ error: 'Lead distribution is already running' }); }
    // Only the reps switched on in the CRM "التوزيع" screen.
    const reps = await listDistributableReps(req.tenantId, conn);
    if (!reps.length) return res.status(400).json({ error: 'لا يوجد مندوب مبيعات مفعّل للتوزيع' });

    const archive = excludeArchiveSourcesSql('l.source');
    const poolWhere = `l.tenant_id=? AND (l.assigned_sales_id IS NULL OR l.assigned_sales_id = '')
          AND (l.assigned_cs_id IS NULL OR l.assigned_cs_id = '')
          AND l.status IN (${statusIn.map(() => '?').join(',')}) AND l.hidden=0 AND l.followup_pool_at IS NULL${accessScope.sql}${archive.sql}`;
    const poolParams = [req.tenantId, ...statusIn, ...accessScope.params, ...archive.params];

    // In the order the «التوزيع» screen names; pressing the button is itself
    // the decision to distribute, so «بدون توزيع تلقائي» reads as in turn here.
    const mode = await distributionMode(req.tenantId, conn);
    const rotation = createRepRotation(reps, { mode: mode === 'least' ? 'least' : 'rr' });
    const done = await handOutInChunks({
      conn, tenantId: req.tenantId, label: 'تعيين جماعي لـ', actor: req.user?.email || 'admin', skip,
      readChunk: async (db, offset, limit) => (await db.query(
        `SELECT l.id,l.source,l.interested_course_ids_json,l.crm_json FROM leads l WHERE ${poolWhere}
          ORDER BY l.created_at ASC, l.id ASC LIMIT ? OFFSET ? FOR UPDATE`, [...poolParams, limit, offset]))[0],
      place: async rows => ({
        // null: nobody's course and source rules take this one — it stays in the pool.
        placements: rows.map(lead => ({ lead, rep: rotation.next(lead) })).filter(item => item.rep)
          .map(({ lead, rep }) => ({ id: lead.id, salesId: rep.id, salesName: rep.name })),
      }),
      afterChunk: db => rotation.flush(db, req.tenantId),
    });
    await notifyReps(req.tenantId, done.perRep);
    const [[left]] = await conn.query(`SELECT COUNT(*) AS n FROM leads l WHERE l.tenant_id=? AND ${poolWhere}`, [req.tenantId, ...poolParams]);
    // The leads at the front that no rep takes are not work for the next request.
    const remaining = done.exhausted ? 0 : Math.max(0, Number(left.n) - done.skip);
    const message = done.assigned
      ? `تم توزيع ${done.assigned} ليد على ${done.perRep.size} مندوب${remaining ? ` — فاضل ${remaining} كمان` : ''}`
      : 'لا يوجد ليدز غير معيّنة';
    res.json({ assigned: done.assigned, unassigned: done.scanned - done.assigned, remaining, skip: done.skip, reps: reps.length, message });
  } catch (e) {
    logger.error('[bulk-assign]', e.message); sendRouteError(res, e);
  } finally {
    if (lockName) await conn.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
    conn?.release();
  }
});

// POST /api/admin/leads/assign-collection — hand chosen leads to one
// collection officer. Body: { leadIds: string[], staffId, includeAssigned? }
//
// «في تاب محلي جديد ومحلي قديم ودولي قديم اني اوزع الداتا علي فريق التحصيل
// لكن ميكونوش في التوزيع الرئيسي لكن في الداتا المتبقيه اوزعلهم منها». The
// collection team is not in the automatic distribution; the desk hands them
// what is left, from those three tabs. The screen used to save each lead with
// an assignedCollectionId that only reached crm_json, so the officer's scope —
// the assigned_cs_id column — never showed them any of it.
//
// What is left means nobody has it: a lead with a sales rep or another officer
// is skipped unless the desk says to take it over.
router.post('/api/admin/leads/assign-collection', requireAuth, requireAdminOrStaff, requirePermission('manage_leads'), bulkOperationLimiter, async (req, res) => {
  const role = String(req.staffRecord?.role || '').toLowerCase();
  if (isSalesJob(role) || isCollectionJob(role)) return res.status(403).json({ error: 'التوزيع شغل المسئول' });
  const leadIds = [...new Set((Array.isArray(req.body?.leadIds) ? req.body.leadIds : []).map(String).filter(Boolean))];
  const includeAssigned = req.body?.includeAssigned === true;
  // Where the batch lives afterwards, as the sales distribution already lets
  // the desk choose («وجهة الداتا بعد التوزيع»); absent, it stays where it is.
  const source = sanitize(req.body?.source || '', 200) || null;
  if (!leadIds.length) return res.status(400).json({ error: 'اختار العملاء اللي هتوزعهم' });
  if (leadIds.length > 5000) return res.status(400).json({ error: 'أقصى عدد في المرة 5000' });
  const conn = await pool.getConnection();
  try {
    const [[officer]] = await conn.query(
      `SELECT id, name FROM staff WHERE tenant_id=? AND id=? AND UPPER(role) IN ('COLLECTION','SALES_COLLECTION')
          AND is_active=1 AND deleted_at IS NULL LIMIT 1`, [req.tenantId, String(req.body?.staffId || '')]);
    if (!officer) return res.status(400).json({ error: 'اختار مسئول تحصيل نشط' });
    const accessScope = leadScope(req, 'l');
    if (accessScope.none) return res.status(403).json({ error: 'Lead assignment is outside your data scope' });
    await conn.beginTransaction();
    // A hidden or archived lead in «محلي جديد» is back with the desk whoever
    // held it, so it is not "taken" — handing it out brings it back into play.
    const [rows] = await conn.query(
      `SELECT l.id FROM leads l
        WHERE l.tenant_id=? AND l.deleted_at IS NULL AND l.merged_into_lead_id IS NULL
          AND l.id IN (${leadIds.map(() => '?').join(',')})${accessScope.sql}
          ${includeAssigned ? '' : `AND ((l.assigned_sales_id IS NULL OR l.assigned_sales_id='')
          AND (l.assigned_cs_id IS NULL OR l.assigned_cs_id='') OR l.hidden=1 OR l.status='archived')`}
        FOR UPDATE`,
      [req.tenantId, ...leadIds, ...accessScope.params]
    );
    const ids = rows.map(row => row.id);
    if (ids.length) {
      await conn.query(
        `UPDATE leads SET assigned_cs_id=?, assigned_cs_name=?, source=COALESCE(?, source), hidden=0,
                status=IF(status IN (?), 'new', status), followup_pool_at=NULL
          WHERE tenant_id=? AND id IN (${ids.map(() => '?').join(',')})`,
        [officer.id, officer.name, source, BACK_IN_PLAY, req.tenantId, ...ids]
      );
      for (const id of ids) {
        await logLeadEventStrict(id, 'assigned', `تعيين لمسئول التحصيل: ${officer.name}`,
          { collectionId: officer.id, collectionName: officer.name, actor: req.user?.email || 'admin' }, req.tenantId, conn);
      }
    }
    await conn.commit();
    if (ids.length) {
      createNotification('lead', '📋 داتا جديدة ليك', `اتوزع عليك ${ids.length} عميل محتمل`,
        { tab: 'leads' }, req.tenantId, officer.id).catch(() => {});
    }
    res.json({ assigned: ids.length, skipped: leadIds.length - ids.length, officer: officer.name });
  } catch (e) {
    await conn.rollback().catch(() => {});
    logger.error('[assign-collection]', e.message); sendRouteError(res, e);
  } finally { conn.release(); }
});

// POST /api/admin/leads/bulk-whatsapp — send WhatsApp message to multiple leads
// Body: { lead_ids: string[], message: string }
router.post('/api/admin/leads/bulk-whatsapp', requireAuth, requireAdminOrStaff, requirePermission('bulk_whatsapp'), bulkOperationLimiter, async (req, res) => {
  try {
    const { lead_ids, message } = req.body || {};
    if (!Array.isArray(lead_ids) || lead_ids.length === 0) return res.status(400).json({ error: 'lead_ids required' });
    if (!message?.trim()) return res.status(400).json({ error: 'message required' });
    if (lead_ids.length > 200) return res.status(400).json({ error: 'Maximum 200 leads per batch' });

    const results = await queueLeadWhatsAppBatch({
      tenantId: req.tenantId,
      leadIds: lead_ids,
      message,
      actor: { email: req.user?.email || null, name: req.staffRecord?.name || null },
      staffId: req.staffRecord?.id || null,
      accessScope: leadScope(req, 'l'),
    });

    // `sent`/`failed` kept for existing frontend callers (LeadScoringTab.tsx,
    // MarketingHubTab.tsx, SegmentationSection.tsx, AbTestSection.tsx) — matches the
    // already-established "queued now means sent" wording used for email/SMS campaigns.
    res.json({ ok: true, queued: results.length, sent: results.length, failed: 0, total: results.length });
  } catch (e) { logger.error('[bulk-whatsapp]', e.message); sendRouteError(res, e); }
});

// POST /api/admin/leads/move-to-local-new — put leads into «محلي جديد» (or «دولي جديد»,
// by their branch): from «محلي قديم» or from the data table.
// body: { leadIds?: string[], source?: string, dryRun?: boolean }
//   leadIds   these leads, one by one or a hand-picked group
//   source    a WHOLE BATCH: every open lead of the caller's whose source is exactly this
//             («محلي قديم — شيت 3»)
//
// «محتاج من صفحة الجدول او صفحة محلي قديم اقدر اوّل داتا لمحلي جديد واقدر احولها عميل
// عميل او دفعة كاملة» (13 Oct 2026). The inverse of move-to-archive. A lead's tab is
// decided by its source and its owner (leadSourceGroups.ts / lib/leadPoolFilter.js), so
// «محلي جديد» is: not an archive source, nobody holding it, not ended. Hence
//   · an archive lead gets its earlier source back (crm_json.archivedFromSource), else
//     «محلي جديد — منقول»;
//   · a lead on the table is taken from its rep and collection officer;
//   · a hidden, archived or not-interested-hidden one is shown and back as new.
// Nothing else is touched, a converted lead never moves, and every move is on the
// lead's timeline. Leads outside the caller's own scope are skipped.
const LOCAL_NEW_SOURCE = 'محلي جديد — منقول';
router.post('/api/admin/leads/move-to-local-new', requireAuth, requireAdminOrStaff, requirePermission('manage_leads'), bulkOperationLimiter, async (req, res) => {
  try {
    // Desk work, like handing leads out: a rep or a collection officer does not refill the pool.
    const deskRole = String(req.staffRecord?.role || '').toLowerCase();
    if (isSalesJob(deskRole) || isCollectionJob(deskRole)) return res.status(403).json({ error: 'غير مصرح' });
    const ids = [...new Set((Array.isArray(req.body?.leadIds) ? req.body.leadIds : []).map(id => String(id || '').trim()).filter(Boolean))];
    const batchSource = typeof req.body?.source === 'string' ? req.body.source.trim() : '';
    if (!ids.length && !batchSource) return res.status(400).json({ error: 'اختار العملاء أو الدفعة اللي هتتنقل لمحلي جديد.', code: 'NOTHING_CHOSEN' });
    if (ids.length > 20000) return res.status(400).json({ error: 'العدد كبير — انقل على دفعات (حتى 20,000).', code: 'TOO_MANY' });
    const scope = leadScope(req, 'l');
    if (scope.none) return res.status(403).json({ error: 'غير مصرح' });

    const chosen = [];
    if (ids.length) chosen.push(`l.id IN (${ids.map(() => '?').join(',')})`);
    if (batchSource) chosen.push('TRIM(l.source) = ?');
    const params = [req.tenantId, ...ids, ...(batchSource ? [batchSource] : []), ...scope.params, [...CONVERTED_LEAD_STATUSES]];
    const [rows] = await pool.query(
      `SELECT l.id, l.source, l.status, l.crm_json FROM leads l
        WHERE l.tenant_id = ? AND (${chosen.join(' OR ')})${scope.sql}
          AND COALESCE(l.status, '') NOT IN (?)
          AND l.merged_into_lead_id IS NULL AND l.deleted_at IS NULL`,
      params);
    if (req.body?.dryRun) return res.json({ ok: true, dryRun: true, matched: rows.length });

    // Where each one lands: the source it had before it was archived, else the default.
    const bySource = new Map();
    for (const row of rows) {
      let earlier = '';
      try { earlier = String(JSON.parse(row.crm_json || '{}').archivedFromSource || '').trim(); } catch { earlier = ''; }
      const landing = earlier && !isArchiveSource(earlier) ? earlier : LOCAL_NEW_SOURCE;
      if (!bySource.has(landing)) bySource.set(landing, []);
      bySource.get(landing).push(row);
    }
    let moved = 0;
    const stamp = new Date().toISOString();
    for (const [landing, group] of bySource) {
      for (let i = 0; i < group.length; i += 500) {
        const part = group.slice(i, i + 500);
        const [result] = await pool.query(
          `UPDATE leads
              SET crm_json = CASE WHEN JSON_VALID(crm_json)
                    THEN JSON_SET(crm_json, '$.movedToLocalNewFrom', source, '$.movedToLocalNewAt', ?)
                    ELSE JSON_OBJECT('movedToLocalNewFrom', source, 'movedToLocalNewAt', ?) END,
                  source = ?, hidden = 0,
                  status = CASE WHEN status IN (?) THEN 'new' ELSE status END,
                  assigned_sales_id = NULL, assigned_sales_name = NULL, assigned_cs_id = NULL, assigned_cs_name = NULL, followup_pool_at = NULL,
                  updated_at = NOW()
            WHERE tenant_id = ? AND id IN (${part.map(() => '?').join(',')})
              AND COALESCE(status, '') NOT IN (?)`,
          [stamp, stamp, landing, BACK_IN_PLAY, req.tenantId, ...part.map(row => row.id), [...CONVERTED_LEAD_STATUSES]]);
        moved += Number(result.affectedRows || 0);
        const who = req.staffRecord?.name || req.user?.email || 'admin';
        await pool.query(
          `INSERT INTO lead_timeline (id, tenant_id, lead_id, event_type, description, meta_json, at)
           VALUES ${part.map(() => '(?, ?, ?, ?, ?, ?, NOW())').join(',')}`,
          part.flatMap(row => [
            uuidv4(), req.tenantId, row.id, 'moved_to_local_new',
            `اتنقل لمحلي جديد بواسطة ${who} (كان: ${row.source || '—'})`,
            JSON.stringify({ from: row.source || null, to: landing, by: who }),
          ])).catch(error => logger.warn('[move-to-local-new] timeline not written', { error: error.message }));
      }
    }
    logger.info('[move-to-local-new]', { tenantId: req.tenantId, moved, requested: ids.length, batch: batchSource || null, actor: req.user?.email || null });
    res.json({ ok: true, moved, skipped: Math.max(0, (ids.length || rows.length) - moved) });
  } catch (e) { logger.error('[move-to-local-new]', e.message); sendRouteError(res, e); }
});

module.exports = router;
