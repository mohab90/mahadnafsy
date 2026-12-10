'use strict';

// «حسابات المحاضرين» (محاسبة الدقي, 14 Nov 2026): for a branch and a month, every lecturer who teaches there — each lecture delivered with its date, course and round, hours, the
// basis and rate it was paid by, the fee and its status; the retention («تدوير») lines and their total; the lecturer's totals; and a warning for what would otherwise be a silently
// empty month: no staff account, no rate (or one still waiting for its second approver), a rate that does not pay by the lecture, a held week that produced no fee.
// Read-only. The figures are the instructor_fees rows the HR panel reads (routes/hr/compensation.js «أجور المحاضرين»): the same table, the same rule for what counts
// (rejected fees count for nothing; approved, in a payroll run and paid are the approved total).

const { FEES_FROM_DATES_SINCE, heldSessions, instructorStaffId, lectureFeeProblem, parseWeeks } = require('./instructorPay');
const { cairoToday } = require('./dates');

const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
const dayText = value => String(value instanceof Date ? value.toISOString() : value || '').slice(0, 10);
const monthKey = (year, month) => `${year}-${String(month).padStart(2, '0')}`;

const PROBLEM_TEXT = {
  no_staff: 'المحاضر ده مالوش حساب موظف في النظام — محاضراته مش بتتحسب لحد ما يتربط بحساب',
  no_rate: 'مفيش سعر متسجل للمحاضر ده — محاضراته مش بتتحسب',
  rate_pending: 'سعر المحاضر مستني الاعتماد من حد تاني — محاضراته مش بتتحسب لحد ما يتعتمد',
  revenue_share: 'المحاضر على نسبة من الإيراد ومفيش سعر ساعة للتدريب في الفرع — المحاضرة مش بتتحسب بالمحاضرة أو بالساعة',
  zero_rate: 'سعر المحاضرة أو الساعة صفر — محاضراته مش بتتحسب',
};

function basisOfFee(fee) {
  if (fee.fee_type === 'retention') return { label: 'مكافأة تدوير', rate: null };
  if (fee.fee_type === 'consultation') return { label: 'استشارة', rate: Number(fee.rate_per_hour) || Number(fee.fixed_amount) || null };
  if (fee.source_payment_id) return { label: 'نسبة من دفعة', rate: null };
  if (Number(fee.rate_per_hour) > 0) return { label: 'بالساعة', rate: Number(fee.rate_per_hour) };
  if (Number(fee.fixed_amount) > 0) return { label: fee.fee_type === 'lecture' ? 'بالمحاضرة' : 'مبلغ ثابت', rate: Number(fee.fixed_amount) };
  return { label: '—', rate: null };
}

/**
 * Retention the rates would give for the month that nobody has recorded: a client who studied with the lecturer before and paid for another of their courses in the month.
 * Shown as a proposal («مقترح») while the system does not write the bonus by itself (lib/paymentCompensation.js), so HR can type it from the screen's own figures.
 */
async function retentionProposals(db, { tenantId, year, month, rates }) {
  const withBonus = [...rates.values()].filter(rate => rate.retention_bonus_type && Number(rate.retention_bonus_value) > 0);
  if (!withBonus.length) return [];
  const from = `${monthKey(year, month)}-01`;
  const [rows] = await db.query(
    `SELECT p.id AS payment_id, p.subscriber_id, sub.name AS subscriber_name, p.course_id, c.title AS course_title, c.instructor_id AS staff_id,
            p.amount_egp, p.date
       FROM payments p
       JOIN courses c ON c.id = p.course_id AND c.tenant_id = p.tenant_id
       LEFT JOIN subscribers sub ON sub.id = p.subscriber_id AND sub.tenant_id = p.tenant_id
      WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND p.amount > 0 AND p.date >= ? AND p.date < ? + INTERVAL 1 MONTH
        AND c.instructor_id IN (?)
        AND EXISTS (SELECT 1 FROM courses o WHERE o.tenant_id = c.tenant_id AND o.instructor_id = c.instructor_id AND o.id <> c.id
                      AND (EXISTS (SELECT 1 FROM payments q WHERE q.tenant_id = o.tenant_id AND q.subscriber_id = p.subscriber_id AND q.course_id = o.id
                                    AND q.status = 'paid' AND q.deleted_at IS NULL AND q.amount > 0 AND q.id <> p.id AND q.date < p.date)
                        OR EXISTS (SELECT 1 FROM enrollments e WHERE e.tenant_id = o.tenant_id AND e.subscriber_id = p.subscriber_id AND e.course_id = o.id)))
        AND NOT EXISTS (SELECT 1 FROM instructor_fees f WHERE f.tenant_id = p.tenant_id AND f.source_key = CONCAT('retention:', p.subscriber_id, ':', p.course_id))
      ORDER BY p.date`, [tenantId, from, from, withBonus.map(rate => rate.staff_id)]);
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const key = `${row.subscriber_id}:${row.course_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rate = rates.get(row.staff_id);
    const value = Number(rate.retention_bonus_value);
    const amount = rate.retention_bonus_type === 'percentage' ? round2(Number(row.amount_egp) * Math.min(100, value) / 100) : round2(value);
    if (amount > 0) out.push({ staffId: row.staff_id, paymentId: row.payment_id, subscriberId: row.subscriber_id, courseId: row.course_id, date: dayText(row.date), subscriberName: row.subscriber_name || '', courseTitle: row.course_title || '', amount, currency: rate.currency || 'EGP' });
  }
  return out;
}

/**
 * @returns {Promise<{ year, month, branch, lecturers: object[], totals: object, automaticRetention: boolean }>}
 */
async function lecturerAccounts(db, { tenantId, year, month, branch, automaticRetention = false, today = cairoToday() }) {
  const prefix = monthKey(year, month);
  const [rounds] = await db.query(
    `SELECT r.id, r.code, r.course_id, c.title AS course_title, r.instructor_id, r.instructor_name, r.day_of_week, r.start_date, r.postponed_weeks_json, r.held_weeks_json, r.current_lecture, r.status
       FROM daqqi_rounds r LEFT JOIN courses c ON c.id = r.course_id AND c.tenant_id = r.tenant_id
      WHERE r.tenant_id = ? AND r.branch = ? AND (r.status IN ('ACTIVE', 'FINISHED') OR (r.status = 'NEW' AND r.start_date <= ?))`, [tenantId, branch, today]);

  // The lectures held in this month (25 Nov 2026): every session up to today that was not postponed, as the schedule counts them (lib/instructorPay.js heldSessions) —
  // not only the weeks someone pressed ✓ for.
  const held = [];
  const staffOf = new Map();
  for (const round of rounds) {
    // Before FEES_FROM_DATES_SINCE a lecture was paid when its week was pressed ✓ (filed under the week's key), and those months stay as they were settled.
    const sessions = [
      ...parseWeeks(round.held_weeks_json).filter(week => week < FEES_FROM_DATES_SINCE).map(week => ({ week, date: week })),
      ...heldSessions(round, today).filter(session => session.date >= FEES_FROM_DATES_SINCE),
    ];
    for (const { week, date } of sessions) {
      if (date.slice(0, 7) !== prefix) continue;
      if (!staffOf.has(round.instructor_id || `name:${round.instructor_name}`)) staffOf.set(round.instructor_id || `name:${round.instructor_name}`, await instructorStaffId(db, { tenantId, instructorId: round.instructor_id }));
      held.push({ round, week, date, staffId: staffOf.get(round.instructor_id || `name:${round.instructor_name}`) });
    }
  }
  const roundIds = rounds.map(round => round.id);
  // Every fee of the month for these rounds' lecturers (all kinds: what the HR panel shows for them), and the fee of each held lecture by its source key.
  const branchStaff = new Set(held.map(entry => entry.staffId).filter(Boolean));
  if (roundIds.length) {
    const [roundFees] = await db.query('SELECT DISTINCT staff_id FROM instructor_fees WHERE tenant_id = ? AND daqqi_round_id IN (?) AND period_year = ? AND period_month = ?', [tenantId, roundIds, year, month]);
    for (const row of roundFees) branchStaff.add(row.staff_id);
  }
  const staffIds = [...branchStaff];
  const [fees] = staffIds.length ? await db.query(
    `SELECT f.id, f.staff_id, f.fee_type, f.status, f.total_amount, f.currency, f.hours, f.rate_per_hour, f.fixed_amount, f.source_payment_id, f.source_key, f.lecture_date, f.note,
            f.course_id, c.title AS course_title, f.daqqi_round_id, r.code AS round_code, f.subscriber_id, sub.name AS subscriber_name
       FROM instructor_fees f
       LEFT JOIN courses c ON c.id = f.course_id AND c.tenant_id = f.tenant_id
       LEFT JOIN daqqi_rounds r ON r.id = f.daqqi_round_id AND r.tenant_id = f.tenant_id
       LEFT JOIN subscribers sub ON sub.id = f.subscriber_id AND sub.tenant_id = f.tenant_id
      WHERE f.tenant_id = ? AND f.staff_id IN (?) AND f.period_year = ? AND f.period_month = ?
      ORDER BY f.lecture_date, f.created_at`, [tenantId, staffIds, year, month]) : [[]];
  const [people] = staffIds.length ? await db.query('SELECT id, name, role FROM staff WHERE tenant_id = ? AND id IN (?)', [tenantId, staffIds]) : [[]];
  const [rateRows] = staffIds.length ? await db.query(
    `SELECT staff_id, pay_basis, lecture_rate, lecture_rate_per_hour, training_rate_per_hour, lecture_hours, revenue_share_pct, retention_bonus_type, retention_bonus_value, currency
       FROM instructor_rates WHERE tenant_id = ? AND staff_id IN (?)`, [tenantId, staffIds]) : [[]];
  const rates = new Map(rateRows.map(rate => [rate.staff_id, rate]));
  const [pending] = staffIds.length ? await db.query("SELECT DISTINCT staff_id FROM instructor_rate_change_requests WHERE tenant_id = ? AND staff_id IN (?) AND status = 'PENDING'", [tenantId, staffIds]) : [[]];
  const rateWaiting = new Set(pending.map(row => row.staff_id));
  const proposals = await retentionProposals(db, { tenantId, year, month, rates });
  const feeBySource = new Map(fees.filter(fee => fee.source_key).map(fee => [fee.source_key, fee]));

  // «نسبة التدوير» (16 Nov 2026, the owner): of the clients in a lecturer's rounds, the share who also paid for another course. Every round of the branch the lecturer teaches counts, not only the month's.
  const rotationOf = new Map();
  if (roundIds.length) {
    const [seated] = await db.query(
      `SELECT a.subscriber_id, r.id AS round_id, r.instructor_id, r.instructor_name,
              EXISTS (SELECT 1 FROM payments q WHERE q.tenant_id = a.tenant_id AND q.subscriber_id = a.subscriber_id AND q.course_id IS NOT NULL AND q.course_id <> r.course_id
                        AND q.status = 'paid' AND q.deleted_at IS NULL AND q.amount > 0 AND COALESCE(q.payment_type, '') IN ('', 'COURSE')) AS rotated
         FROM daqqi_attendees a JOIN daqqi_rounds r ON r.id = a.round_id AND r.tenant_id = a.tenant_id
        WHERE a.tenant_id = ? AND a.round_id IN (?) AND a.subscriber_id IS NOT NULL`, [tenantId, roundIds]);
    for (const row of seated) {
      const staffId = staffOf.get(row.instructor_id || `name:${row.instructor_name}`) || (row.instructor_id ? await instructorStaffId(db, { tenantId, instructorId: row.instructor_id, instructorName: row.instructor_name }) : null);
      if (!staffId) continue;
      const entry = rotationOf.get(staffId) || { clients: new Set(), rotated: new Set() };
      entry.clients.add(row.subscriber_id);
      if (Number(row.rotated)) entry.rotated.add(row.subscriber_id);
      rotationOf.set(staffId, entry);
    }
  }
  const rotationFor = staffId => {
    const entry = rotationOf.get(staffId);
    const clients = entry ? entry.clients.size : 0;
    const rotated = entry ? entry.rotated.size : 0;
    return { clients, rotated, ratePercent: clients ? Math.round((rotated / clients) * 1000) / 10 : 0 };
  };

  const lecturers = [];
  const feeLine = fee => {
    const basis = basisOfFee(fee);
    return {
      id: fee.id, type: fee.fee_type, date: dayText(fee.lecture_date), courseTitle: fee.course_title || '', roundCode: fee.round_code || '', hours: fee.hours === null ? null : Number(fee.hours),
      basis: basis.label, rate: basis.rate, fee: round2(fee.total_amount), currency: fee.currency, status: fee.status, subscriberName: fee.subscriber_name || '', note: fee.note || '',
    };
  };
  for (const person of people) {
    const mine = fees.filter(fee => fee.staff_id === person.id);
    const live = mine.filter(fee => fee.status !== 'rejected');
    const sum = list => round2(list.reduce((total, fee) => total + Number(fee.total_amount || 0), 0));
    const rate = rates.get(person.id) || null;
    const heldMine = held.filter(entry => entry.staffId === person.id);
    const missing = heldMine.filter(entry => !feeBySource.has(`daqqi:${entry.round.id}:${entry.week}`)).map(entry => ({
      roundCode: entry.round.code, courseTitle: entry.round.course_title || '', week: entry.week, date: entry.date,
    }));
    const warnings = [];
    const problem = lectureFeeProblem(rate, 'branch');
    if (heldMine.length && problem) warnings.push({ code: !rate && rateWaiting.has(person.id) ? 'rate_pending' : problem, text: PROBLEM_TEXT[!rate && rateWaiting.has(person.id) ? 'rate_pending' : problem] });
    if (missing.length) warnings.push({ code: 'held_without_fee', text: `${missing.length} محاضرة اتعلّمت اتعقدت من غير ما يتسجل لها أجر${problem ? ' (السبب فوق)' : ' — شغّل أداة الاسترجاع أو سجّلها يدوي'}` });
    const retentionLines = live.filter(fee => fee.fee_type === 'retention').map(feeLine);
    const retentionProposed = proposals.filter(proposal => proposal.staffId === person.id);
    if (rate?.retention_bonus_type && !automaticRetention) {
      warnings.push({ code: 'retention_manual', text: 'مكافأة التدوير بتتسجل يدوي (قرار 4 نوفمبر) — اللي ظاهر «مقترح» محسوب من نسبة المحاضر ومش متسجل لسه' });
    }
    lecturers.push({
      staffId: person.id, name: person.name, role: person.role, rotation: rotationFor(person.id),
      rate: rate ? {
        basis: rate.pay_basis, lectureRate: Number(rate.lecture_rate) || null, perHour: Number(rate.lecture_rate_per_hour) || null, lectureHours: Number(rate.lecture_hours) || null, trainingPerHour: Number(rate.training_rate_per_hour) || null,
        revenueSharePct: Number(rate.revenue_share_pct) || null, retentionType: rate.retention_bonus_type || null, retentionValue: Number(rate.retention_bonus_value) || null, currency: rate.currency || 'EGP',
      } : null,
      lectures: mine.filter(fee => fee.fee_type !== 'retention').map(feeLine),
      retention: retentionLines,
      retentionProposed: retentionProposed.map(({ staffId, ...line }) => line),
      missing,
      warnings,
      totals: {
        lectures: sum(live.filter(fee => fee.fee_type !== 'retention')), retention: sum(live.filter(fee => fee.fee_type === 'retention')), total: sum(live),
        approved: sum(live.filter(fee => ['approved', 'included_in_payroll', 'paid'].includes(fee.status))), pending: sum(live.filter(fee => fee.status === 'pending')),
        paid: sum(live.filter(fee => fee.status === 'paid')), retentionProposed: round2(retentionProposed.reduce((total, line) => total + line.amount, 0)),
        hours: round2(live.reduce((total, fee) => total + Number(fee.hours || 0), 0)),
      },
    });
  }
  // A round whose instructor has no staff account: no fee can ever be recorded for it, and nothing above names it.
  const orphans = held.filter(entry => !entry.staffId);
  for (const [name, entries] of new Map(orphans.map(entry => [entry.round.instructor_name || '—', orphans.filter(other => (other.round.instructor_name || '—') === (entry.round.instructor_name || '—'))]))) {
    lecturers.push({
      staffId: null, name, role: null, rate: null, lectures: [], retention: [], retentionProposed: [],
      missing: entries.map(entry => ({ roundCode: entry.round.code, courseTitle: entry.round.course_title || '', week: entry.week, date: entry.date })),
      warnings: [{ code: 'no_staff', text: PROBLEM_TEXT.no_staff }],
      totals: { lectures: 0, retention: 0, total: 0, approved: 0, pending: 0, paid: 0, retentionProposed: 0, hours: 0 },
    });
  }
  lecturers.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  const total = key => round2(lecturers.reduce((sum, lecturer) => sum + lecturer.totals[key], 0));
  return {
    year, month, branch, automaticRetention, lecturers,
    totals: { lectures: total('lectures'), retention: total('retention'), total: total('total'), approved: total('approved'), pending: total('pending'), paid: total('paid'), retentionProposed: total('retentionProposed') },
  };
}

module.exports = { lecturerAccounts, retentionProposals, PROBLEM_TEXT };
