/**
 * The door check a public form makes on a phone and an email before it is sent, the browser's copy of api/lib/phoneNumber.js phoneProblem and
 * api/lib/emailAddress.js emailProblem (the server checks again; api/tests/contactCheckIsOneRule.test.js holds the two equal).
 *
 * 17 Dec 2026 live test: /join-us took «+20 999 000 0002», «+999 …» and «…@example.com». An Egyptian mobile is 01[0125] and 8 digits (with or
 * without +20 / 0020); any other number must start with a real country code. A Saudi client's 05… is a number for the Saudi branch only.
 */
import { latinDigits } from './latinDigits';
import { toDialable } from './links/whatsappLink';

export const COUNTRY_CALLING_CODES = new Set(`
1 7 20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98
211 212 213 216 218 220 221 222 223 224 225 226 227 228 229 230 231 232 233 234 235 236 237 238 239 240 241 242 243 244 245 246 248 249
250 251 252 253 254 255 256 257 258 260 261 262 263 264 265 266 267 268 269 290 291 297 298 299
350 351 352 353 354 355 356 357 358 359 370 371 372 373 374 375 376 377 378 379 380 381 382 383 385 386 387 389
420 421 423 500 501 502 503 504 505 506 507 508 509 590 591 592 593 594 595 596 597 598 599
670 672 673 674 675 676 677 678 679 680 681 682 683 685 686 687 688 689 690 691 692
850 852 853 855 856 880 886 960 961 962 963 964 965 966 967 968 970 971 972 973 974 975 976 977 992 993 994 995 996 998
`.trim().split(/\s+/));

const EG_MOBILE_NATIONAL = /^1[0125]\d{8}$/;
const SA_MOBILE_NATIONAL = /^5\d{8}$/;

function countryCallingCode(digits: string): string {
  for (const size of [1, 2, 3]) {
    const code = digits.slice(0, size);
    if (COUNTRY_CALLING_CODES.has(code)) return code;
  }
  return '';
}

/** Digits of a typed number in the shape the server reads it, with a Saudi local mobile completed for the Saudi branch. */
function typedDigits(input: string, branch?: string): string {
  const typed = latinDigits(String(input ?? '')).trim();
  const saudi = String(branch || '').trim().toUpperCase().replace(/[-\s]+/g, '_') === 'ONLINE_SAUDI';
  const local = typed.replace(/\D/g, '').replace(/^0(?=5\d{8}$)/, '');
  if (saudi && SA_MOBILE_NATIONAL.test(local)) return `966${local}`;
  return typed;
}

export const PHONE_PROBLEM = 'رقم الموبايل غير صحيح — اكتبه كامل (مثال 01012345678) أو برقم دولي ومعاه كود الدولة.';

/** What is wrong with a typed phone, or '' when it is fine or empty (the form decides whether one is required). */
export function phoneProblem(input: string | null | undefined, branch?: string): string {
  const typed = String(input ?? '').trim();
  if (!typed) return '';
  const dialable = toDialable(typedDigits(typed, branch));
  if (!dialable || /^(\d)\1+$/.test(dialable.slice(-9))) return PHONE_PROBLEM;
  if (dialable.startsWith('20')) return EG_MOBILE_NATIONAL.test(dialable.slice(2)) ? '' : PHONE_PROBLEM;
  const code = countryCallingCode(dialable);
  const national = dialable.length - code.length;
  return code && national >= 6 && national <= 14 ? '' : PHONE_PROBLEM;
}

const PLACEHOLDER_DOMAINS = new Set([
  'example.com', 'example.org', 'example.net', 'test.com', 'test.local', 'mahad.local', 'localhost', 'domain.com', 'email.com',
  'mail.com.invalid', 'invalid', 'noreply.com',
]);
const EMAIL_SHAPE = /^[^\s@\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]{1,64}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i;

/** What is wrong with a typed email, or '' when it is fine or empty. */
export function emailProblem(input: string | null | undefined): string {
  const address = String(input ?? '').trim().toLowerCase();
  if (!address) return '';
  if (address.length > 160 || !EMAIL_SHAPE.test(address) || address.includes('..')) return 'الإيميل مكتوب غلط — اكتبه كامل زي name@gmail.com';
  const domain = address.split('@')[1];
  if (PLACEHOLDER_DOMAINS.has(domain) || /(^|\.)(example|invalid|local|test|localhost)(\.[a-z]+)?$/.test(domain)) {
    return 'اكتب إيميلك الحقيقي — ده إيميل تجريبي مش بيوصله رسايل';
  }
  return '';
}
