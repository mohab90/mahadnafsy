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

const { resolveCatalogPrice } = require('./catalogPrice');

const RETAKE_PERCENT_OFF = 50;
const TOLERANCE = 1;

const refusal = (status, code, error) => ({ ok: false, status, code, error });

/**
 * @returns {Promise<{ok: true, half: number, expected: number, note: string} | {ok: false, status: number, code: string, error: string}>}
 */
async function planRetake(db, { tenantId, subscriberId, courseId = null, bundleId = null, currency = 'EGP', amount }) {
  if (!subscriberId || (!courseId && !bundleId)) return refusal(400, 'RETAKE_NEEDS_COURSE', 'اختار الكورس أو المسار اللي العميل هيعيده.');
  // What the client holds and owes is lib/clientMoney.js — what the dialog draws its list from, so what it offers is what is taken here (29 Nov 2026, Hind Samy).
  const { clientMoney } = require('./clientMoney');
  const { loadMoneyCatalogue } = require('./clientMoneyItems');
  const items = (await clientMoney(db, { tenantId, subscriberId }))?.items || [];
  const key = bundleId ? `bundle:${bundleId}` : String(courseId);
  const own = items.find(item => item.item === key) || null;
  // A course with no line of its own may be held through a track: the first run is the track's.
  const { bundles } = await loadMoneyCatalogue(db, tenantId);
  const line = own || (courseId ? items.find(item => item.kind === 'track' && bundles.get(item.item.slice(7))?.courseIds.map(String).includes(key)) : null) || null;
  if (!line && !(await tookIt(db, { tenantId, subscriberId, courseId, bundleId }))) {
    return refusal(409, 'RETAKE_NOT_TAKEN', 'العميل ماخدش ده قبل كده — الإعادة للكورس أو المسار اللي خده بس. اختار «حجز جديد».');
  }
  const list = await resolveCatalogPrice(db, { type: bundleId ? 'bundle' : 'course', itemId: bundleId || courseId, currency, tenantId }).catch(() => null);
  const half = Math.round((Number(list) || 0) * (100 - RETAKE_PERCENT_OFF) / 100);
  if (!(half > 0)) return refusal(400, 'RETAKE_NO_PRICE', `${bundleId ? 'المسار' : 'الكورس'} ده مالوش سعر بالـ${currency} — حط سعره من صفحته الأول.`);
  if (line && line.remaining > TOLERANCE) {
    return refusal(409, 'RETAKE_PREVIOUS_UNPAID', `العميل لسه عليه متبقي ${Math.round(line.remaining).toLocaleString('en-US')} ${line.currency} في ${line.kind === 'track' ? 'المسار' : 'الكورس'} ده — اقفله الأول قبل الإعادة.`);
  }
  // More than the retake price is taken, as any payment above its price is (13 Dec 2026, the owner: «اقبلها وتبقي رصيد»): the price stays
  // the retake's, and what is over it is the client's balance when it is 200 EGP or more, a leftover when less (lib/smallLeftover.js).
  // It was refused (RETAKE_AMOUNT_TOO_HIGH), and the desk could not take the money the client handed over.
  void amount;
  // What the client now owes on the retaken item: its own line, and the retake on top. A course held through a track, or a line in another currency, starts at the retake.
  // A balance the client holds on the line (200 EGP or more over its price) stays theirs and goes toward the retake; it was folded into the price
  // (the line's paid, not its price, was the base), so a client 300 over on the course paid the retake's full half again. A leftover under 200 is
  // not a balance (lib/smallLeftover.js), so it stays in the base as before.
  const balance = Number(own?.credit) > 0 ? Number(own.credit) : 0;
  const before = own && own.currency === currency ? Math.max(own.agreed, own.paid + own.priorPaid - balance) : 0;
  return {
    ok: true,
    half,
    expected: before + half,
    note: `إعادة ${bundleId ? 'مسار' : 'كورس'} بخصم ${RETAKE_PERCENT_OFF}% (سعر الإعادة ${half} ${currency})`,
  };
}

/** Taken with no line left to show for it: an enrolment (whatever its state now), a certificate issued, or a seat in one of its rounds. */
async function tookIt(db, { tenantId, subscriberId, courseId, bundleId }) {
  const [[row]] = bundleId
    ? await db.query("SELECT 1 AS ok FROM enrollments WHERE tenant_id=? AND subscriber_id=? AND bundle_id=? AND status<>'cancelled' LIMIT 1", [tenantId, subscriberId, bundleId])
    : await db.query(
      `SELECT 1 AS ok FROM enrollments WHERE tenant_id=? AND subscriber_id=? AND course_id=? AND status<>'cancelled'
       UNION SELECT 1 FROM course_completions WHERE tenant_id=? AND subscriber_id=? AND course_id=? AND status='active'
       UNION SELECT 1 FROM daqqi_attendees a JOIN daqqi_rounds r ON r.id=a.round_id AND r.tenant_id=a.tenant_id WHERE a.tenant_id=? AND a.subscriber_id=? AND r.course_id=?
       LIMIT 1`, [tenantId, subscriberId, courseId, tenantId, subscriberId, courseId, tenantId, subscriberId, courseId]);
  return Boolean(row);
}

module.exports = { planRetake, RETAKE_PERCENT_OFF };
