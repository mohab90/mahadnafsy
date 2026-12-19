'use strict';

/**
 * One candidate, two rows: the website application (join_us_applications) and the applicant on the interviews screen (job_applicants). 2 Dec 2026, «النظام مترابط 100%»:
 * a decision or an edit made on one reaches the other. Turning an application down used to leave the person waiting on the interviews screen, and turning them down — or
 * correcting a number, or moving the appointment — there left the application as it was.
 */

/** The application was turned down or reopened: the applicant follows. A hired person is never touched. */
async function applicantFollowsApplication(db, { tenantId, applicantId, status, actorId = null }) {
  if (!applicantId) return;
  if (status === 'REJECTED') {
    await db.query(
      `UPDATE job_applicants SET rejected_from_interview=IF(stage IN ('interview','offer'),1,rejected_from_interview), decided_at=NOW(), decided_by=?, updated_by=?, stage='rejected'
        WHERE id=? AND tenant_id=? AND stage NOT IN ('hired','rejected')`, [actorId, actorId, applicantId, tenantId]);
  } else if (status !== 'ACCEPTED') {
    await db.query("UPDATE job_applicants SET rejected_from_interview=0, updated_by=?, stage='screening' WHERE id=? AND tenant_id=? AND stage='rejected'", [actorId, applicantId, tenantId]);
  }
}

/** The applicant was edited, moved or decided: the application they came from follows. */
async function applicationFollowsApplicant(db, { tenantId, applicantId }) {
  await db.query(
    `UPDATE join_us_applications j JOIN job_applicants a ON a.id=j.converted_applicant_id AND a.tenant_id=j.tenant_id
        SET j.name=a.name, j.email=COALESCE(NULLIF(a.email,''), j.email), j.phone=COALESCE(NULLIF(a.phone,''), j.phone), j.branch=COALESCE(NULLIF(a.branch,''), j.branch),
            j.interview_at=a.interview_at,
            j.status=CASE WHEN a.stage='rejected' THEN 'REJECTED' WHEN a.stage IN ('interview','offer','hired') THEN 'ACCEPTED'
                          WHEN a.stage='screening' AND j.status='REJECTED' THEN 'REVIEWED' ELSE j.status END
      WHERE a.id=? AND a.tenant_id=?`, [applicantId, tenantId]);
}

/**
 * A candidate nobody has worked and no application holds (17 Dec 2026 live test): every website application makes its candidate the moment it
 * arrives, at «applied»; deleting the application used to leave that candidate behind (source turned to 'manual'), on no screen and with no
 * delete. Such a candidate has no interview, grade or offer to keep. `a` is job_applicants.
 */
const UNHELD_APPLIED_SQL = `a.stage='applied' AND a.hired_staff_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM join_us_applications j WHERE j.tenant_id=a.tenant_id AND j.converted_applicant_id=a.id)`;

/**
 * The application of `applicantId` was deleted (delete it first: the link is a foreign key). A candidate still at «applied» goes with it;
 * one at interview, offer or later stays, unlinked, as a normally-sourced candidate (its interview history outlives the website form).
 * Returns whether the candidate was removed.
 */
async function removeOrUnlinkApplicant(db, { tenantId, applicantId, actorId = null }) {
  if (!applicantId) return false;
  const [removed] = await db.query(`DELETE a FROM job_applicants a WHERE a.id=? AND a.tenant_id=? AND ${UNHELD_APPLIED_SQL}`, [applicantId, tenantId]);
  if (removed && removed.affectedRows) return true;
  await db.query(
    "UPDATE job_applicants SET source='manual', source_id=NULL, updated_by=? WHERE id=? AND tenant_id=?",
    [actorId, applicantId, tenantId]
  );
  return false;
}

module.exports = { applicantFollowsApplication, applicationFollowsApplicant, removeOrUnlinkApplicant, UNHELD_APPLIED_SQL };
