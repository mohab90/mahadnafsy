import { isDokkiCashBox, isDokkiVisa } from '../../../shared/paymentMethods';

// What the booking dialog offers, by where the booking is for and who is at the desk (2 Dec 2026 live test):
//   - the Tagamoa branch is stopped: no branch, no price tier of it is offered;
//   - an online booking is not paid into a Dokki box (the Dokki cash box, the Dokki visa);
//   - at the Dokki desk only the Dokki prices are offered — not the online or abroad ones;
//   - a lead booked from its row starts on the lead's own branch.

const key = (branch?: string | null) => String(branch || '').toUpperCase().replace(/[-\s]/g, '_');
const STOPPED = 'TAGAMOA';
const DOKKI_DESK_ROLES = new Set(['reception_daqqi', 'daqqi_manager']);

/** The branch the desk works at, for the people bound to one. */
export function deskBranchOf(role?: string | null): string {
  return DOKKI_DESK_ROLES.has(String(role || '').toLowerCase()) ? 'DAQQI' : '';
}

export function bookingBranchOptions<T extends { id: string }>(options: T[]): T[] {
  return options.filter(option => key(option.id) !== STOPPED);
}

export function bookingTiers<T extends { branch: string }>(tiers: T[], deskBranch: string): T[] {
  const open = tiers.filter(tier => key(tier.branch) !== STOPPED);
  return deskBranch ? open.filter(tier => key(tier.branch) === key(deskBranch)) : open;
}

export function bookingBoxes(boxes: string[], bookingBranch: string): string[] {
  return key(bookingBranch) === 'DAQQI' ? boxes : boxes.filter(box => !isDokkiCashBox(box) && !isDokkiVisa(box));
}

/** The branch a new booking starts on: the one it already has, else the lead's own (never the stopped one). */
export function startingBranch(current: string | undefined, leadBranch: string | undefined): string {
  if (current) return current;
  return key(leadBranch) === STOPPED ? '' : (leadBranch || '');
}
