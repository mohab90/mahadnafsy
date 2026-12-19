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

/**
 * The branches the public forms show but do not let anyone pick (18 Dec 2026, the owner: save only under Dokki, Tagamoa is under
 * preparation). The browser's copy of api/lib/enabledBranches.js STOPPED, which refuses them on the server too (held equal by
 * api/tests/contactCheckIsOneRule.test.js). A form lists such a branch disabled, with «قريبًا». Reopening a branch is taking it off both.
 */
export const BRANCHES_NOT_OPEN: ReadonlySet<string> = new Set(['TAGAMOA']);
export const COMING_SOON_AR = 'قريبًا';
/** Whether a form's branch value ('tagamoa', 'TAGAMOA', 'online-egypt') may be picked. */
export const branchOpen = (id: string): boolean => !BRANCHES_NOT_OPEN.has(String(id || '').trim().toUpperCase().replace(/[-\s]+/g, '_'));
/** How a form lists a branch: a closed one says it is coming. */
export const branchChoiceLabel = (id: string, label: string): string => (branchOpen(id) ? label : `${label} — ${COMING_SOON_AR}`);

/**
 * The branches a customer may pick on the site's own forms (registration, a course's interest form), in one list: the two forms had their own
 * copies, in two orders and two wordings. These are the institute's customer branches (the `branches` table on the server holds the same four
 * open ones, 14 Dec 2026), plus Tagamoa marked as not open yet, because a lead may still ask for it. The server reads the values with
 * api/lib/branches.js normalizeBranch and ignores one it cannot name. Job forms keep their own list: they also offer the Tanta office.
 */
export const CUSTOMER_BRANCH_CHOICES: ReadonlyArray<{ id: string; label: string; open: boolean }> = [
  { id: 'daqqi', label: BRANCH_LABELS_AR.DAQQI },
  { id: 'tagamoa', label: TAGAMOA_PUBLIC_LABEL },
  { id: 'online-egypt', label: BRANCH_LABELS_AR.ONLINE_EGYPT },
  { id: 'online-saudi', label: BRANCH_LABELS_AR.ONLINE_SAUDI },
  { id: 'online-abroad', label: BRANCH_LABELS_AR.ONLINE_ABROAD },
].map(choice => ({ id: choice.id, label: branchChoiceLabel(choice.id, choice.label), open: branchOpen(choice.id) }));

/**
 * The branches the job forms offer (/join-us and /join): the customer branches a person works at, plus the Tanta office. The values are the
 * keys job_postings.branch and join_us_applications.branch hold.
 */
export const JOB_BRANCH_CHOICES: ReadonlyArray<{ id: string; label: string; open: boolean }> = [
  { id: 'daqqi', label: BRANCH_LABELS_AR.DAQQI },
  { id: 'tagamoa', label: TAGAMOA_PUBLIC_LABEL },
  { id: 'tanta_admin', label: 'الفرع الإداري — طنطا' },
  { id: 'online_egypt', label: 'أونلاين' },
].map(choice => ({ id: choice.id, label: branchChoiceLabel(choice.id, choice.label), open: branchOpen(choice.id) }));
