'use strict';
/**
 * One person, one application to one opening.
 *
 * «يمنع تكرار حتي تقديمات موظف» (the owner, 13 Dec 2026). The website form and the HR screen's «إضافة متقدم» both inserted a new
 * applicant every time, so a person who pressed «قدّم» three times, or once with 0100… and once with +20 100…, sat three times on
 * «جديد» and three times on the interviews screen.
 *
 * The same person is the same number however it is written (lib/phoneNumber.js identity, compared on the digits only) or the same
 * email in any case. The same opening is the same job posting and, for the website's talent pool, the same kind of work (a lecturer
 * and an administrative job both land on the pool). An application that was rejected does not block a new one: a person turned down
 * may apply again.
 */
const { spellingsOf } = require('./phoneDuplicates');

const ALREADY_APPLIED = 'ALREADY_APPLIED';
const ALREADY_APPLIED_MESSAGE = 'إنت قدّمت على الوظيفة دي قبل كده بنفس رقم التليفون أو الإيميل، وطلبك عندنا. هنتواصل معاك.';

function cleanEmail(email) {
  const text = String(email ?? '').trim().toLowerCase();
  return text || null;
}

/**
 * The applicant already on this opening for this person, or null. Run it inside the transaction that will insert, after
 * lockApplicant(), so two submissions at the same moment cannot both pass.
 */
async function existingApplicant(db, { tenantId, jobId, type = null, phone, email, exceptId = '' }) {
  const spellings = spellingsOf(phone);
  const mail = cleanEmail(email);
  if (!spellings.length && !mail) return null;
  const who = [];
  const params = [tenantId, jobId, exceptId || ''];
  if (spellings.length) { who.push("REGEXP_REPLACE(COALESCE(a.phone,''),'[^0-9]','') IN (?)"); params.push(spellings); }
  if (mail) { who.push('LOWER(TRIM(a.email)) = ?'); params.push(mail); }
  let sameKind = '';
  if (type) { sameKind = ' AND (a.applicant_type IS NULL OR a.applicant_type = ?)'; params.push(type); }
  const [rows] = await db.query(
    `SELECT a.id, a.name, a.stage, a.source_id
       FROM job_applicants a
       LEFT JOIN join_us_applications j ON j.tenant_id = a.tenant_id AND j.id = a.source_id
      WHERE a.tenant_id = ? AND a.job_id = ? AND a.id <> ?
        AND COALESCE(a.stage, 'applied') <> 'rejected' AND COALESCE(j.status, '') <> 'REJECTED'
        AND (${who.join(' OR ')})${sameKind}
      ORDER BY a.created_at ASC LIMIT 1`,
    params);
  return rows[0] || null;
}

/**
 * A lock on the person for the rest of the connection's work: the phone's identity, else the email. Released with releaseApplicant()
 * (a named lock outlives a transaction, so release it in finally).
 */
function lockName(tenantId, { phone, email }) {
  const [identity] = spellingsOf(phone);
  const key = identity || cleanEmail(email);
  return key ? `applicant:${tenantId}:${key}`.slice(0, 64) : null;
}
async function lockApplicant(db, tenantId, person) {
  const name = lockName(tenantId, person);
  if (!name) return null;
  const [[row]] = await db.query('SELECT GET_LOCK(?, 10) AS got', [name]);
  if (!row || Number(row.got) !== 1) throw Object.assign(new Error('applicant lock timeout'), { status: 503 });
  return name;
}
async function releaseApplicant(db, name) {
  if (name) await db.query('SELECT RELEASE_LOCK(?)', [name]).catch(() => {});
}

function alreadyApplied() {
  return Object.assign(new Error(ALREADY_APPLIED_MESSAGE), { status: 409, code: ALREADY_APPLIED });
}

module.exports = { existingApplicant, lockApplicant, releaseApplicant, alreadyApplied, cleanEmail, ALREADY_APPLIED, ALREADY_APPLIED_MESSAGE };
