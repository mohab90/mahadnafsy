// What a payment is, as the server works it out (api/lib/paymentKinds.js — one rule): the label written under every payment and the «النوع» filter of the payment lists
// (10 Dec 2026, the owner: «اي دفعه تكتب تحتها قسط او حجز او تدوير او غيره»).
export type PaymentKind = 'new' | 'rotation' | 'instalment' | 'certificate' | 'certificate_instalment' | 'card' | 'refund' | 'other';
export const PAYMENT_KINDS: [PaymentKind, string][] = [
  ['new', 'حجز جديد'], ['rotation', 'تدوير'], ['instalment', 'قسط'], ['certificate', 'شهادة جديدة'], ['certificate_instalment', 'قسط شهادة'],
  ['card', 'كارنيه'], ['refund', 'استرداد'], ['other', 'أخرى'],
];
export const PAYMENT_KIND_LABEL: Record<string, string> = Object.fromEntries(PAYMENT_KINDS);
export const PAYMENT_KIND_TONE: Record<string, string> = {
  new: 'bg-violet-100 text-violet-700', rotation: 'bg-indigo-100 text-indigo-700', instalment: 'bg-sky-100 text-sky-700',
  certificate: 'bg-amber-100 text-amber-800', certificate_instalment: 'bg-amber-50 text-amber-700', card: 'bg-teal-100 text-teal-700',
  refund: 'bg-red-100 text-red-700', other: 'bg-gray-100 text-gray-600',
};
