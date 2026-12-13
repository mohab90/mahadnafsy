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

/**
 * «فرع التجمع تحت التجهيز» (the owner, 13 Dec 2026, decision 10). The branch is stopped in code (api/lib/enabledBranches.js STOPPED): it takes
 * no client or booking, but a lead may still ask for it «عشان لما يفتح نكلمهم». So the public site still lets a visitor choose it, and every place
 * the site names it says it is not open yet. Reopening the branch is taking it off STOPPED and taking this word off with it.
 */
export const UNDER_PREPARATION_AR = 'تحت التجهيز';
export const underPreparation = (label: string): string =>
  label.includes(UNDER_PREPARATION_AR) ? label : `${label} (${UNDER_PREPARATION_AR})`;
export const TAGAMOA_PUBLIC_LABEL = underPreparation(BRANCH_LABELS_AR.TAGAMOA);
