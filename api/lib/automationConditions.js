'use strict';

// F7 (review of 25 Nov 2026): a workflow's saved conditions — [{ field, operator, value }] — were stored and returned but never applied, so a workflow set to
// «status equals interested» ran on every lead its trigger matched. A matched row now has to satisfy every condition. The row is what the trigger's query returned
// (name, phone, email, status, interest_level, assigned_sales_name, course_title, …): a field it does not carry is empty, so only «is empty» holds for it —
// an unreadable condition never lets a row through.

const { tryJson } = require('./helpers');

const FIELD_ALIASES = {
  assignedsalesname: 'assigned_sales_name', sales: 'assigned_sales_name', interestlevel: 'interest_level', coursetitle: 'course_title', course: 'course_title',
  therapistname: 'therapist_name', therapist: 'therapist_name',
};
const normalizeField = field => {
  const key = String(field || '').trim();
  const flat = key.replace(/[_\s-]/g, '').toLowerCase();
  return FIELD_ALIASES[flat] || key.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
};
const text = value => (value === null || value === undefined ? '' : String(value)).trim().toLowerCase();

function holds(row, condition) {
  const actual = row ? row[normalizeField(condition?.field)] : undefined;
  const wanted = text(condition?.value);
  switch (String(condition?.operator || '')) {
    case 'equals': return text(actual) === wanted;
    case 'contains': return wanted !== '' && text(actual).includes(wanted);
    case 'greater_than': return actual !== null && actual !== undefined && actual !== '' && Number.isFinite(Number(actual)) && Number.isFinite(Number(condition.value)) && Number(actual) > Number(condition.value);
    case 'less_than': return actual !== null && actual !== undefined && actual !== '' && Number.isFinite(Number(actual)) && Number.isFinite(Number(condition.value)) && Number(actual) < Number(condition.value);
    case 'is_empty': return text(actual) === '';
    case 'is_not_empty': return text(actual) !== '';
    default: return false;
  }
}

/** The rows that satisfy every saved condition (conditions as the stored JSON text or the parsed list); no conditions keeps them all. */
function applyConditions(rows, conditions) {
  const list = (typeof conditions === 'string' ? tryJson(conditions, []) : conditions);
  if (!Array.isArray(list) || !list.length) return rows;
  return rows.filter(row => list.every(condition => holds(row, condition)));
}

module.exports = { applyConditions };
