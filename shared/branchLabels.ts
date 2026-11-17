/**
 * The one wording of each branch for people, in the admin, the site and (mirrored in api/lib/branches.js, held equal by a test) the server's reports.
 * Thirteen screens and reports had their own copy of this map in five spellings («أونلاين مصر», «أونلاين محلي (مصر)», «أونلاين - مصر», «الأونلاين»…).
 */
export const BRANCH_LABELS_AR = {
  DAQQI: 'فرع الدقي',
  TAGAMOA: 'فرع التجمع',
  ONLINE_EGYPT: 'أونلاين محلي (مصر)',
  ONLINE_SAUDI: 'أونلاين سعودي',
  ONLINE_ABROAD: 'أونلاين دولي',
  OTHER: 'فرع عام',
} as const;
