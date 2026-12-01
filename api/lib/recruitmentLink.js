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

module.exports = { applicantFollowsApplication, applicationFollowsApplicant };
