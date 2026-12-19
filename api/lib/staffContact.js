'use strict';
/**
 * The contact details typed on an employee's record (17 Dec 2026 live test of the HR cards): one employee's phone was «23456», and a login
 * address was on a placeholder domain. The same door check the public forms make (lib/phoneNumber.js phoneProblem, lib/emailAddress.js
 * emailProblem), on the HR screens' saves. Only what is being typed now is checked: a record that already holds a bad value can still be
 * opened and saved, and is listed as «بيانات ناقصة» on its card until someone corrects it (the data itself is the owner's to fix).
 */
const { phoneProblem } = require('./phoneNumber');
const { emailProblem } = require('./emailAddress');

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** What is wrong with the phone or email being saved on an employee, or null. `current` is the row as it is (null for a new employee). */
function staffContactProblem({ phone, email } = {}, current = null) {
  if (phone !== undefined && phone !== null && String(phone).trim() && !(current && same(phone, current.phone))) {
    const problem = phoneProblem(phone);
    if (problem) return { ...problem, error: `موبايل الموظف: ${problem.error}` };
  }
  if (email !== undefined && email !== null && String(email).trim() && !(current && same(email, current.email))) {
    const problem = emailProblem(email);
    if (problem) return { ...problem, error: `إيميل الموظف: ${problem.error}` };
  }
  return null;
}

module.exports = { staffContactProblem };
