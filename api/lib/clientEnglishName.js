'use strict';

const { cleanNameText } = require('./nameText');
const { isEnglish } = require('./certificateEnglish');

// «لما ادخل اسم العميل بالانجليزي مرة لازم يسمع في كل الشهادات وفي الحساب» (3 Nov 2026). The English name is the CLIENT's: subscribers.name_en. It used to be
// copied onto each certificate request (certificate_requests.name_en) and each institute certificate (course_completions.cert_name_en), filled only when blank, so
// a name corrected later stayed wrong on the copies. Now whoever types it sets it here, and every copy of that client follows; the reads prefer the client's
// (lib/certificateEnglish.js, lib/certificateVerification.js, routes/certificates.js).

/**
 * Sets the client's English name and makes every certificate of theirs carry it. Runs inside the caller's transaction.
 * source (25 Nov 2026, migration 451): who typed it — 'staff' (an employee, the default: every path here is a staff screen) or 'client'. A name the system made
 * (lib/englishNameAuto.js) is written there, not here; one typed here over it is the typist's.
 */
async function setClientEnglishName(db, { tenantId, subscriberId, nameEn, source = 'staff' }) {
  // The one gate for the client's English name (plan item 2.3): whichever screen sent it, it is saved without hidden marks, and a
  // text with Arabic in it or no Latin letter is refused here rather than printed on the client's certificates.
  const name = cleanNameText(nameEn);
  if (!subscriberId || !name) return false;
  if (!isEnglish(name)) {
    const error = new Error('الاسم بالإنجليزي لازم يكون حروف إنجليزي');
    error.statusCode = 400;
    error.code = 'NAME_EN_NOT_ENGLISH';
    throw error;
  }
  const who = source === 'client' ? 'client' : 'staff';
  await db.query('UPDATE subscribers SET name_en=?, name_en_source=?, name_en_auto=NULL WHERE id=? AND tenant_id=?', [name, who, subscriberId, tenantId]);
  await db.query('UPDATE certificate_requests SET name_en=?, name_en_source=? WHERE tenant_id=? AND subscriber_id=?', [name, who, tenantId, subscriberId]);
  // A name typed on one issued certificate is no longer a second spelling of the same person.
  await db.query('UPDATE course_completions SET cert_name_en=NULL WHERE tenant_id=? AND subscriber_id=? AND cert_name_en IS NOT NULL', [tenantId, subscriberId]);
  return true;
}

module.exports = { setClientEnglishName };
