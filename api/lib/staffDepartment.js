'use strict';

// «القسم فاضي ليه؟ … أقسام الدقي لوحدهم والمبيعات لوحدهم والتحصيل أونلاين لوحدهم» (3 Nov 2026): nobody had filled hr_departments in, so the month sheet's department
// column was empty. A department HR named wins; with none, the employee's job says where they sit.

const BY_ROLE = Object.freeze({
  daqqi_manager: 'الدقي', reception_daqqi: 'الدقي',
  tagamoa_manager: 'التجمع', reception_tagamoa: 'التجمع',
  sales: 'المبيعات', sales_collection_manager: 'المبيعات', sales_collection: 'المبيعات',
  collection: 'التحصيل أونلاين', online_manager: 'التحصيل أونلاين',
  support: 'خدمة العملاء', hr: 'الموارد البشرية', accountant: 'الحسابات', marketing_manager: 'التسويق',
  admin: 'الإدارة', manager: 'الإدارة',
  consultant: 'المستشارون والمحاضرون', expert: 'المستشارون والمحاضرون', trainer: 'المستشارون والمحاضرون', instructor: 'المستشارون والمحاضرون',
});

/** The order the month sheet and the directory list the departments in (shared/staffDepartment.ts is the same table); the rest follow alphabetically. */
const DEPARTMENT_ORDER = Object.freeze(['المبيعات', 'التحصيل أونلاين', 'الدقي', 'التجمع', 'الإدارة', 'الموارد البشرية', 'الحسابات', 'خدمة العملاء', 'التسويق']);

/** The department an employee sits in: the one HR named, else the one their job says, else «أخرى». */
function departmentOf({ departmentName = null, role = null } = {}) {
  const named = String(departmentName || '').trim();
  if (named) return named;
  return BY_ROLE[String(role || '').toLowerCase()] || 'أخرى';
}

/** The roles paid by the lecture, the hour or the consultation (shared/staffDepartment.ts isLecturerRole is the same set). */
const LECTURER_ROLES = Object.freeze(['instructor', 'trainer', 'expert', 'consultant']);
const isLecturerRole = role => LECTURER_ROLES.includes(String(role || '').toLowerCase());

/**
 * 10 Dec 2026, the owner: «كل ما يخص المحاضرين في تاب لوحدها مش مع الموظفين في نفس تاب المرتبات». A lecturer with no salary of their own is not an employee of the
 * payroll: they are left out of the month sheet and the run (the run used to skip them for having no basic salary, paying them nothing), and their whole pay is
 * the lecturers' tab (lib/lecturerMonth.js). A lecturer who also has a salary, and an employee of any other job who also teaches, stay on the payroll as before.
 */
const lecturerOffPayroll = ({ role, hasSalary }) => isLecturerRole(role) && !hasSalary;

module.exports = { BY_ROLE, DEPARTMENT_ORDER, departmentOf, LECTURER_ROLES, isLecturerRole, lecturerOffPayroll };
