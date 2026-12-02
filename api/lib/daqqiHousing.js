'use strict';

// «تسكين»: seating one client in one Dokki round.
//
// Seating is a roster change and writes one row — never the whole round posted
// back from whatever the caller last loaded, which deleted any client another desk
// had seated in between. Done in one place for the three ways it is asked for: the
// clients screen, the schedule, and a booking («حجز ودفع») that names the round.

const { branchIdForBranch } = require('./branches');
const { isBranchDisabled } = require('./enabledBranches');
const { writeAuditEvent } = require('./auditTrail');
const { ITEM_PAYMENT_SQL } = require('./agreedPrice');
const { paymentEgpSql } = require('./paymentEgp');

/**
 * «كل روند مسئول موظف رسيبشن … كل عملاء روند هيبقوا تبع نفس الرسيبشن» (9 Oct
 * 2026): the clients housed in a round are its reception's. `subscriberIds`
 * narrows it to some of them; without it, every client of the round.
 */
async function assignToRoundReception(conn, { tenantId, roundId, subscriberIds = null }) {
  const [[round]] = await conn.query(
    'SELECT reception_id, reception_name FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1', [roundId, tenantId]);
  if (!round?.reception_id) return 0;
  const only = Array.isArray(subscriberIds) && subscriberIds.length
    ? ` AND s.id IN (${subscriberIds.map(() => '?').join(',')})` : '';
  const [result] = await conn.query(
    `UPDATE subscribers s
       JOIN daqqi_attendees da ON da.subscriber_id=s.id AND da.tenant_id=s.tenant_id AND da.round_id=?
        SET s.assigned_cs_id=?, s.assigned_cs_name=?, s.updated_at=NOW()
      WHERE s.tenant_id=? AND s.deleted_at IS NULL AND (s.assigned_cs_id IS NULL OR s.assigned_cs_id<>?)${only}`,
    [roundId, round.reception_id, round.reception_name || null, tenantId, round.reception_id, ...(only ? subscriberIds : [])]);
  return result.affectedRows || 0;
}

/**
 * Why a client may not take a seat in a round, in Arabic, or null. 2 Dec 2026 live test: a client booked on another course, and an online client whose only
 * payment was rejected (0 paid), were both seated. A seat needs the round's course — the course itself, or a track holding it — with money behind it (paid,
 * waiting for review, or paid before the system) or an active enrolment; and the client's branch is the round's, unless that course was booked at the round's
 * branch. A client who is not there at all is left to the caller (no_subscriber / archived).
 */
async function seatRefusal(conn, { tenantId, round, subscriberId }) {
  const [[client]] = await conn.query('SELECT branch, deleted_at FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [subscriberId, tenantId]);
  if (!client || client.deleted_at) return null;
  const forCourse = `(x.course_id=? OR x.bundle_id IN (SELECT bc.bundle_id FROM bundle_courses bc WHERE bc.tenant_id=x.tenant_id AND bc.course_id=?))`;
  const [[money]] = await conn.query(
    `SELECT
       (SELECT COUNT(*) FROM payments x WHERE x.tenant_id=? AND x.subscriber_id=? AND x.deleted_at IS NULL AND LOWER(x.status) IN ('paid','pending','confirmed')
          AND x.amount>0 AND ${forCourse}) AS payments,
       (SELECT COUNT(*) FROM payments x WHERE x.tenant_id=? AND x.subscriber_id=? AND x.deleted_at IS NULL AND LOWER(x.status) IN ('paid','pending','confirmed')
          AND x.amount>0 AND ${forCourse} AND UPPER(COALESCE(x.branch,''))=?) AS at_branch,
       (SELECT COUNT(*) FROM enrollments x WHERE x.tenant_id=? AND x.subscriber_id=? AND x.status='active' AND ${forCourse}) AS enrolled`,
    [tenantId, subscriberId, round.course_id, round.course_id,
      tenantId, subscriberId, round.course_id, round.course_id, String(round.branch || 'DAQQI').toUpperCase(),
      tenantId, subscriberId, round.course_id, round.course_id]);
  let priorPaid = 0;
  if (!Number(money.payments) && !Number(money.enrolled)) {
    // Money paid before the system, on the course or on a track holding it (lib/itemMoney.js keeps it).
    const { moneyOf } = require('./itemMoney');
    const before = Object.entries((await moneyOf(conn, { tenantId, subscriberId })).priorPaid || {}).filter(([, amount]) => Number(amount) > 0);
    for (const [key, amount] of before) {
      if (key === String(round.course_id)) { priorPaid += Number(amount); continue; }
      if (!key.startsWith('bundle:')) continue;
      const [[inTrack]] = await conn.query('SELECT 1 AS ok FROM bundle_courses WHERE tenant_id=? AND bundle_id=? AND course_id=? LIMIT 1', [tenantId, key.slice(7), round.course_id]);
      if (inTrack) priorPaid += Number(amount);
    }
  }
  if (!Number(money.payments) && !Number(money.enrolled) && !(priorPaid > 0)) {
    const [[course]] = await conn.query('SELECT title FROM courses WHERE id=? AND tenant_id=? LIMIT 1', [round.course_id, tenantId]);
    return `العميل ده مش حاجز كورس الروند${course?.title ? ` «${course.title}»` : ''} أو دفعته اترفضت — سجّل له الحجز والدفعة الأول وبعدين سكّنه.`;
  }
  const roundBranch = String(round.branch || 'DAQQI').toUpperCase();
  const clientBranch = String(client.branch || '').toUpperCase();
  if (clientBranch && clientBranch !== roundBranch && !Number(money.at_branch)) {
    const { branchNameAr } = require('./branches');
    return `العميل ده تبع ${branchNameAr(clientBranch, clientBranch)} مش ${branchNameAr(roundBranch, roundBranch)} — الكورس لازم يتحجز على فرع الروند الأول.`;
  }
  return null;
}

/**
 * Seats a client who holds the round's course (seatRefusal above, 2 Dec 2026): a booking waiting for review is enough, the amount
 * is reviewed afterwards (25 Oct 2026); no booking at all, or a rejected one only, is not. `conn` is a connection already inside a transaction — the
 * round row is locked for the duration.
 *
 * @returns {Promise<{status: 'seated'|'already'|'no_round'|'archived'|'no_subscriber'|'refused', reason?: string, roundId?: string, code?: string, courseId?: string}>}
 */
async function seatSubscriberInRound(conn, { tenantId, roundId, subscriberId, req = null }) {
  const [[round]] = await conn.query(
    'SELECT id, course_id, code, branch FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE',
    [roundId, tenantId]
  );
  if (!round) return { status: 'no_round' };
  const seat = { roundId: round.id, code: round.code, courseId: round.course_id };

  const [[already]] = await conn.query(
    'SELECT subscriber_id FROM daqqi_attendees WHERE tenant_id=? AND round_id=? AND subscriber_id=? LIMIT 1 FOR UPDATE',
    [tenantId, round.id, subscriberId]
  );
  if (already) return { status: 'already', ...seat };

  const refusal = await seatRefusal(conn, { tenantId, round, subscriberId });
  if (refusal) return { status: 'refused', reason: refusal, ...seat };

  // The roster's phone is NOT NULL: a client with no number of their own is seated
  // all the same, with their other number or none. What they have already paid for
  // the round's course is the starting figure; the roster reads the live one.
  const [insert] = await conn.query(
    `INSERT INTO daqqi_attendees
       (round_id,subscriber_id,tenant_id,name,phone,booked_at,amount_paid,attended_lectures)
     SELECT ?,s.id,?,s.name,COALESCE(NULLIF(s.phone,''), NULLIF(s.whatsapp,''), ''),NOW(),
       COALESCE((
         SELECT SUM(${paymentEgpSql('p')}) FROM payments p
          WHERE p.tenant_id=s.tenant_id AND p.subscriber_id=s.id
            AND p.status='paid' AND p.deleted_at IS NULL AND ${ITEM_PAYMENT_SQL}
            AND (p.course_id=? OR EXISTS (
              SELECT 1 FROM bundle_courses bc
               WHERE bc.tenant_id=p.tenant_id AND bc.bundle_id=p.bundle_id AND bc.course_id=?
            ))
       ),0),0
     FROM subscribers s
    WHERE s.id=? AND s.tenant_id=? AND s.deleted_at IS NULL`,
    [round.id, tenantId, round.course_id, round.course_id, subscriberId, tenantId]
  );
  if (insert.affectedRows !== 1) {
    const [[known]] = await conn.query(
      'SELECT deleted_at FROM subscribers WHERE id=? AND tenant_id=? LIMIT 1', [subscriberId, tenantId]);
    return { status: known?.deleted_at ? 'archived' : 'no_subscriber', ...seat };
  }
  // A client housed in a round is a client of its branch — «عملاء الدقي» (and the
  // Tagamoa list) read the branch.
  const roundBranch = round.branch || 'DAQQI';
  // …unless that branch is switched off in الإعدادات: the seat stands, the client keeps the branch they have.
  if (!(await isBranchDisabled(roundBranch, tenantId, conn))) await conn.query(
    `UPDATE subscribers SET branch=?, branch_id=?, updated_at=NOW()
      WHERE id=? AND tenant_id=? AND (branch IS NULL OR branch<>?)`,
    [roundBranch, branchIdForBranch(roundBranch), subscriberId, tenantId, roundBranch]
  );
  await assignToRoundReception(conn, { tenantId, roundId: round.id, subscriberIds: [subscriberId] });
  await writeAuditEvent({
    action: 'DAQQI_ATTENDEE_BOOKED',
    entityType: 'DAQQI_ROUND',
    entityId: round.id,
    metadata: { subscriberId, courseId: round.course_id },
    req,
    db: conn,
  });
  return { status: 'seated', ...seat };
}

/** The same, in a transaction of its own — for a caller that has none open. */
async function seatInOwnTransaction(pool, args) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await seatSubscriberInRound(conn, args);
    if (result.status === 'seated') await conn.commit(); else await conn.rollback();
    return result;
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = { assignToRoundReception, seatSubscriberInRound, seatInOwnTransaction };
