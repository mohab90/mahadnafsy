'use strict';

/**
 * The small rules every department's «تقارير وأداء الفريق» answer is made with (lib/teamHub.js, lib/teamHubBranch.js, lib/teamHubMarketing.js): a share, the trend
 * against the period before, the rank, a card, the period just before, and a line of days. One copy, so a «▲ 12%» means the same thing on every page.
 */
const { addDaysToDateOnly } = require('./dates');

const num = value => Number(value) || 0;
const round1 = value => Math.round(value * 10) / 10;
/** part of whole as a percent with one decimal, or null when there is no whole. */
const pct = (part, whole) => (whole > 0 ? round1((part / whole) * 100) : null);
/** The change on the period before, as a whole percent; null when there was nothing before to compare with. */
const change = (now, before) => (before === null || before === undefined || before <= 0 ? null : Math.round(((now - before) / before) * 100));
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;

/** The stretch of the same length just before from…to. */
function previousRange(from, to) {
  const days = daysBetween(from, to);
  const prevTo = addDaysToDateOnly(from, -1);
  return { from: addDaysToDateOnly(prevTo, -(days - 1)), to: prevTo };
}

/** Ranks the rows by one figure, highest first; a row with nothing (or zero) there has no rank. Ties share a rank. */
function rank(rows, key) {
  const order = rows.map(row => row[key]).filter(value => value !== null && value !== undefined).sort((a, b) => b - a);
  rows.forEach(row => { row.rank = row[key] === null || row[key] === undefined || !(row[key] > 0) ? null : order.indexOf(row[key]) + 1; });
}

const kpi = (key, label, value, format, { before = null, sub = null, tone = null, goodWhenUp = true } = {}) =>
  ({ key, label, value, format, change: before === null ? null : change(value, before), sub, tone, goodWhenUp });

/** One point per Cairo day from…to (a month a point past 62 days), zero where the query had nothing: [{ key, value, second? }]. */
function daySeries(from, to, rows, { second = false } = {}) {
  const byMonth = daysBetween(from, to) > 62;
  const values = new Map();
  for (const row of rows) {
    const key = byMonth ? String(row.k).slice(0, 7) : String(row.k).slice(0, 10);
    const into = values.get(key) || { value: 0, second: 0 };
    into.value += num(row.v); into.second += num(row.v2);
    values.set(key, into);
  }
  const keys = [];
  for (let day = from; day <= to; day = addDaysToDateOnly(day, 1)) {
    const key = byMonth ? day.slice(0, 7) : day;
    if (keys[keys.length - 1] !== key) keys.push(key);
  }
  return {
    unit: byMonth ? 'month' : 'day',
    points: keys.map(key => ({ key, value: Math.round(values.get(key)?.value || 0), ...(second ? { second: Math.round(values.get(key)?.second || 0) } : {}) })),
  };
}

/** An alert only when its count is above zero. */
const alertIf = (count, item) => (num(count) > 0 ? [item] : []);

module.exports = { num, round1, pct, change, daysBetween, previousRange, rank, kpi, daySeries, alertIf };
