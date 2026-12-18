'use strict';

// A client leaving a Dokki round (18 Dec 2026, the owner: «لما اجى امسح العميل من الرواند بيقولى ما ينفعش علشان العميل ليه حضور»). Taking off, moving and a
// refund all used to stop at the first attended lecture, so a client who sat one lecture in the wrong round could be neither removed nor moved, and a refunded
// one stayed seated. Now the seat goes, its record is kept in daqqi_round_departures (lectures sat, why, by whom), and the attendance marks stay on the round,
// so the round's reports still count what happened. One place for the three ways a client leaves.

const { uuidv4 } = require('./id');
const { activityIdentity } = require('./activityIdentity');

const KINDS = new Set(['REMOVED', 'MOVED', 'REFUNDED']);

/** Takes the client's seat off the round, keeping a record of it. Returns the seat that was there, or null when there was none. */
async function leaveRound(conn, { tenantId, roundId, subscriberId, kind = 'REMOVED', reason = null, actor = null, toRoundId = null }) {
  if (!KINDS.has(kind)) throw new Error(`Unknown departure kind ${kind}`);
  const [[seat]] = await conn.query(
    `SELECT name, phone, booked_at, amount_paid, attended_lectures FROM daqqi_attendees
      WHERE tenant_id=? AND round_id=? AND subscriber_id=? LIMIT 1 FOR UPDATE`,
    [tenantId, roundId, subscriberId]);
  if (!seat) return null;
  // Who: the person being served, by name (lib/activityIdentity.js); `actor` only outside a request.
  const who = activityIdentity(actor);
  const leftBy = who.actorName || who.actor || actor;
  await conn.query(
    `INSERT INTO daqqi_round_departures
       (id, tenant_id, round_id, subscriber_id, name, phone, booked_at, amount_paid, attended_lectures, kind, to_round_id, reason, left_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [uuidv4(), tenantId, roundId, subscriberId, seat.name, seat.phone || '', seat.booked_at || null, seat.amount_paid || 0,
      Number(seat.attended_lectures || 0), kind, toRoundId, reason ? String(reason).slice(0, 500) : null, leftBy ? String(leftBy).slice(0, 255) : null]);
  await conn.query('DELETE FROM daqqi_attendees WHERE tenant_id=? AND round_id=? AND subscriber_id=?', [tenantId, roundId, subscriberId]);
  return seat;
}

module.exports = { leaveRound };
