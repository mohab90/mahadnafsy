'use strict';
const logger = require('./logger');

const BRANCH_ALIASES = Object.freeze({
  DAQQI: 'DAQQI',
  DQI: 'DAQQI',
  DOKKI: 'DAQQI',
  'الدقي': 'DAQQI',
  'دقي': 'DAQQI',
  TAGAMOA: 'TAGAMOA',
  TAGAMO3: 'TAGAMOA',
  TAGAMO: 'TAGAMOA',
  'التجمع': 'TAGAMOA',
  'التجمع_الخامس': 'TAGAMOA',
  ONLINE: 'ONLINE_EGYPT',
  ONLINE_EGYPT: 'ONLINE_EGYPT',
  ONLINE_EG: 'ONLINE_EGYPT',
  'اونلاين': 'ONLINE_EGYPT',
  'أونلاين': 'ONLINE_EGYPT',
  'أونلاين_مصر': 'ONLINE_EGYPT',
  'اونلاين_مصر': 'ONLINE_EGYPT',
  ONLINE_SAUDI: 'ONLINE_SAUDI',
  SAUDI: 'ONLINE_SAUDI',
  KSA: 'ONLINE_SAUDI',
  'السعودية': 'ONLINE_SAUDI',
  ONLINE_ABROAD: 'ONLINE_ABROAD',
  ABROAD: 'ONLINE_ABROAD',
  INTERNATIONAL: 'ONLINE_ABROAD',
  OTHER: 'OTHER',
  'أخرى': 'OTHER',
  'اخرى': 'OTHER',
});

function normalizeBranch(value, fallback = null) {
  const raw = String(value || '').trim();
  if (!raw) return fallback;
  const direct = BRANCH_ALIASES[raw];
  if (direct) return direct;
  const key = raw.toUpperCase().replace(/[-\s]+/g, '_');
  return BRANCH_ALIASES[key] || fallback;
}

function defaultDigitalBranch(value) {
  return normalizeBranch(value, 'ONLINE_EGYPT');
}

/**
 * The branch_id a record is filed under.
 *
 * The `branches` table can hold a branch this enum cannot name — it holds seven
 * and the enum knows six. When that happens the record used to be filed as
 * `branch-other` in silence: it disappears from every branch filter, every
 * branch-scoped report, and the money attributed to it lands in the wrong
 * bucket, with nothing anywhere saying so. (Today the extra row, «الفرع الإداري
 * - طنطا», is internal_only=1 and no dialog offers it, so nothing is misfiled —
 * but that is one column away from being untrue.)
 *
 * The fallback is still the safe answer. It just says so now.
 */
function branchIdForBranch(value, fallback = 'branch-other') {
  const branch = normalizeBranch(value, null);
  const map = {
    ONLINE_EGYPT: 'branch-online-egypt',
    ONLINE_SAUDI: 'branch-online-saudi',
    ONLINE_ABROAD: 'branch-online-abroad',
    DAQQI: 'branch-daqqi',
    TAGAMOA: 'branch-tagamoa',
    OTHER: 'branch-other',
  };
  if (map[branch]) return map[branch];
  const raw = String(value || '').trim();
  if (raw) {
    logger.warn('[branches] no branch id for this branch — filing it under the fallback', {
      value: raw, normalized: branch, fallback,
    });
  }
  return fallback;
}

function branchForId(value, fallback = 'OTHER') {
  const map = {
    'branch-online-egypt': 'ONLINE_EGYPT',
    'branch-online-saudi': 'ONLINE_SAUDI',
    'branch-online-abroad': 'ONLINE_ABROAD',
    'branch-daqqi': 'DAQQI',
    'branch-tagamoa': 'TAGAMOA',
    'branch-other': 'OTHER',
  };
  return map[String(value || '')] || fallback;
}

/**
 * The lead branch (leads.branch: DAQQI…) a filter by branch id means, or null when the id names no branch a lead can have.
 * A lead's branch is that column — the branch of the sale, which the lead keeps (the owner, 2 Dec 2026), and the one the lead lists (lib/leadAccess.js) and the
 * lead counters (leads_stats_agg) read. The branch_id beside it is a copy the sheet import never wrote: 17,395 of 41,608 leads on live had none (10 Dec 2026),
 * so a campaign or a finance count filtered by branch id left them out while the lead lists showed them in the branch.
 */
function leadBranchFor(branchId) {
  return branchForId(branchId, null);
}

// The wording of each branch for people — the same as shared/branchLabels.ts (a test holds the two equal).
const BRANCH_LABELS_AR = Object.freeze({
  DAQQI: 'فرع الدقي', TAGAMOA: 'فرع التجمع', ONLINE_EGYPT: 'أونلاين محلي (مصر)', ONLINE_SAUDI: 'أونلاين سعودي', ONLINE_ABROAD: 'أونلاين دولي', OTHER: 'فرع عام',
});

/** A branch as a person reads it, whatever spelling the data carries; a value that is no branch comes back as it is, nothing as `fallback`. */
function branchNameAr(value, fallback = '—') {
  const key = normalizeBranch(String(value || '').replace(/^branch[-_]/i, ''));
  return key ? BRANCH_LABELS_AR[key] : (String(value || '').trim() || fallback);
}

module.exports = {
  BRANCH_ALIASES,
  BRANCH_LABELS_AR,
  branchNameAr,
  branchForId,
  branchIdForBranch,
  defaultDigitalBranch,
  leadBranchFor,
  normalizeBranch,
};
