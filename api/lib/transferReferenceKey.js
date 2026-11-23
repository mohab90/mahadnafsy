'use strict';

/**
 * «بنضيف تحويلات بصفر زيادة على اليمين أو الشمال» (owner, 23 Nov 2026). The operation number as it is compared: no spaces or dashes, lower case
 * (referenceKeyOf); and with the zeros at either end taken off (zeroStrippedKeyOf) — 123456, 0123456, 1234560 and 01234560 are one transfer.
 *
 * A short number is never matched this way: with fewer than MIN_SIGNIFICANT characters left after the zeros are off, «100» and «1000» could be two
 * real transfers. The same rule is written in SQL in migration 434 (incoming_transfers.reference_zero_key), so keep the two together.
 */
const MIN_SIGNIFICANT = 6;

/** The operation number as it is compared: no spaces or dashes, lower case. */
const referenceKeyOf = reference => String(reference || '').replace(/[\s-]+/g, '').toLowerCase();

/** The number without its zeros at either end, or null when what is left is too short to tell one transfer from another (or nothing is left). */
function zeroStrippedKeyOf(reference) {
  const stripped = referenceKeyOf(reference).replace(/^0+|0+$/g, '');
  return stripped.length >= MIN_SIGNIFICANT ? stripped : null;
}

/** True when two operation numbers are the same transfer written with a different count of zeros at either end. */
function sameWithExtraZeros(a, b) {
  const first = zeroStrippedKeyOf(a);
  return first !== null && first === zeroStrippedKeyOf(b);
}

module.exports = { MIN_SIGNIFICANT, referenceKeyOf, zeroStrippedKeyOf, sameWithExtraZeros };
