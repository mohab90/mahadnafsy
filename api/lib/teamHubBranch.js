'use strict';

/**
 * «فريق وتقارير الدقي / التجمع» in the one shape of every department's page (lib/teamHub.js, 25 Nov 2026): the branch's rounds — how many run, the lectures held in the
 * period, the attendance and the course money their clients paid — and its team: the manager and reception staff with their calls, new clients, money recorded and the
 * rounds they run (daqqi_rounds.reception_id). The branch's expected/actual/late collection, rotation and certificates stay on /api/admin/dokki/reports, which the page
 * reads beside this.
 */
const { pool } = require('./db');
const { addDaysToDateOnly, cairoDayStartUtc, sqlCairoWall } = require('./dates');
const { buildBranchTeamReport, MONEY_EGP } = require('./teamReports');
const { salesPaymentSql } = require('./salesMoney');
const { roundHeldLectures } = require('./daqqiLecture');
const { PHYSICAL_BRANCHES } = require('./physicalBranches');
const { num, pct, previousRange, rank, kpi, daySeries, alertIf } = require('./teamHubKit');

const ymd = value => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10));

/**
 * The lectures a round held between from and to (Cairo days): what it had held by `to` less what it had held the day before `from` — and never fewer than the
 * sessions whose attendance was taken in the period: reception takes the attendance and seldom ticks the week held, so the page said «محاضرات اتعملت 1» in a week of
 * twenty rounds and «نسبة الحضور 800%» (6 Dec 2026, L4). A finished round counts the sessions marked in the period.
 */
function heldInPeriod(round, from, to, markedSessions = 0) {
  const status = String(round.status || '').toUpperCase();
  if (status === 'FINISHED' || status === 'CANCELLED') return markedSessions;
  const start = ymd(round.start_date);
  if (!start || start > to) return markedSessions;
  const scheduled = Math.max(0, roundHeldLectures(round, to) - (start <= addDaysToDateOnly(from, -1) ? roundHeldLectures(round, addDaysToDateOnly(from, -1)) : 0));
  return Math.max(scheduled, markedSessions);
}

async function roundFigures(db, { tenantId, branch, from, to }) {
  const startUtc = cairoDayStartUtc(from); const endUtc = cairoDayStartUtc(addDaysToDateOnly(to, 1)); const dayAfter = addDaysToDateOnly(to, 1);
  const [rounds] = await db.query(
    `SELECT r.id, r.code, r.status, r.start_date, r.postponed_weeks_json, r.held_weeks_json, r.current_lecture, r.reception_id, r.course_id,
            COALESCE(NULLIF(c.title_ar, ''), c.title, 'كورس') AS course
       FROM daqqi_rounds r LEFT JOIN courses c ON c.id = r.course_id AND c.tenant_id = r.tenant_id
      WHERE r.tenant_id = ? AND r.branch = ? AND (r.status NOT IN ('FINISHED','CANCELLED')
            OR EXISTS (SELECT 1 FROM daqqi_attendance_events e WHERE e.tenant_id = r.tenant_id AND e.round_id = r.id AND e.marked_at >= ? AND e.marked_at < ?))`,
    [tenantId, branch, startUtc, endUtc]);
  if (!rounds.length) return { rounds: [], line: [] };
  const ids = rounds.map(round => round.id); const marks = ids.map(() => '?').join(',');
  const [[people], [present], [money], [line]] = await Promise.all([
    db.query(
      `SELECT a.round_id, COUNT(*) AS n FROM daqqi_attendees a JOIN subscribers s ON s.id = a.subscriber_id AND s.tenant_id = a.tenant_id AND s.deleted_at IS NULL
        WHERE a.tenant_id = ? AND a.round_id IN (${marks}) GROUP BY a.round_id`, [tenantId, ...ids]),
    db.query(
      // the sessions with anyone marked present, and of the round's own clients (the ones the expectation counts) who came to which: the rate stays within 100%
      `SELECT e.round_id, COUNT(DISTINCT CASE WHEN a.subscriber_id IS NOT NULL THEN CONCAT(e.subscriber_id, '#', e.session_number) END) AS came, COUNT(DISTINCT e.session_number) AS sessions
         FROM daqqi_attendance_events e
         LEFT JOIN daqqi_attendees a ON a.tenant_id = e.tenant_id AND a.round_id = e.round_id AND a.subscriber_id = e.subscriber_id
              AND EXISTS (SELECT 1 FROM subscribers s WHERE s.id = a.subscriber_id AND s.tenant_id = a.tenant_id AND s.deleted_at IS NULL)
        WHERE e.tenant_id = ? AND e.round_id IN (${marks}) AND e.status = 'PRESENT' AND e.marked_at >= ? AND e.marked_at < ? GROUP BY e.round_id`,
      [tenantId, ...ids, startUtc, endUtc]),
    // The course money the round's clients paid in the period (a certificate is the branch's own money, counted on the reports page).
    db.query(
      `SELECT a.round_id, SUM(${MONEY_EGP}) AS egp FROM daqqi_attendees a
         JOIN daqqi_rounds r ON r.id = a.round_id AND r.tenant_id = a.tenant_id
         JOIN payments p ON p.subscriber_id = a.subscriber_id AND p.tenant_id = a.tenant_id AND p.course_id = r.course_id
        WHERE a.tenant_id = ? AND a.round_id IN (${marks}) AND p.deleted_at IS NULL AND (p.status IS NULL OR p.status = 'paid')
          AND ${salesPaymentSql('p')} AND p.date >= ? AND p.date < ?
        GROUP BY a.round_id`, [tenantId, ...ids, from, dayAfter]),
    db.query(
      `SELECT DATE_FORMAT(${sqlCairoWall('marked_at')}, '%Y-%m-%d') AS k, COUNT(DISTINCT subscriber_id, session_number) AS v
         FROM daqqi_attendance_events WHERE tenant_id = ? AND round_id IN (${marks}) AND status = 'PRESENT' AND marked_at >= ? AND marked_at < ? GROUP BY k`,
      [tenantId, ...ids, startUtc, endUtc]),
  ]);
  const by = rows => new Map(rows.map(row => [String(row.round_id), row]));
  const peopleBy = by(people); const presentBy = by(present); const moneyBy = by(money);
  return {
    line,
    rounds: rounds.map(round => {
      const seen = presentBy.get(String(round.id)) || {};
      const clients = num(peopleBy.get(String(round.id))?.n);
      const held = heldInPeriod(round, from, to, num(seen.sessions));
      const came = num(seen.came);
      return {
        id: round.id, code: round.code, course: round.course, status: round.status, receptionId: round.reception_id ? String(round.reception_id) : null,
        clients, held, came, expected: clients * held, attendance: pct(came, clients * held), collectedEgp: Math.round(num(moneyBy.get(String(round.id))?.egp)),
      };
    }),
  };
}

async function branchHub({ tenantId, from, to, today, branch = 'DAQQI' }) {
  const def = PHYSICAL_BRANCHES[branch] || PHYSICAL_BRANCHES.DAQQI;
  const previous = previousRange(from, to);
  // No second branch report for the period before: its leads count reads the whole leads table by hand-over date (seconds at production size), and the page asked it
  // once before this one; the branch's money against the period before is the reports page's (/api/admin/dokki/reports).
  const [current, figures] = await Promise.all([
    buildBranchTeamReport({ tenantId, from, to, today, branch: def.key }),
    roundFigures(pool, { tenantId, branch: def.key, from, to }),
  ]);
  const roundsOf = id => figures.rounds.filter(round => round.receptionId === String(id));
  const rows = current.rows.map(row => {
    const own = roundsOf(row.id);
    const came = own.reduce((sum, round) => sum + round.came, 0); const expected = own.reduce((sum, round) => sum + round.expected, 0);
    return {
      id: row.id, name: row.name, drill: false,
      rounds: own.length, lecturesHeld: own.reduce((sum, round) => sum + round.held, 0), attendance: pct(came, expected),
      calls: row.calls, whatsapp: row.whatsapp, newClients: row.newClients, payments: row.payments, moneyEgp: row.moneyEgp,
      leadsReceived: row.leadsReceived, leadsConverted: row.leadsConverted,
    };
  });
  rank(rows, 'moneyEgp');
  const all = figures.rounds;
  const held = all.reduce((sum, round) => sum + round.held, 0);
  const came = all.reduce((sum, round) => sum + round.came, 0); const expected = all.reduce((sum, round) => sum + round.expected, 0);
  const roundsMoney = all.reduce((sum, round) => sum + round.collectedEgp, 0);
  const weak = all.filter(round => round.attendance !== null && round.attendance < 50);
  const t = current.totals;
  return {
    kpis: [
      kpi('rounds', 'روندات شغالة', t.activeRounds, 'int', { sub: `${all.length} روند اشتغل في الفترة` }),
      kpi('held', 'محاضرات اتعملت', held, 'int', { tone: 'indigo' }),
      kpi('attendance', 'نسبة الحضور', pct(came, expected), 'pct', { sub: `${came} حضور من ${expected} متوقع`, tone: 'emerald' }),
      kpi('roundsMoney', 'اتحصّل من عملاء الروندات', roundsMoney, 'egp', { tone: 'emerald', sub: 'فلوس الكورسات بس' }),
      kpi('newClients', 'عملاء جدد', t.newClients, 'int', { sub: `من ${t.allClients} عميل في الفرع` }),
      kpi('money', `دخل فرع ${def.label}`, t.moneyEgp, 'egp', { sub: `${t.payments} دفعة` }),
    ],
    columns: [
      { key: 'rounds', label: 'روندات مسئول عنها', format: 'int' }, { key: 'lecturesHeld', label: 'محاضرات اتعملت', format: 'int' }, { key: 'attendance', label: 'نسبة الحضور', format: 'pct' },
      { key: 'newClients', label: 'عملاء جدد سجلهم', format: 'int' }, { key: 'payments', label: 'دفعات سجلها', format: 'int' },
      { key: 'moneyEgp', label: 'فلوس سجلها', format: 'egp' }, { key: 'calls', label: 'مكالمات', format: 'int' }, { key: 'whatsapp', label: 'واتساب', format: 'int' },
      { key: 'leadsReceived', label: 'ليدز استلمها', format: 'int' }, { key: 'leadsConverted', label: 'اتحولوا', format: 'int' },
    ],
    rows,
    podiumKey: 'moneyEgp',
    alerts: [
      ...alertIf(weak.length, { key: 'weak', tone: 'amber', text: `${weak.length} روند حضورهم أقل من النص` }),
    ],
    series: { label: 'الحضور يوم بيوم', format: 'int', ...daySeries(from, to, figures.line) },
    breakdowns: [
      { key: 'rounds', title: 'الروندات: المحاضرات اللي اتعملت في الفترة', format: 'int', rows: [...all].sort((a, c) => c.held - a.held || c.collectedEgp - a.collectedEgp).slice(0, 12)
        .map(round => ({ label: `${round.code} — ${round.course}`, value: round.held, sub: `· حضور ${round.attendance ?? '—'}% · ${round.clients} عميل · ${round.collectedEgp.toLocaleString('en-US')} ج` })) },
    ],
    note: `«محاضرات اتعملت» من مواعيد الروند وتأجيلاته، أو الجلسات اللي اتسجل فيها حضور في الفترة لو أكتر. نسبة الحضور = الحضور المتسجل ÷ (عملاء الروند × المحاضرات اللي اتعملت). روندات الموظف = الروندات اللي هو الريسبشن بتاعها. المكالمات والواتساب من «سجل التواصل».`,
    previous,
  };
}

module.exports = { branchHub, heldInPeriod };
