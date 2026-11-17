/**
 * Canonical branch enum for the admin app — mirrors api/constants/branches.js
 * (the backend source of truth). Use these instead of hand-typed strings so the
 * frontend and backend never drift (Top20 #11).
 */
export const BRANCHES = [
  'DAQQI',
  'TAGAMOA',
  'ONLINE_EGYPT',
  'ONLINE_SAUDI',
  'ONLINE_ABROAD',
  'OTHER',
] as const;

export type BranchKey = (typeof BRANCHES)[number];

import { BRANCH_LABELS_AR as SHARED_LABELS } from '../../shared/branchLabels';

export const BRANCH_FILTERS = ['ALL', ...BRANCHES] as const;

export const BRANCH_LABELS_AR: Record<BranchKey, string> = SHARED_LABELS;

export function normalizeBranch(v?: string | null): BranchKey | null {
  if (!v) return null;
  const key = String(v).trim().toUpperCase().replace(/[-\s]+/g, '_');
  const mapped = key === 'DQI' ? 'DAQQI' : key;
  return (BRANCHES as readonly string[]).includes(mapped) ? (mapped as BranchKey) : null;
}

export const isBranch = (v?: string | null): v is BranchKey =>
  normalizeBranch(v) !== null;

/**
 * A branch as a person reads it («الدقي», «أونلاين مصر»), for whatever spelling the data carries: DAQQI, daqqi, branch-daqqi, ONLINE_EGYPT. A value that is no branch is returned as it is
 * (a name somebody typed), and nothing at all as `fallback`. The tables showed the code when the list of branches had not loaded or had no row for it (16 Nov 2026 full test).
 */
export function branchNameAr(raw?: string | null, fallback = '—'): string {
  const text = String(raw ?? '').trim();
  if (!text) return fallback;
  const key = normalizeBranch(text.replace(/^branch[-_]/i, ''));
  return key ? BRANCH_LABELS_AR[key] : text;
}

/** A free text (a payment's note) with the branch codes it quotes written as names. */
export function withoutBranchCodes(text: string | null | undefined): string {
  return String(text ?? '').replace(/\b(DAQQI|TAGAMOA|ONLINE_EGYPT|ONLINE_SAUDI|ONLINE_ABROAD)\b/g, code => BRANCH_LABELS_AR[code as BranchKey]);
}

/** A payment or order note as a person reads it: the branch codes written as names, and the checkout details the site stores as JSON ({"checkout":"manual_transfer",…}) left out, as they are not a note. */
export function plainNote(text: string | null | undefined): string {
  const note = withoutBranchCodes(text).trim();
  return /^[{[]/.test(note) ? '' : note;
}
