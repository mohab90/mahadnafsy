/**
 * Building a wa.me link, once, correctly.
 *
 * This was open-coded in ~20 admin call sites with at least seven different
 * rules, most wrong in the same way: `phone.replace(/^0/, '2')` turns
 * 01012345678 into 21012345678 — country code "2", which is not Egypt and not
 * anywhere. Sales staff clicking those buttons got "this number is not on
 * WhatsApp" and had to retype the number by hand.
 *
 * On the client side the links point at the institute's own configured number,
 * which happens to be stored in international form today — so they work by
 * luck. The first time someone edits that setting and types it the way an
 * Egyptian normally would, every WhatsApp button on the public site breaks at
 * once. Routing them through here removes that trap.
 *
 * The site and the panel used to carry one copy each; this is the one both import.
 *
 * The rule here mirrors api/lib/phoneNumber.js `toDialable` exactly. If you
 * change one, change the other — a number the admin can message must be the
 * same number the server sends to.
 */

const DEFAULT_COUNTRY_CODE = '20';
const EG_MOBILE_NATIONAL = /^1[0125]\d{8}$/;

/** Digits only, no country code, no trunk zero — the comparison key. */
export function toIdentity(input: string | null | undefined): string {
  let digits = String(input ?? '').replace(/\D/g, '');
  if (!digits) return '';
  digits = digits.replace(/^00/, '');
  if (digits.startsWith(DEFAULT_COUNTRY_CODE)) digits = digits.slice(DEFAULT_COUNTRY_CODE.length);
  return digits.replace(/^0+/, '');
}

/**
 * Full international number, digits only — what wa.me and the providers want.
 * Returns '' when there is no way to build a real address, so callers can hide
 * the button instead of opening a chat with a number that doesn't exist.
 */
export function toDialable(input: string | null | undefined): string {
  const identity = toIdentity(input);
  if (!identity) return '';
  if (EG_MOBILE_NATIONAL.test(identity)) return `${DEFAULT_COUNTRY_CODE}${identity}`;
  if (identity.length >= 11 && /^\d{9,15}$/.test(identity)) return identity;
  return '';
}

/**
 * Which market a phone says a client is in: 'local' (an Egyptian mobile), 'saudi' (966…, or a Saudi mobile written 05…/5…), 'intl' (any other number with its
 * own country code), null when it says nothing (empty, a landline, a filler like 8888888888). Mirrors api/lib/phoneNumber.js phoneMarket; change both together.
 */
export function phoneMarket(input: string | null | undefined): 'local' | 'saudi' | 'intl' | null {
  const identity = toIdentity(input);
  if (!identity) return null;
  const dialable = toDialable(input);
  if (dialable && /^(\d)\1+$/.test(dialable.slice(-9))) return null;
  if (EG_MOBILE_NATIONAL.test(identity)) return 'local';
  if (/^5\d{8}$/.test(identity) || /^9665\d{8}$/.test(identity)) return 'saudi';
  if (dialable) return identity.startsWith('966') ? 'saudi' : 'intl';
  return null;
}

/**
 * A wa.me URL, or null when the number cannot receive a message.
 * @param text optional prefilled message
 */
export function waLink(phone: string | null | undefined, text?: string): string | null {
  const dialable = toDialable(phone);
  if (!dialable) return null;
  const query = text ? `?text=${encodeURIComponent(text)}` : '';
  return `https://wa.me/${dialable}${query}`;
}

/** `+201012345678` for display, or '' when the number is unusable. */
export function toDisplay(input: string | null | undefined): string {
  const dialable = toDialable(input);
  return dialable ? `+${dialable}` : '';
}

/**
 * The institute's own WhatsApp number, from settings.
 *
 * Eight call sites wrote `content['footer.whatsapp'] || '201096203090'`, each
 * carrying its own copy of the number — even though content already seeds that
 * exact default, so none of those fallbacks could ever fire. Harmless today and
 * eight things to find and change the day the institute gets a new number.
 *
 * Returns '' when there is genuinely nothing to dial, which is what the pages
 * that already guard on it expect: hide the button rather than open a chat with
 * a number nobody answers.
 */
export function instituteWhatsApp(content: Record<string, string>): string {
  return toDialable(content['footer.whatsapp']);
}
