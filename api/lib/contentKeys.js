'use strict';

/**
 * Which permission a key of the site's content asks for. The content screens opened on manage_content and every save was the administrator's only, so whoever held
 * «تعديل محتوى الموقع» (the marketing manager) opened the page, wrote, and was refused (19 Dec 2026, the owner: «تبقي كل صلاحيه فعاله فعلا»).
 *
 * The words and pictures of a page are its part of manage_content (constants/finePermissions.js); what sets a price asks for that price's own permission; every other
 * key of the document — the roles, the payment methods, the branches, the exchange rates — stays the administrator's, as it was.
 */
const { hasPermission, isGridBound } = require('../constants/permissions');

const RULES = [
  [/^extra_(cert|item)_pricing$/, 'set_certificate_prices'],
  [/^enroll\.cashDiscountPercent$/, 'manage_discounts'],
  [/^(offer\.|express\.price\.)/, 'set_site_prices'],
  [/^home\./, 'edit_home_page'],
  [/^(about|contact|joinus|instructors|community|consultations|consultation|consult|express)\.(?!price_)/, 'edit_site_pages'],
  [/^institute\.(graduates|programs|countries|years|experts)$/, 'edit_site_pages'],
  [/^(courses|courseDetails|bundles|bundleDetails)\./, 'edit_course_pages'],
  [/^(privacy|terms)\./, 'edit_policies'],
  [/^(site\.design$|footer\.|institute\.(logo$|favicon$|gallery\.))/, 'edit_site_design'],
  [/^seo\./, 'edit_seo'],
];

/** The permission a content key asks for; null is the administrator's only. */
const contentKeyPermission = key => RULES.find(([pattern]) => pattern.test(String(key)))?.[1] || null;
const CONTENT_PERMISSIONS = Object.freeze([...new Set(RULES.map(([, permission]) => permission))]);

/** The first key of the change this account may not write, with the permission it lacks; null when all of it is allowed. */
function contentChangeRefusal(req, body) {
  if (req.isSuperAdmin && !isGridBound(req.staffRecord)) return null;
  for (const key of Object.keys(body || {})) {
    const permission = contentKeyPermission(key);
    if (permission ? hasPermission(req.staffRecord, permission) : req.isSuperAdmin) continue;
    return permission
      ? { error: `Permission denied: ${permission}`, required: permission }
      : { error: 'الإعداد ده للإدارة بس', code: 'ADMINISTRATION_ONLY' };
  }
  return null;
}

/** Guard of PATCH /api/admin/content: every key sent is one this account may write. */
function requireContentChange(req, res, next) {
  const refusal = contentChangeRefusal(req, req.body);
  return refusal ? res.status(403).json(refusal) : next();
}

module.exports = { CONTENT_PERMISSIONS, contentChangeRefusal, requireContentChange, contentKeyPermission };
