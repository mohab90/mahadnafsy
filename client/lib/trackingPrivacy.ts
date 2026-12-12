// What the ad tags may know: whether the visitor said no to ad tracking, and an address with its personal keys taken out.
// Its own file because both tracking.ts and funnel.ts need it, and funnel.ts is imported by tracking.ts (no import loop).

const CONSENT_KEY = 'mahad-ad-consent';

export function adConsentDenied(): boolean {
  try {
    if ((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true) return true;
  } catch { /* no navigator */ }
  try { return localStorage.getItem(CONSENT_KEY) === 'denied'; } catch { return false; }
}

// The personal links carry their key in the address: an account's activation (/activate?t=), a payment link (?paymentToken= / ?token=),
// a rating or a rescheduling (?t=). The address is what a page view sends, so such a key went to Google and Meta with it (21 Nov 2026).
const SECRET_PARAMS = ['t', 'token', 'paymentToken'];

/** The address without its keys, and whether it had one. */
export function withoutSecrets(address: string): { clean: string; hadSecret: boolean } {
  const url = new URL(address, 'https://x.invalid');
  const hadSecret = SECRET_PARAMS.some(name => url.searchParams.has(name));
  SECRET_PARAMS.forEach(name => url.searchParams.delete(name));
  const clean = /^[a-z]+:/i.test(address) ? url.href : `${url.pathname}${url.search}${url.hash}`;
  return { clean, hadSecret };
}
