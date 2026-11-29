'use strict';

// «إعادة»: a client takes a course they took before, again, at 50% off.
//
// «في زر حجز وادفع محتاجين نضيف بجانب جديد وقسط وتكملة زر اسمه إعادة، ودا بيخلي العميل يعيد
// نفس كورس واحده قبل كدا بخصم 50%» (14 Oct 2026). The price is the item's list price in the
// payment's currency, halved — read here from the catalogue, never from the caller — and it is
// ADDED to what the client agreed for that item, so the retake is chased by the collections
// list like any other remainder, and the lectures stay open (the client already holds them).
//
// 29 Nov 2026 («زر الاعاده مش بيفتح كل الكورسات والمسارات»): a whole track can be retaken too, and so can a
// course the client holds through a track — that course has no money of its own, so the first run is the track's.
//
// Two rules keep the books honest:
//   · the client must have taken the item (an enrolment, a completion, money paid for it, or a paid track holding the course);
//   · the first run must be paid up — a retake on an item with a remainder would bury it.

const { agreedPrice } = require('./agreedPrice');
const { resolveCatalogPrice } = require('./catalogPrice');

const RETAKE_PERCENT_OFF = 50;
const TOLERANCE = 1;

const refusal = (status, code, error) => ({ ok: false, status, code, error });

/** What was paid on one line (a course's own, or a track's) in this currency, and whether the line has any payment at all. */
async function lineMoney(db, { tenantId, subscriberId, courseId = null, bundleId = null, currency }) {
  const [[row]] = await db.query(
    `SELECT COALESCE(SUM(CASE WHEN status='paid' AND currency=? THEN amount ELSE 0 END), 0) AS paid, COUNT(*) AS rows_count FROM payments
      WHERE tenant_id=? AND subscriber_id=? AND course_id <=> ? AND bundle_id <=> ? AND deleted_at IS NULL AND payment_type IN ('COURSE','BUNDLE')`,
    [currency, tenantId, subscriberId, courseId, bundleId]);
  return { paid: Number(row?.paid) || 0, rows: Number(row?.rows_count) || 0 };
}

/**
 * @returns {Promise<{ok: true, half: number, expected: number, note: string} | {ok: false, status: number, code: string, error: string}>}
 */
async function planRetake(db, { tenantId, subscriberId, courseId = null, bundleId = null, currency = 'EGP', amount }) {
  if (!subscriberId || (!courseId && !bundleId)) return refusal(400, 'RETAKE_NEEDS_COURSE', 'اختار الكورس أو المسار اللي العميل هيعيده.');
  const own = await lineMoney(db, { tenantId, subscriberId, courseId, bundleId, currency });
  let taken = own.rows > 0;
  // The line whose first run must be paid up: the item's own, else (a course held through a track) the track's.
  let line = { courseId, bundleId, money: own };
  if (courseId) {
    const [[enrolled]] = await db.query(
      `SELECT 1 AS ok FROM enrollments WHERE tenant_id=? AND subscriber_id=? AND course_id=? AND status IN ('active','completed') LIMIT 1`,
      [tenantId, subscriberId, courseId]);
    // A finished course counts too: its certificate is issued, whether or not an enrolment row is left.
    const [[completed]] = await db.query(
      `SELECT 1 AS ok FROM course_completions WHERE tenant_id=? AND subscriber_id=? AND course_id=? AND status='active' LIMIT 1`,
      [tenantId, subscriberId, courseId]);
    taken = taken || Boolean(enrolled) || Boolean(completed);
    if (!own.rows) {
      const [[track]] = await db.query(
        `SELECT p.bundle_id FROM payments p
           JOIN bundle_courses bc ON bc.bundle_id = p.bundle_id AND bc.course_id = ?
          WHERE p.tenant_id=? AND p.subscriber_id=? AND p.deleted_at IS NULL AND p.status='paid' AND p.payment_type IN ('COURSE','BUNDLE')
          LIMIT 1`,
        [courseId, tenantId, subscriberId]);
      if (track?.bundle_id) {
        taken = true;
        line = { courseId: null, bundleId: track.bundle_id, money: await lineMoney(db, { tenantId, subscriberId, bundleId: track.bundle_id, currency }) };
      }
    }
  } else if (!taken) {
    // A track counts as taken when the client is enrolled in its courses, even with no payment row on the track itself.
    const [[enrolled]] = await db.query(
      `SELECT 1 AS ok FROM enrollments e JOIN bundle_courses bc ON bc.course_id = e.course_id AND bc.bundle_id = ?
        WHERE e.tenant_id=? AND e.subscriber_id=? AND e.status IN ('active','completed') LIMIT 1`,
      [bundleId, tenantId, subscriberId]);
    taken = Boolean(enrolled);
  }
  if (!taken) {
    return refusal(409, 'RETAKE_NOT_TAKEN', 'العميل ماخدش ده قبل كده — الإعادة للكورس أو المسار اللي خده بس. اختار «حجز جديد».');
  }
  const list = await resolveCatalogPrice(db, { type: bundleId ? 'bundle' : 'course', itemId: bundleId || courseId, currency, tenantId }).catch(() => null);
  const half = Math.round((Number(list) || 0) * (100 - RETAKE_PERCENT_OFF) / 100);
  if (!(half > 0)) return refusal(400, 'RETAKE_NO_PRICE', `${bundleId ? 'المسار' : 'الكورس'} ده مالوش سعر بالـ${currency} — حط سعره من صفحته الأول.`);
  // A line nobody paid into in this currency has nothing agreed in it either (the catalogue is not a debt the client took on).
  const lineAgreed = Number(await agreedPrice(db, { tenantId, subscriberId, courseId: line.courseId, bundleId: line.bundleId, currency }).catch(() => null)) || 0;
  const remaining = lineAgreed - line.money.paid;
  if (remaining > TOLERANCE) {
    return refusal(409, 'RETAKE_PREVIOUS_UNPAID', `العميل لسه عليه متبقي ${Math.round(remaining).toLocaleString('en-US')} ${currency} في ${line.bundleId ? 'المسار' : 'الكورس'} ده — اقفله الأول قبل الإعادة.`);
  }
  if (Number(amount) > half + TOLERANCE) {
    return refusal(400, 'RETAKE_AMOUNT_TOO_HIGH', `سعر الإعادة ${half.toLocaleString('en-US')} ${currency} (خصم ${RETAKE_PERCENT_OFF}%) — المبلغ أكبر منه.`);
  }
  // What the client now owes on the retaken item: what its own line was, and the retake on top. A course held through a track has no own line.
  const ownAgreed = line.courseId === courseId && line.bundleId === bundleId ? Math.max(lineAgreed, own.paid) : 0;
  return {
    ok: true,
    half,
    expected: ownAgreed + half,
    note: `إعادة ${bundleId ? 'مسار' : 'كورس'} بخصم ${RETAKE_PERCENT_OFF}% (سعر الإعادة ${half} ${currency})`,
  };
}

module.exports = { planRetake, RETAKE_PERCENT_OFF };
