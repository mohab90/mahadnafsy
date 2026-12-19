'use strict';

/**
 * What is wrong with an email address a person typed on a public form, or null when it is fine or empty (the caller decides whether one is
 * required). «name@example.com» was taken on /join-us (17 Dec 2026 live test): the placeholder text of the box itself. The same placeholder
 * domains the sign-in check knows (lib/loginEmailReadiness.js) are refused here, at the door, with the shape. The browser's copy is
 * shared/contactCheck.ts.
 */
const { PLACEHOLDER_DOMAINS } = require('./loginEmailReadiness');

// One @, something before it, a domain with a dot and a two-letter-or-longer ending, nothing invisible.
const SHAPE = /^[^\s@\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]{1,64}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i;

function emailProblem(input) {
  const address = String(input == null ? '' : input).trim().toLowerCase();
  if (!address) return null;
  if (address.length > 160 || !SHAPE.test(address) || address.includes('..')) {
    return { code: 'EMAIL_INVALID', error: 'الإيميل مكتوب غلط — اكتبه كامل زي name@gmail.com' };
  }
  const domain = address.split('@')[1];
  if (PLACEHOLDER_DOMAINS.has(domain) || /(^|\.)(example|invalid|local|test|localhost)(\.[a-z]+)?$/.test(domain)) {
    return { code: 'EMAIL_PLACEHOLDER', error: 'اكتب إيميلك الحقيقي — ده إيميل تجريبي مش بيوصله رسايل' };
  }
  return null;
}

module.exports = { emailProblem };
