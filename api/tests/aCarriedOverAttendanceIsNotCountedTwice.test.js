'use strict';
// 6 Dec 2026 review (B6): a client carried over from the old system at 3 attendances, marked at lecture 4, then at lecture 2 read 5 attendances of 5 lectures with
// lecture 2 counted twice: the rule that protects the carried count held only while the client had no marked event. The carried count — the count less the
// marked events — stands for the round's first lectures always.
const test = require('node:test');
const assert = require('node:assert/strict');

const stub = (rel, exports) => { const file = require.resolve(rel); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
stub('../lib/auditTrail', { writeAuditEvent: async () => {} });
stub('../lib/selfRating', { inviteToRate: async () => {} });
const { markRoundAttendance } = require('../lib/daqqiAttendanceMark');

function client({ attended, events }) {
  const state = { attended, events: [...events] };
  const conn = {
    query: async (sql, params) => {
      const flat = String(sql).replace(/\s+/g, ' ');
      if (/FROM daqqi_rounds/.test(flat)) return [[{ id: 'r', status: 'ACTIVE', current_lecture: 8, start_date: '2026-09-01', postponed_weeks_json: '[]' }]];
      if (/SELECT attended_lectures FROM daqqi_attendees/.test(flat)) return [[{ attended_lectures: state.attended }]];
      if (/FROM daqqi_attendance_events/.test(flat)) return [[{ total: state.events.length, this_session: state.events.filter(n => n === params[0]).length }]];
      if (/INSERT INTO daqqi_attendance_events/.test(flat)) { state.events.push(params[4]); return [{}]; }
      if (/SET attended_lectures=attended_lectures\+1/.test(flat)) { state.attended += 1; return [{}]; }
      return [[]];
    },
  };
  return { conn, state };
}
const mark = (conn, sessionNumber) => markRoundAttendance(conn, { tenantId: 't', roundId: 'r', subscriberId: 's', sessionNumber });

test('carried at 3: lecture 4 is marked, lecture 2 is already counted — before and after the first mark', async () => {
  const { conn, state } = client({ attended: 3, events: [] });
  await assert.rejects(mark(conn, 2), { code: 'ATTENDANCE_ALREADY_MARKED' }, 'before any event, as it always was');
  await mark(conn, 4);
  assert.equal(state.attended, 4);
  await assert.rejects(mark(conn, 2), { code: 'ATTENDANCE_ALREADY_MARKED' }, 'after the first event too');
  await assert.rejects(mark(conn, 4), { code: 'ATTENDANCE_ALREADY_MARKED' });
  await mark(conn, 5);
  assert.equal(state.attended, 5, 'five lectures, five attendances: 1–3 carried, 4 and 5 marked');
});

test('a client with no carried count may be marked for any lecture once, in any order', async () => {
  const { conn, state } = client({ attended: 0, events: [] });
  await mark(conn, 3); await mark(conn, 1);
  await assert.rejects(mark(conn, 3), { code: 'ATTENDANCE_ALREADY_MARKED' });
  assert.equal(state.attended, 2);
});
