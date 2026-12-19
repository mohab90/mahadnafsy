'use strict';
const { Router } = require('express');
const router = Router();
const { hrError, requirePermission, requireAnyPermission, logger, pool, getStaffIdByEmail, tryJson, requireAuth, requireAdmin, requireAdminOrStaff, createNotification, uuidv4, postJournalEntry, toEgp, getFxToEgp, logFinancialAudit, _resolveStaffByUser } = require('./_shared');
const { writeAuditEvent } = require('../../lib/auditTrail');
const { requireRecruiting, applicantReachSql, applicantInReach, outOfRecruitReach } = require('../../lib/branchHr');
const { parseInterviewAt, webAddress } = require('../../lib/joinApplication');
const { existingApplicant, lockApplicant, releaseApplicant, ALREADY_APPLIED } = require('../../lib/sameApplicant');
const { cairoToday } = require('../../lib/dates');
const { applicationFollowsApplicant, UNHELD_APPLIED_SQL } = require('../../lib/recruitmentLink');
const { interviewFilterSql, interviewFormSql, interviewHeldSql, pageOf } = require('../../lib/recruitmentFilters');

const EMPLOYMENT_TYPES = new Set(['full_time', 'part_time', 'contract', 'intern']);
const JOB_STATUSES = new Set(['draft', 'open', 'closed', 'filled']);
const APPLICANT_TRANSITIONS = {
  applied: new Set(['screening', 'rejected']),
  screening: new Set(['interview', 'rejected']),
  interview: new Set(['offer', 'rejected']),
  offer: new Set(['hired', 'rejected']),
  rejected: new Set(['screening']),
  hired: new Set(),
};
const ONBOARDING_CATEGORIES = new Set(['documents', 'training', 'setup', 'meeting', 'other']);
const STAFF_ROLES = new Set([
  'instructor', 'trainer', 'expert', 'sales', 'manager', 'admin', 'support',
  'reception_daqqi', 'collection', 'accountant', 'consultant', 'other',
  'online_manager', 'daqqi_manager', 'sales_collection_manager', 'sales_collection', 'hr', 'marketing_manager',
  'tagamoa_manager', 'reception_tagamoa',
]);

function validateApplicant(body, partial = false) {
  if (!partial && !String(body.name || '').trim()) return 'name required';
  if (body.name !== undefined && (!String(body.name).trim() || String(body.name).trim().length > 200)) return 'invalid name';
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(body.email).trim())) return 'invalid email';
  if (body.cv_url) {
    const cvUrl = String(body.cv_url).trim();
    if (!/^https:\/\//i.test(cvUrl) && !cvUrl.startsWith('/uploads/')) return 'cv_url must use HTTPS or an uploaded file';
  }
  if (body.linkedin && webAddress(body.linkedin) === null) return 'linkedin must be a web link (https://…)';
  if (body.interview_rating !== undefined && body.interview_rating !== null) {
    const rating = Number(body.interview_rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return 'interview_rating must be an integer from 1 to 5';
  }
  return null;
}

function normalizeOnboardingTask(body) {
  const title = String(body?.title || '').trim();
  const dueDays = body?.due_days === undefined ? 7 : Number(body.due_days);
  const sortOrder = body?.sort_order === undefined ? 0 : Number(body.sort_order);
  const category = String(body?.category || 'other');
  if (!title || title.length > 300) return { error: 'invalid title' };
  if (!Number.isInteger(dueDays) || dueDays < 0 || dueDays > 365) return { error: 'due_days must be between 0 and 365' };
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10000) return { error: 'invalid sort_order' };
  if (!ONBOARDING_CATEGORIES.has(category)) return { error: 'invalid category' };
  return { title, dueDays, sortOrder, category, description: body?.description || null };
}

function validateOnboardingTemplate(body) {
  const name = String(body?.name || '').trim();
  const role = body?.role ? String(body.role).toLowerCase() : null;
  if (!name || name.length > 200) return { error: 'invalid name' };
  if (role && !STAFF_ROLES.has(role)) return { error: 'invalid role' };
  return { name, role, description: body?.description || null };
}

function validateJob(body, partial = false) {
  if (!partial && !String(body.title || '').trim()) return 'title required';
  if (body.employment_type !== undefined && !EMPLOYMENT_TYPES.has(body.employment_type)) return 'invalid employment_type';
  if (body.status !== undefined && !JOB_STATUSES.has(body.status)) return 'invalid status';
  const min = body.salary_min === null || body.salary_min === undefined || body.salary_min === '' ? null : Number(body.salary_min);
  const max = body.salary_max === null || body.salary_max === undefined || body.salary_max === '' ? null : Number(body.salary_max);
  if ((min !== null && (!Number.isFinite(min) || min < 0)) || (max !== null && (!Number.isFinite(max) || max < 0))) return 'invalid salary range';
  if (min !== null && max !== null && min > max) return 'salary_min cannot exceed salary_max';
  return null;
}

async function validateJobReferences(db, tenantId, departmentId, branchValue) {
  if (departmentId) {
    const [[department]] = await db.query(
      'SELECT id FROM hr_departments WHERE tenant_id=? AND id=? AND is_active=1 LIMIT 1',
      [tenantId, departmentId]
    );
    if (!department) return { error: 'Department does not belong to tenant or is inactive' };
  }
  if (!branchValue) return { branch: null };
  const [[branch]] = await db.query(
    `SELECT branch_key FROM branches
      WHERE tenant_id=? AND is_active=1 AND (id=? OR branch_key=? OR slug=?) LIMIT 1`,
    [tenantId, branchValue, branchValue, branchValue]
  );
  return branch ? { branch: branch.branch_key } : { error: 'Branch does not belong to tenant or is inactive' };
}

// GET /api/admin/hr/branches — the real `branches` table (ground truth for
// job_postings.branch / staff.branch_id), NOT content['institute.branches']
// (a separate, customer-facing "الفرع الأقرب" list that this tenant has
// never actually populated — so it's not a usable source for this picker).
// Includes internal-only branches (e.g. an admin-only office) on purpose:
// this endpoint backs HR/job-posting UI, which is exactly where those
// belong; the public site never calls it.
router.get('/api/admin/hr/branches', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT branch_key AS id, label, internal_only FROM branches
        WHERE tenant_id=? AND is_active=1 ORDER BY label`,
      [req.tenantId]
    );
    res.json(rows.map(r => ({ ...r, internal_only: Boolean(r.internal_only) })));
  } catch (e) { logger.error('[hr/branches]', e.message); hrError(res, e); }
});

router.get('/api/admin/hr/jobs', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT j.*, d.name AS department_name,
        s.name AS posted_by_name,
        (SELECT COUNT(*) FROM job_applicants a WHERE a.job_id=j.id AND a.tenant_id=j.tenant_id) AS applicant_count
      FROM job_postings j
      LEFT JOIN hr_departments d ON d.id=j.department_id AND d.tenant_id=j.tenant_id
      LEFT JOIN staff s ON s.id=j.posted_by AND s.tenant_id=j.tenant_id
      WHERE j.tenant_id=?
      ORDER BY j.created_at DESC
    `, [req.tenantId]);
    res.json(rows);
  } catch (e) { hrError(res, e); }
});

// Create job posting
router.post('/api/admin/hr/jobs', requireAuth, requireAdminOrStaff, requirePermission('manage_recruitment'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { title, department_id, branch, employment_type, description, requirements, salary_min, salary_max, status } = req.body;
    const validationError = validateJob(req.body);
    if (validationError) return res.status(400).json({ error: validationError });
    const references = await validateJobReferences(conn, req.tenantId, department_id, branch);
    if (references.error) return res.status(400).json({ error: references.error });
    const id = uuidv4();
    await conn.beginTransaction(); transactionStarted = true;
    await conn.query(
      `INSERT INTO job_postings (id, tenant_id, title, department_id, branch, employment_type, description, requirements, salary_min, salary_max, status, posted_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, req.tenantId, String(title).trim().slice(0, 200), department_id || null, references.branch,
        employment_type || 'full_time', description || null, requirements || null,
        salary_min ?? null, salary_max ?? null, status || 'open', req.staffRecord?.id || null]
    );
    await writeAuditEvent({
      action: 'hr.job.created', entityType: 'job_posting', entityId: id,
      metadata: { department_id: department_id || null, branch: references.branch, status: status || 'open' },
      req, db: conn,
    });
    const [[row]] = await conn.query(
      `SELECT id, title, department_id, branch, employment_type, description, requirements,
              salary_min, salary_max, status, posted_by, created_at
       FROM job_postings WHERE id=? AND tenant_id=?`, [id, req.tenantId]
    );
    await conn.commit(); transactionStarted = false;
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/jobs/create]', e.message);
    hrError(res, e);
  } finally { conn.release(); }
});

// Update job posting
router.put('/api/admin/hr/jobs/:jobId', requireAuth, requireAdminOrStaff, requirePermission('manage_recruitment'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { jobId } = req.params;
    const validationError = validateJob(req.body, true);
    if (validationError) return res.status(400).json({ error: validationError });
    await conn.beginTransaction(); transactionStarted = true;
    const [[current]] = await conn.query(
      'SELECT id,department_id,branch,status FROM job_postings WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
      [jobId, req.tenantId]
    );
    if (!current) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Job not found' });
    }
    const references = await validateJobReferences(
      conn,
      req.tenantId,
      req.body.department_id === undefined ? current.department_id : req.body.department_id,
      req.body.branch === undefined ? current.branch : req.body.branch,
    );
    if (references.error) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json({ error: references.error });
    }
    if (req.body.branch !== undefined) req.body.branch = references.branch;
    const fields = ['title','department_id','branch','employment_type','description','requirements','salary_min','salary_max','status'];
    const sets = []; const vals = [];
    for (const f of fields) { if (req.body[f] !== undefined) { sets.push(`${f}=?`); vals.push(req.body[f]); } }
    // Every other early return in this handler rolls back; these two did not,
    // and the finally only releases. mysql2 sends no COM_RESET_CONNECTION on
    // release, so the connection went back into the pool still holding the
    // X-lock this handler's SELECT ... FOR UPDATE took, and still inside its
    // read snapshot. A PUT with an empty body left a colleague's edit of the
    // same job blocking for the full lock timeout, and served stale rows to
    // whatever unrelated query landed on that connection next.
    if (!sets.length) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json({ error: 'nothing to update' });
    }
    vals.push(jobId, req.tenantId);
    const [updated] = await conn.query(`UPDATE job_postings SET ${sets.join(',')} WHERE id=? AND tenant_id=?`, vals);
    if (!updated.affectedRows) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Job not found' });
    }
    await writeAuditEvent({
      action: 'hr.job.updated', entityType: 'job_posting', entityId: jobId,
      metadata: { changed_fields: fields.filter(field => req.body[field] !== undefined), old_status: current.status },
      req, db: conn,
    });
    const [[row]] = await conn.query(
      `SELECT id, title, department_id, branch, employment_type, description, requirements,
              salary_min, salary_max, status, posted_by, created_at
       FROM job_postings WHERE id=? AND tenant_id=?`, [jobId, req.tenantId]
    );
    await conn.commit(); transactionStarted = false;
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/jobs/update]', e.message);
    hrError(res, e);
  } finally { conn.release(); }
});

// Delete job posting
router.delete('/api/admin/hr/jobs/:jobId', requireAuth, requireAdminOrStaff, requirePermission('manage_recruitment'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[job]] = await conn.query(
      'SELECT id FROM job_postings WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
      [req.params.jobId, req.tenantId]
    );
    if (!job) {
      await conn.rollback();
      return res.status(404).json({ error: 'Job not found' });
    }
    const [[usage]] = await conn.query(
      'SELECT COUNT(*) count FROM job_applicants WHERE job_id=? AND tenant_id=?',
      [req.params.jobId, req.tenantId]
    );
    if (Number(usage.count) > 0) {
      await conn.rollback();
      return res.status(409).json({
        error: `فيه ${usage.count} متقدم مربوط بالوظيفة دي — اقفلها بدل ما تمسحها عشان سجلّهم ما يضيعش.`,
        code: 'JOB_HAS_APPLICANTS',
        applicantCount: Number(usage.count),
      });
    }
    await writeAuditEvent({
      action: 'hr.job.deleted', entityType: 'job_posting', entityId: req.params.jobId,
      severity: 'warning', req, db: conn,
    });
    const [deleted] = await conn.query('DELETE FROM job_postings WHERE id=? AND tenant_id=?', [req.params.jobId, req.tenantId]);
    if (!deleted.affectedRows) {
      await conn.rollback();
      return res.status(409).json({ error: 'Job changed before deletion', code: 'JOB_DELETE_CONFLICT' });
    }
    await conn.commit();
    res.json({ ok: true });
  } catch (e) {
    await conn.rollback().catch(() => {});
    hrError(res, e);
  } finally {
    conn.release();
  }
});

// The applicant columns both the job list and the interviews screen read.
// interview_grade / second_interview_grade (migration 199_v25) were missing
// from this SELECT, so POST .../grade wrote the letter and returned 200
// while the list never sent it back — the grade reached the database and
// the screen kept showing "—" forever. From the desk that is
// indistinguishable from the grade not saving, which is how it was
// reported. The grader joins come too: a grade nobody can attribute is
// barely more useful than none.
const APPLICANT_LIST_SQL = `SELECT a.id,a.job_id,a.name,a.email,a.phone,a.cv_url,a.notes,a.stage,a.stage_notes,a.interview_rating,
              a.no_show_at,a.rejected_from_interview,
              a.interview_grade,a.second_interview_grade,
              a.interviewed_at,a.second_interviewed_at,
              g1.name interviewed_by_name,g2.name second_interviewed_by_name,
              a.source,a.source_id,a.specialty,a.applicant_type,a.linkedin,a.hired_staff_id,
              a.created_at,a.updated_at,j.title job_title,j.branch job_branch,
              a.branch applicant_branch,a.education,a.experience_years,a.experience_places,
              a.phone_interview_at,a.phone_interview_result,
              -- The interview time is the Cairo wall clock the desk typed. As a
              -- DATETIME it came back through the driver as a UTC instant ("11:30"
              -- became 11:30Z, shown as 14:30), so the time printed beside a
              -- candidate was off by Cairo's offset. Sent as the text it was typed.
              DATE_FORMAT(a.interview_at,'%Y-%m-%d %H:%i:%s') interview_at,a.decided_at,
              js.id join_us_id, js.source_form, js.lectured_before, js.sessions_before,
              js.programs_json, js.programs_other, js.first_call_rating,
              cn.body last_contact_note, cn.author_name last_contact_by, cn.created_at last_contact_at
         FROM job_applicants a
         LEFT JOIN join_us_applications js
           ON a.source='website' AND js.id=a.source_id AND js.tenant_id=a.tenant_id
         LEFT JOIN recruitment_notes cn ON cn.id = (
           SELECT n.id FROM recruitment_notes n
            WHERE n.tenant_id=a.tenant_id AND n.kind='contact'
              AND ((n.ref_type='applicant' AND n.ref_id=a.id) OR (n.ref_type='join_us' AND n.ref_id=a.source_id))
            ORDER BY n.created_at DESC LIMIT 1)
         JOIN job_postings j ON j.id=a.job_id AND j.tenant_id=a.tenant_id
         LEFT JOIN staff g1 ON g1.id=a.interviewed_by AND g1.tenant_id=a.tenant_id
         LEFT JOIN staff g2 ON g2.id=a.second_interviewed_by AND g2.tenant_id=a.tenant_id`;

// List applicants for a job
// A branch manager sees their branch's applicants (lib/branchHr.js) — «اتاكد ان
// طلبات الانضمام للدقي والانترفيو للدقي بيظهر لنشوي مدير الدقي» (12 Oct 2026).
router.get('/api/admin/hr/applicants', requireAuth, requireAdminOrStaff, requireAnyPermission('view_hr', 'branch_hr'), requireRecruiting('view_hr'), async (req, res) => {
  try {
    const params = [req.tenantId];
    let filter = '';
    if (req.query.stage && req.query.stage !== 'all') {
      filter = ' AND a.stage=?';
      params.push(String(req.query.stage));
    }
    const reach = applicantReachSql(req.recruitReach, 'a', 'j');
    filter += reach.sql;
    params.push(...reach.params);
    // ?limit/&offset page it; without them it is the newest 500 as before.
    const page = pageOf(req.query, { fallback: 500, max: 500 });
    const [rows] = await pool.query(
      `${APPLICANT_LIST_SQL}
        WHERE a.tenant_id=?${filter}
        ORDER BY a.updated_at DESC,a.created_at DESC,a.id LIMIT ${page.limit} OFFSET ${page.offset}`,
      params
    );
    res.json(rows);
  } catch (e) { hrError(res, e); }
});

// How many candidates are at each stage, over the same scope as the list above — so a screen that draws a
// page of them still says how many there are.
router.get('/api/admin/hr/applicants/counts', requireAuth, requireAdminOrStaff, requireAnyPermission('view_hr', 'branch_hr'), requireRecruiting('view_hr'), async (req, res) => {
  try {
    const reach = applicantReachSql(req.recruitReach, 'a', 'j');
    const [rows] = await pool.query(
      `SELECT a.stage, COUNT(*) n FROM job_applicants a JOIN job_postings j ON j.id=a.job_id AND j.tenant_id=a.tenant_id
        WHERE a.tenant_id=?${reach.sql} GROUP BY a.stage`, [req.tenantId, ...reach.params]);
    res.json(Object.fromEntries(rows.map(row => [row.stage, Number(row.n) || 0])));
  } catch (e) { hrError(res, e); }
});

// «الانترفيوهات»: who is at the interview or offer stage, as the 50 the screen draws. It used to read
// /api/admin/hr/applicants — 500 candidates of every stage, each with its last-contact lookup — and keep
// the few at interview or offer in the browser. The tab (القادم/السابق) and the filters run here now.
const INTERVIEW_STAGES_SQL = "a.stage IN ('interview','offer')";

// The website application a candidate came from (to tell a lecturer from an employee) is joined wherever the scope is used.
const INTERVIEW_FROM = `FROM job_applicants a JOIN job_postings j ON j.id=a.job_id AND j.tenant_id=a.tenant_id
  LEFT JOIN join_us_applications js ON a.source='website' AND js.id=a.source_id AND js.tenant_id=a.tenant_id`;

// ?form=staff|teaching keeps one kind: the interviews page is the employees', and the lecturers' page has its own tab.
// `rejected`: the people turned down from the interviews screen (the «المرفوضون» tab) instead of those still in play.
function interviewScope(req, { rejected = false } = {}) {
  const reach = applicantReachSql(req.recruitReach, 'a', 'j');
  const stages = rejected ? "a.stage='rejected' AND a.rejected_from_interview=1" : INTERVIEW_STAGES_SQL;
  return { where: `a.tenant_id=? AND ${stages}${reach.sql}${interviewFormSql(req.query.form)}`, params: [req.tenantId, ...reach.params] };
}

const INTERVIEW_ACCESS = [requireAuth, requireAdminOrStaff, requireAnyPermission('view_hr', 'branch_hr'), requireRecruiting('view_hr')];

router.get('/api/admin/hr/interviews', ...INTERVIEW_ACCESS, async (req, res) => {
  try {
    const today = cairoToday();
    // Four lists: waiting for their appointment, held, did not come («لم يحضر»), and turned down («المرفوضون»).
    const rejectedList = req.query.view === 'rejected';
    const noShowList = !rejectedList && req.query.tab === 'no_show';
    const past = !rejectedList && !noShowList && req.query.tab === 'past';
    const scope = interviewScope(req, { rejected: rejectedList });
    const filter = interviewFilterSql(req.query);
    const { limit, offset } = pageOf(req.query);
    const held = interviewHeldSql('a');
    let where;
    let params;
    let order;
    if (rejectedList) {
      where = `${scope.where}${filter.sql}`;
      params = [...scope.params, ...filter.params];
      order = 'a.decided_at DESC, a.updated_at DESC, a.id';
    } else if (noShowList) {
      where = `${scope.where} AND a.stage='interview' AND a.no_show_at IS NOT NULL${filter.sql}`;
      params = [...scope.params, ...filter.params];
      order = 'a.no_show_at DESC, a.id';
    } else {
      where = `${scope.where} AND a.no_show_at IS NULL AND ${past ? '' : 'NOT '}${held}${filter.sql}`;
      params = [...scope.params, today, ...filter.params];
      order = `(a.interview_at IS NULL), a.interview_at ${past ? 'DESC' : 'ASC'}, a.created_at DESC, a.id`;
    }
    const [rows] = await pool.query(
      `${APPLICANT_LIST_SQL}
        WHERE ${where}
        ORDER BY ${order}
        LIMIT ${limit} OFFSET ${offset}`,
      params);
    let total = offset + rows.length;
    if (rows.length === limit) {
      const [[count]] = await pool.query(
        `SELECT COUNT(*) n ${INTERVIEW_FROM} WHERE ${where}`, params);
      total = Number(count.n) || total;
    }
    res.json({ rows, total });
  } catch (e) { hrError(res, e); }
});

// The tallies and pickers around the list: how many are upcoming and held, per stage in the open tab, and
// the postings, branches and grades that exist — all over the interview and offer stages, read once.
router.get('/api/admin/hr/interviews/summary', ...INTERVIEW_ACCESS, async (req, res) => {
  try {
    const today = cairoToday();
    const past = req.query.tab === 'past';
    const scope = interviewScope(req);
    const held = interviewHeldSql('a');
    const from = INTERVIEW_FROM;
    // The people who did not come are their own tab; the upcoming and held counts leave them out.
    const [[tabs]] = await pool.query(
      `SELECT COUNT(*) total, COALESCE(SUM(${held}),0) past ${from} WHERE ${scope.where} AND a.no_show_at IS NULL`, [today, ...scope.params]);
    const [[noShow]] = await pool.query(
      `SELECT COUNT(*) n ${from} WHERE ${scope.where} AND a.stage='interview' AND a.no_show_at IS NOT NULL`, scope.params);
    const rejectedScope = interviewScope(req, { rejected: true });
    const [[rejected]] = await pool.query(`SELECT COUNT(*) n ${from} WHERE ${rejectedScope.where}`, rejectedScope.params);
    const [stageRows] = await pool.query(
      `SELECT a.stage, COUNT(*) n ${from} WHERE ${scope.where} AND a.no_show_at IS NULL AND ${past ? '' : 'NOT '}${held} GROUP BY a.stage`,
      [...scope.params, today]);
    const [jobs] = await pool.query(
      `SELECT a.job_id id, j.title, COUNT(*) n ${from} WHERE ${scope.where} GROUP BY a.job_id, j.title ORDER BY n DESC LIMIT 100`,
      scope.params);
    const [branches] = await pool.query(
      `SELECT LOWER(COALESCE(NULLIF(a.branch,''), NULLIF(j.branch,''))) branch, COUNT(*) n ${from}
        WHERE ${scope.where} GROUP BY branch HAVING branch IS NOT NULL ORDER BY n DESC`, scope.params);
    const [gradeRows] = await pool.query(
      `SELECT a.interview_grade g1, a.second_interview_grade g2, COUNT(*) n ${from}
        WHERE ${scope.where} GROUP BY a.interview_grade, a.second_interview_grade`, scope.params);
    const grades = {};
    for (const row of gradeRows) {
      for (const grade of [row.g1, row.g2]) if (grade) grades[grade] = (grades[grade] || 0) + Number(row.n);
    }
    const heldCount = Number(tabs.past) || 0;
    const stage = Object.fromEntries(stageRows.map(row => [row.stage, Number(row.n) || 0]));
    res.json({
      tabs: { upcoming: (Number(tabs.total) || 0) - heldCount, past: heldCount, no_show: Number(noShow.n) || 0 },
      rejected: Number(rejected.n) || 0,
      stages: { interview: stage.interview || 0, offer: stage.offer || 0 },
      jobs: jobs.map(row => ({ id: row.id, title: row.title || null, count: Number(row.n) || 0 })),
      branches: branches.filter(row => row.branch).map(row => ({ key: row.branch, count: Number(row.n) || 0 })),
      grades,
    });
  } catch (e) { hrError(res, e); }
});

router.get('/api/admin/hr/jobs/:jobId/applicants', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT a.*, s.name AS updated_by_name
       FROM job_applicants a LEFT JOIN staff s ON s.id=a.updated_by AND s.tenant_id=a.tenant_id
       WHERE a.job_id=? AND a.tenant_id=? ORDER BY a.created_at DESC`,
      [req.params.jobId, req.tenantId]
    );
    res.json(rows);
  } catch (e) { hrError(res, e); }
});

// Add applicant
router.post('/api/admin/hr/jobs/:jobId/applicants', requireAuth, requireAdminOrStaff, requirePermission('manage_recruitment'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  let lock = null;
  try {
    const { name, email, phone, cv_url, notes, stage } = req.body;
    const validationError = validateApplicant(req.body);
    if (validationError) return res.status(400).json({ error: validationError });
    // Only 'interview' is accepted here — the two legal hops from the default
    // 'applied' (applied→screening→interview) are performed below, same as
    // the join-us "نقل للمقابلات" one-click path; any other requested stage
    // would either be a no-op (applied) or need transitions this endpoint
    // doesn't own the rules for, so it's rejected rather than guessed at.
    if (stage !== undefined && stage !== 'interview') {
      return res.status(400).json({ error: "stage must be 'interview' when provided" });
    }
    const id = uuidv4();
    // One person, one application to one opening (lib/sameApplicant.js), as on the website form.
    lock = await lockApplicant(conn, req.tenantId, { phone, email });
    await conn.beginTransaction(); transactionStarted = true;
    const same = await existingApplicant(conn, { tenantId: req.tenantId, jobId: req.params.jobId, phone, email });
    if (same) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: `${same.name || 'المتقدم ده'} متقدّم على الوظيفة دي بالفعل بنفس الرقم أو الإيميل.`, code: ALREADY_APPLIED, applicantId: same.id });
    }
    // A candidate added here used to keep only name/email/phone/cv/notes, while
    // the website form collects education, years and places of experience,
    // branch, specialty and applicant type. So the same person looked far
    // thinner in the list depending on which door they came through, and the
    // experience and branch filters simply could not see them. These columns all
    // already exist on job_applicants — nothing was writing them from this path.
    const clean = value => {
      const text = String(value ?? '').trim();
      return text ? text.slice(0, 500) : null;
    };
    const [created] = await conn.query(
      `INSERT INTO job_applicants (id, tenant_id, job_id, name, email, phone, cv_url, notes,
                                   education, experience_years, experience_places, branch,
                                   specialty, applicant_type, linkedin, updated_by)
       SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
       WHERE EXISTS (SELECT 1 FROM job_postings WHERE id=? AND tenant_id=? AND status IN ('draft','open'))`,
      [id, req.tenantId, req.params.jobId, String(name).trim(), email ? String(email).trim().toLowerCase() : null,
        phone || null, cv_url || null, notes || null,
        clean(req.body.education), clean(req.body.experience_years), clean(req.body.experience_places),
        clean(req.body.branch), clean(req.body.specialty), clean(req.body.applicant_type),
        clean(webAddress(req.body.linkedin)),
        req.staffRecord?.id || null, req.params.jobId, req.tenantId]
    );
    if (!created.affectedRows) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'Job not found or no longer accepts applicants', code: 'JOB_NOT_ACCEPTING_APPLICANTS' });
    }
    if (stage === 'interview') {
      await conn.query(
        "UPDATE job_applicants SET stage='screening', updated_by=? WHERE id=? AND tenant_id=?",
        [req.staffRecord?.id || null, id, req.tenantId]
      );
      await conn.query(
        "UPDATE job_applicants SET stage='interview', updated_by=? WHERE id=? AND tenant_id=?",
        [req.staffRecord?.id || null, id, req.tenantId]
      );
    }
    await writeAuditEvent({
      action: 'hr.applicant.created', entityType: 'job_applicant', entityId: id,
      metadata: { job_id: req.params.jobId, source: 'manual', stage: stage || 'applied' }, req, db: conn,
    });
    const [[row]] = await conn.query(
      `SELECT id, job_id, name, email, phone, cv_url, notes, stage, stage_notes, interview_rating, updated_by, created_at, updated_at
       FROM job_applicants WHERE id=? AND tenant_id=?`, [id, req.tenantId]
    );
    await conn.commit(); transactionStarted = false;
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/applicant/create]', e.message);
    hrError(res, e);
  } finally { await releaseApplicant(conn, lock); conn.release(); }
});

// Update applicant (stage, notes, etc.)
router.put('/api/admin/hr/applicants/:appId', requireAuth, requireAdminOrStaff, requireAnyPermission('manage_recruitment', 'branch_hr'), requireRecruiting('manage_recruitment'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const { appId } = req.params;
    const validationError = validateApplicant(req.body, true);
    if (validationError) return res.status(400).json({ error: validationError });
    const fields = ['name','email','phone','cv_url','notes','stage','stage_notes','interview_rating',
      'branch','education','experience_places','experience_years',
      'phone_interview_at','phone_interview_result','interview_at','decided_at','decided_by'];
    await conn.beginTransaction(); transactionStarted = true;
    const [[current]] = await conn.query(
      'SELECT stage FROM job_applicants WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
      [appId, req.tenantId]
    );
    if (!current) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Applicant not found' });
    }
    if (!await applicantInReach(conn, req, appId)) {
      await conn.rollback(); transactionStarted = false;
      return outOfRecruitReach(res);
    }
    if (current.stage === 'hired') {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'Hired applicant history is immutable', code: 'HIRED_APPLICANT_IMMUTABLE' });
    }
    const stageGuard = current.stage;
    // Accepting or rejecting is a decision; record when and by whom rather
    // than inferring it from updated_at, which any later note-edit destroys.
    // «لم يحضر»: took an appointment and did not come. They stay at the interview stage and move to their own tab; a new
    // appointment brings them back to «القادم».
    const noShow = req.body.no_show;
    if (noShow !== undefined && current.stage !== 'interview') {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'لم يحضر بتتسجل لمرشح في مرحلة المقابلة بس', code: 'NO_SHOW_NEEDS_INTERVIEW_STAGE' });
    }
    if (req.body.stage === 'offer' || req.body.stage === 'rejected') {
      req.body.decided_at = new Date().toISOString().slice(0, 19).replace('T', ' ');
      req.body.decided_by = req.staffRecord?.id || null;
    }
    // Scheduling an interview is what moves someone onto the interviews
    // screen, so the date and the stage move together — a scheduled date
    // with the stage left behind is how people went missing from both.
    if (req.body.interview_at && !req.body.stage) req.body.stage = 'interview';
    // A date is checked before it is stored — and one already gone is refused:
    // «ليه لما بننقل عميل للانترفيو بيظهر في السابق» (12 Oct 2026).
    if (req.body.interview_at) {
      const parsed = parseInterviewAt(req.body.interview_at);
      if (parsed.error) {
        await conn.rollback(); transactionStarted = false;
        return res.status(400).json({ error: parsed.error, code: parsed.code });
      }
      req.body.interview_at = parsed.value;
    }
    // Scheduling an interview from the job's applicant list is allowed as one
    // move from any stage before it — the same place «نقل للانترفيو» reaches
    // through applied→screening→interview. The list sent stage 'interview' from
    // 'applied', which the single-step check refused with 409, so «حدد مقابلة»
    // could never work on a fresh applicant.
    const walksToInterview = req.body.stage === 'interview' && Boolean(req.body.interview_at)
      && ['applied', 'screening', 'rejected'].includes(current.stage);
    if (req.body.stage !== undefined) {
      if (req.body.stage !== current.stage && !walksToInterview && !APPLICANT_TRANSITIONS[current.stage]?.has(req.body.stage)) {
        await conn.rollback(); transactionStarted = false;
        return res.status(409).json({ error: `Illegal applicant transition ${current.stage} -> ${req.body.stage}`, code: 'INVALID_APPLICANT_TRANSITION' });
      }
      if (req.body.stage === 'hired') {
        await conn.rollback(); transactionStarted = false;
        return res.status(409).json({ error: 'Use the hire action to create and link the staff record', code: 'HIRE_ACTION_REQUIRED' });
      }
    }
    // The phone screen's time is the server's, not the browser's: the panel sent
    // toISOString() — UTC — into a column read as Cairo time.
    if (req.body.phone_interview_result !== undefined) delete req.body.phone_interview_at;
    const sets = []; const vals = [];
    for (const f of fields) { if (req.body[f] !== undefined) { sets.push(`${f}=?`); vals.push(req.body[f]); } }
    if (req.body.phone_interview_result !== undefined) sets.push('phone_interview_at=NOW()');
    if (noShow === true) sets.push('no_show_at=NOW()');
    else if (noShow === false || req.body.interview_at) sets.push('no_show_at=NULL');
    // A candidate turned down from the interviews screen is listed under «المرفوضون».
    if (req.body.stage === 'rejected' && ['interview', 'offer'].includes(current.stage)) sets.push('rejected_from_interview=1');
    if (!sets.length) {
      await conn.rollback(); transactionStarted = false;
      return res.status(400).json({ error: 'nothing to update' });
    }
    sets.push('updated_by=?'); vals.push(req.staffRecord?.id||null);
    vals.push(appId, req.tenantId, stageGuard);
    const [updated] = await conn.query(
      `UPDATE job_applicants SET ${sets.join(',')} WHERE id=? AND tenant_id=? AND stage=?`,
      vals
    );
    if (!updated.affectedRows) {
      await conn.rollback(); transactionStarted = false;
      return res.status(409).json({ error: 'Applicant stage changed; refresh and retry', code: 'APPLICANT_STAGE_CONFLICT' });
    }
    await applicationFollowsApplicant(conn, { tenantId: req.tenantId, applicantId: appId });
    await writeAuditEvent({
      action: 'hr.applicant.updated', entityType: 'job_applicant', entityId: appId,
      metadata: { old_stage: current.stage, new_stage: req.body.stage || current.stage, changed_fields: fields.filter(f => req.body[f] !== undefined) },
      req, db: conn,
    });
    const [[row]] = await conn.query(
      `SELECT id, job_id, name, email, phone, cv_url, notes, stage, stage_notes, interview_rating, updated_by, created_at, updated_at
       FROM job_applicants WHERE id=? AND tenant_id=?`, [appId, req.tenantId]
    );
    await conn.commit(); transactionStarted = false;
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    logger.error('[hr/applicant/update]', e.message);
    hrError(res, e);
  } finally { conn.release(); }
});

// «لسه متقدّم — من غير طلب»: candidates still at «applied» whose website application is gone (UNHELD_APPLIED_SQL, lib/recruitmentLink.js).
// Deleting an application left them on no screen and with no delete (17 Dec 2026 live test); the interviews screen lists them here to look
// at and remove. Read-only; the delete below takes them.
router.get('/api/admin/hr/applicants/unheld', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT a.id, a.job_id, a.name, a.phone, a.email, a.specialty, a.applicant_type, a.branch, a.source, a.created_at, p.title AS job_title
         FROM job_applicants a
         LEFT JOIN job_postings p ON p.id=a.job_id AND p.tenant_id=a.tenant_id
        WHERE a.tenant_id=? AND ${UNHELD_APPLIED_SQL}
        ORDER BY a.created_at DESC LIMIT 200`,
      [req.tenantId]
    );
    res.json(rows);
  } catch (e) { hrError(res, e); }
});

// Delete applicant. A website candidate is part of the HR trail and stays — unless it is still at «applied» and its application is gone
// (nothing to keep: the «لسه متقدّم — من غير طلب» list above).
router.delete('/api/admin/hr/applicants/:appId', requireAuth, requireAdminOrStaff, requirePermission('manage_recruitment'), async (req, res) => {
  try {
    const [deleted] = await pool.query(
      `DELETE a FROM job_applicants a
        WHERE a.id=? AND a.tenant_id=? AND a.hired_staff_id IS NULL AND a.stage<>'hired'
          AND (a.source<>'website' OR (${UNHELD_APPLIED_SQL}))`,
      [req.params.appId, req.tenantId]
    );
    if (!deleted.affectedRows) {
      const [[row]] = await pool.query(
        'SELECT hired_staff_id,stage FROM job_applicants WHERE id=? AND tenant_id=? LIMIT 1',
        [req.params.appId, req.tenantId]
      );
      if (row) return res.status(409).json({ error: 'A website or hired applicant is part of the HR audit trail', code: 'APPLICANT_IMMUTABLE' });
      return res.status(404).json({ error: 'Applicant not found' });
    }
    res.json({ ok: true });
  } catch (e) { hrError(res, e); }
});

// ══════════════════════════════════════════════════════════════
// HR v14 — Onboarding
// ══════════════════════════════════════════════════════════════

// List templates
router.get('/api/admin/hr/onboarding/templates', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT t.*, COUNT(tk.id) AS task_count
      FROM onboarding_templates t LEFT JOIN onboarding_tasks tk ON tk.template_id=t.id AND tk.tenant_id=t.tenant_id
      WHERE t.tenant_id=?
      GROUP BY t.id ORDER BY t.name
    `, [req.tenantId]);
    res.json(rows);
  } catch (e) { hrError(res, e); }
});

// Create template
router.post('/api/admin/hr/onboarding/templates', requireAuth, requireAdminOrStaff, requirePermission('manage_onboarding'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const normalized = validateOnboardingTemplate(req.body);
    if (normalized.error) return res.status(400).json({ error: normalized.error });
    const id = uuidv4();
    await conn.beginTransaction(); transactionStarted = true;
    await conn.query(`INSERT INTO onboarding_templates (id, tenant_id, name, role, description) VALUES (?,?,?,?,?)`,
      [id, req.tenantId, normalized.name, normalized.role, normalized.description]);
    await writeAuditEvent({
      action: 'hr.onboarding_template.created', entityType: 'onboarding_template', entityId: id,
      metadata: { role: normalized.role }, req, db: conn,
    });
    const [[row]] = await conn.query(
      'SELECT id, name, role, description, created_at FROM onboarding_templates WHERE id=? AND tenant_id=?', [id, req.tenantId]
    );
    await conn.commit(); transactionStarted = false;
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    hrError(res, e);
  } finally { conn.release(); }
});

// Update template
router.put('/api/admin/hr/onboarding/templates/:tplId', requireAuth, requireAdminOrStaff, requirePermission('manage_onboarding'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const normalized = validateOnboardingTemplate(req.body);
    if (normalized.error) return res.status(400).json({ error: normalized.error });
    await conn.beginTransaction(); transactionStarted = true;
    const [updated] = await conn.query(`UPDATE onboarding_templates SET name=?, role=?, description=? WHERE id=? AND tenant_id=?`,
      [normalized.name, normalized.role, normalized.description, req.params.tplId, req.tenantId]);
    if (!updated.affectedRows) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Template not found' });
    }
    await writeAuditEvent({
      action: 'hr.onboarding_template.updated', entityType: 'onboarding_template', entityId: req.params.tplId,
      metadata: { role: normalized.role }, req, db: conn,
    });
    const [[row]] = await conn.query(
      'SELECT id, name, role, description, created_at FROM onboarding_templates WHERE id=? AND tenant_id=?',
      [req.params.tplId, req.tenantId]
    );
    await conn.commit(); transactionStarted = false;
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    hrError(res, e);
  } finally { conn.release(); }
});

// Delete template
router.delete('/api/admin/hr/onboarding/templates/:tplId', requireAuth, requireAdminOrStaff, requirePermission('manage_onboarding'), async (req, res) => {
  try {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[usage]] = await conn.query(
        'SELECT COUNT(*) count FROM employee_onboarding WHERE template_id=? AND tenant_id=?',
        [req.params.tplId, req.tenantId]
      );
      if (Number(usage.count) > 0) {
        await conn.rollback();
        return res.status(409).json({ error: 'Template is part of employee onboarding history', code: 'ONBOARDING_TEMPLATE_IN_USE' });
      }
      await conn.query('DELETE FROM onboarding_tasks WHERE template_id=? AND tenant_id=?', [req.params.tplId, req.tenantId]);
      const [deleted] = await conn.query('DELETE FROM onboarding_templates WHERE id=? AND tenant_id=?', [req.params.tplId, req.tenantId]);
      if (!deleted.affectedRows) {
        await conn.rollback();
        return res.status(404).json({ error: 'Template not found' });
      }
      await writeAuditEvent({
        action: 'hr.onboarding_template.deleted', entityType: 'onboarding_template', entityId: req.params.tplId,
        req, db: conn,
      });
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
    res.json({ ok: true });
  } catch (e) { hrError(res, e); }
});

// Get tasks for template
router.get('/api/admin/hr/onboarding/templates/:tplId/tasks', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, template_id, title, description, due_days, category, sort_order
       FROM onboarding_tasks WHERE template_id=? AND tenant_id=? ORDER BY sort_order, id`,
      [req.params.tplId, req.tenantId]
    );
    res.json(rows);
  } catch (e) { hrError(res, e); }
});

// Add task to template
router.post('/api/admin/hr/onboarding/templates/:tplId/tasks', requireAuth, requireAdminOrStaff, requirePermission('manage_onboarding'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const task = normalizeOnboardingTask(req.body);
    if (task.error) return res.status(400).json({ error: task.error });
    const id = uuidv4();
    await conn.beginTransaction(); transactionStarted = true;
    const [created] = await conn.query(
      `INSERT INTO onboarding_tasks (id, tenant_id, template_id, title, description, due_days, category, sort_order)
       SELECT ?,?,?,?,?,?,?,?
       WHERE EXISTS (SELECT 1 FROM onboarding_templates WHERE id=? AND tenant_id=?)`,
      [id, req.tenantId, req.params.tplId, task.title, task.description, task.dueDays, task.category,
        task.sortOrder, req.params.tplId, req.tenantId]
    );
    if (!created.affectedRows) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Template not found' });
    }
    await writeAuditEvent({
      action: 'hr.onboarding_template_task.created', entityType: 'onboarding_task', entityId: id,
      metadata: { template_id: req.params.tplId }, req, db: conn,
    });
    const [[row]] = await conn.query(
      'SELECT id, template_id, title, description, due_days, category, sort_order FROM onboarding_tasks WHERE id=? AND tenant_id=?',
      [id, req.tenantId]
    );
    await conn.commit(); transactionStarted = false;
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    hrError(res, e);
  } finally { conn.release(); }
});

// Update / delete task
router.put('/api/admin/hr/onboarding/tasks/:taskId', requireAuth, requireAdminOrStaff, requirePermission('manage_onboarding'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    const task = normalizeOnboardingTask(req.body);
    if (task.error) return res.status(400).json({ error: task.error });
    await conn.beginTransaction(); transactionStarted = true;
    const [updated] = await conn.query(
      `UPDATE onboarding_tasks SET title=?, description=?, due_days=?, category=?, sort_order=? WHERE id=? AND tenant_id=?`,
      [task.title, task.description, task.dueDays, task.category, task.sortOrder, req.params.taskId, req.tenantId]
    );
    if (!updated.affectedRows) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Task not found' });
    }
    await writeAuditEvent({
      action: 'hr.onboarding_template_task.updated', entityType: 'onboarding_task', entityId: req.params.taskId,
      req, db: conn,
    });
    const [[row]] = await conn.query(
      'SELECT id, template_id, title, description, due_days, category, sort_order FROM onboarding_tasks WHERE id=? AND tenant_id=?',
      [req.params.taskId, req.tenantId]
    );
    await conn.commit(); transactionStarted = false;
    res.json(row);
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    hrError(res, e);
  } finally { conn.release(); }
});

router.delete('/api/admin/hr/onboarding/tasks/:taskId', requireAuth, requireAdminOrStaff, requirePermission('manage_onboarding'), async (req, res) => {
  const conn = await pool.getConnection();
  let transactionStarted = false;
  try {
    await conn.beginTransaction(); transactionStarted = true;
    const [deleted] = await conn.query('DELETE FROM onboarding_tasks WHERE id=? AND tenant_id=?', [req.params.taskId, req.tenantId]);
    if (!deleted.affectedRows) {
      await conn.rollback(); transactionStarted = false;
      return res.status(404).json({ error: 'Task not found' });
    }
    await writeAuditEvent({
      action: 'hr.onboarding_template_task.deleted', entityType: 'onboarding_task', entityId: req.params.taskId,
      req, db: conn,
    });
    await conn.commit(); transactionStarted = false;
    res.json({ ok: true });
  } catch (e) {
    if (transactionStarted) await conn.rollback().catch(() => {});
    hrError(res, e);
  } finally { conn.release(); }
});

// List employees with onboarding status
router.get('/api/admin/hr/onboarding/employees', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT s.id, s.name, s.role, s.image, COALESCE(s.hire_date,DATE(s.joined_at)) AS hire_date,
        eo.id AS onboarding_id, eo.status AS onboarding_status, eo.started_at,
        COUNT(eoi.id) AS total_items,
        SUM(CASE WHEN eoi.completed_at IS NOT NULL THEN 1 ELSE 0 END) AS done_items,
        t.name AS template_name
      FROM staff s
      LEFT JOIN employee_onboarding eo ON eo.id=(
        SELECT current_onboarding.id
          FROM employee_onboarding current_onboarding
         WHERE current_onboarding.staff_id=s.id
           AND current_onboarding.tenant_id=s.tenant_id
           AND current_onboarding.status IN ('in_progress','completed')
         ORDER BY (current_onboarding.status='in_progress') DESC,current_onboarding.started_at DESC
         LIMIT 1
      )
      LEFT JOIN onboarding_templates t ON t.id=eo.template_id AND t.tenant_id=eo.tenant_id
      LEFT JOIN employee_onboarding_items eoi ON eoi.onboarding_id=eo.id AND eoi.tenant_id=eo.tenant_id
      WHERE s.is_active=1 AND s.tenant_id=? AND s.deleted_at IS NULL
      GROUP BY s.id, eo.id ORDER BY s.name
    `, [req.tenantId]);
    res.json(rows);
  } catch (e) { hrError(res, e); }
});

// Get onboarding items for an employee onboarding
router.get('/api/admin/hr/onboarding/:onboardingId/items', requireAuth, requireAdminOrStaff, requirePermission('view_hr'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT i.*, s.name AS completed_by_name
       FROM employee_onboarding_items i LEFT JOIN staff s ON s.id=i.completed_by AND s.tenant_id=i.tenant_id
       WHERE i.onboarding_id=? AND i.tenant_id=? ORDER BY i.sort_order, i.id`,
      [req.params.onboardingId, req.tenantId]
    );
    res.json(rows);
  } catch (e) { hrError(res, e); }
});

// Start onboarding for employee (from template or custom)
router.post('/api/admin/hr/onboarding/start', requireAuth, requireAdminOrStaff, requirePermission('manage_onboarding'), async (req, res) => {
  try {
    const { staff_id, template_id, tasks } = req.body; // tasks: [{title,category,due_days}]
    if (!staff_id) return res.status(400).json({ error: 'staff_id required' });
    const onboardingId = uuidv4();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[emp]] = await conn.query(
        'SELECT role,COALESCE(hire_date,DATE(joined_at)) hire_date FROM staff WHERE id=? AND tenant_id=? AND is_active=1 AND deleted_at IS NULL FOR UPDATE',
        [staff_id, req.tenantId]
      );
      if (!emp) {
        await conn.rollback();
        return res.status(404).json({ error: 'Employee not found' });
      }
      const hireDate = emp.hire_date ? new Date(emp.hire_date) : new Date();
      const [[active]] = await conn.query(
        `SELECT id FROM employee_onboarding
          WHERE tenant_id=? AND staff_id=? AND status='in_progress'
          LIMIT 1 FOR UPDATE`,
        [req.tenantId, staff_id]
      );
      if (active) {
        await conn.rollback();
        return res.status(409).json({ error: 'Employee already has active onboarding', code: 'ACTIVE_ONBOARDING_EXISTS', onboardingId: active.id });
      }

      let items = [];
      if (template_id) {
        const [[template]] = await conn.query(
          'SELECT id,role FROM onboarding_templates WHERE id=? AND tenant_id=?',
          [template_id, req.tenantId]
        );
        if (!template) {
          await conn.rollback();
          return res.status(404).json({ error: 'Template not found' });
        }
        if (template.role && String(template.role).toLowerCase() !== String(emp.role).toLowerCase()) {
          await conn.rollback();
          return res.status(409).json({ error: 'Template role does not match employee role', code: 'ONBOARDING_ROLE_MISMATCH' });
        }
        const [tplTasks] = await conn.query(
          `SELECT id, template_id, title, description, due_days, category, sort_order
             FROM onboarding_tasks WHERE template_id=? AND tenant_id=? ORDER BY sort_order`,
          [template_id, req.tenantId]
        );
        items = tplTasks;
      } else if (tasks && Array.isArray(tasks)) {
        items = tasks.slice(0, 100);
      }
      const normalizedItems = items.map(normalizeOnboardingTask);
      const invalidTask = normalizedItems.find(item => item.error);
      if (invalidTask) {
        await conn.rollback();
        return res.status(400).json({ error: invalidTask.error });
      }
      items = normalizedItems;
      if (!items.length) {
        await conn.rollback();
        return res.status(400).json({ error: 'Onboarding requires at least one task', code: 'ONBOARDING_TASK_REQUIRED' });
      }

      await conn.query(
        `INSERT INTO employee_onboarding (id, tenant_id, staff_id, template_id) VALUES (?,?,?,?)`,
        [onboardingId, req.tenantId, staff_id, template_id||null]
      );

      if (items.length > 0) {
        const onbInsertRows = items.map(() => '(?,?,?,?,?,?,?)');
        const onbInsertParams = items.flatMap(t => {
          const dueDate = new Date(hireDate);
          dueDate.setDate(dueDate.getDate() + t.dueDays);
          return [uuidv4(), req.tenantId, onboardingId, t.title, t.category, dueDate.toISOString().slice(0,10), t.sortOrder];
        });
        await conn.query(
          `INSERT INTO employee_onboarding_items (id, tenant_id, onboarding_id, task_title, category, due_date, sort_order) VALUES ${onbInsertRows.join(',')}`,
          onbInsertParams
        );
      }

      const [itemRows] = await conn.query(
        `SELECT id, onboarding_id, task_title, category, due_date, completed_at, completed_by, notes, sort_order
           FROM employee_onboarding_items WHERE onboarding_id=? AND tenant_id=? ORDER BY sort_order`,
        [onboardingId, req.tenantId]
      );
      await writeAuditEvent({
        action: 'hr.onboarding.started',
        entityType: 'employee_onboarding',
        entityId: onboardingId,
        metadata: { staff_id, template_id: template_id || null, task_count: itemRows.length },
        req,
        db: conn,
      });
      await conn.commit();
      res.json({ id: onboardingId, items: itemRows });
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } catch (e) { hrError(res, e); }
});

// Toggle onboarding item complete/incomplete
router.put('/api/admin/hr/onboarding/items/:itemId', requireAuth, requireAdminOrStaff, requirePermission('manage_onboarding'), async (req, res) => {
  try {
    const { done, notes } = req.body;
    const now = done ? new Date().toISOString().slice(0,19).replace('T',' ') : null;
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[existing]] = await conn.query(
        `SELECT i.id,i.onboarding_id,o.status onboarding_status
           FROM employee_onboarding_items i
           JOIN employee_onboarding o ON o.id=i.onboarding_id AND o.tenant_id=i.tenant_id
          WHERE i.id=? AND i.tenant_id=? LIMIT 1 FOR UPDATE`,
        [req.params.itemId, req.tenantId]
      );
      if (!existing) {
        await conn.rollback();
        return res.status(404).json({ error: 'Onboarding item not found' });
      }
      if (existing.onboarding_status === 'cancelled') {
        await conn.rollback();
        return res.status(409).json({ error: 'Cancelled onboarding is immutable', code: 'ONBOARDING_CANCELLED' });
      }
      const [updated] = await conn.query(
        `UPDATE employee_onboarding_items SET completed_at=?, completed_by=?, notes=COALESCE(?,notes) WHERE id=? AND tenant_id=?`,
        [now, done ? (req.staffRecord?.id||null) : null, notes||null, req.params.itemId, req.tenantId]
      );
      if (!updated.affectedRows) {
        await conn.rollback();
        return res.status(404).json({ error: 'Onboarding item not found' });
      }
      const [[item]] = await conn.query(
        'SELECT onboarding_id FROM employee_onboarding_items WHERE id=? AND tenant_id=? FOR UPDATE',
        [req.params.itemId, req.tenantId]
      );
      const [[cnt]] = await conn.query(
        `SELECT COUNT(*) AS total, SUM(CASE WHEN completed_at IS NOT NULL THEN 1 ELSE 0 END) AS done
           FROM employee_onboarding_items WHERE onboarding_id=? AND tenant_id=?`,
        [item.onboarding_id, req.tenantId]
      );
      if (Number(cnt.total) > 0 && Number(cnt.total) === Number(cnt.done)) {
        await conn.query(`UPDATE employee_onboarding SET status='completed', completed_at=NOW() WHERE id=? AND tenant_id=?`, [item.onboarding_id, req.tenantId]);
      } else {
        await conn.query(`UPDATE employee_onboarding SET status='in_progress', completed_at=NULL WHERE id=? AND tenant_id=?`, [item.onboarding_id, req.tenantId]);
      }
      const [[row]] = await conn.query(
        `SELECT id, onboarding_id, task_title, category, due_date, completed_at, completed_by, notes, sort_order
           FROM employee_onboarding_items WHERE id=? AND tenant_id=?`,
        [req.params.itemId, req.tenantId]
      );
      await writeAuditEvent({
        action: done ? 'hr.onboarding.task.completed' : 'hr.onboarding.task.reopened',
        entityType: 'employee_onboarding_item',
        entityId: req.params.itemId,
        metadata: { onboarding_id: existing.onboarding_id },
        req,
        db: conn,
      });
      await conn.commit();
      res.json(row);
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  } catch (e) { hrError(res, e); }
});

// ══════════════════════════════════════════════════════════════
// HR v14 — BI Reports
// ══════════════════════════════════════════════════════════════

module.exports = router;
