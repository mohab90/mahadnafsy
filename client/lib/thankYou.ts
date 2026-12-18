// The thank-you pages (18 Dec 2026, the owner: «لما عميل يسجل بياناته يتنقل لصفحه تانيه بلينك تانيه اسمه صفحه الشكر والشكر للتسجيل غير صفحه الشكر عند
// الدفع … عشان نقدر نحط بيكسل جوجل وميتا في صفحه الشكر سواء للتسجيل او للدفع والاشتراك»). Each has its own address, so an ad account can count a
// conversion by the page alone:
//   /thank-you               a registration (a form sent: name and number) — never a payment;
//   /thank-you/payment       a card payment the verified callback marked paid;
//   /thank-you/subscription  a subscription sent to be paid by transfer, waiting for its receipt.
// The events themselves (Lead, Purchase) are still sent where they happen, with the server's copy (lib/tracking.ts); these pages add the page view.

export const THANK_YOU_PATHS = { registration: '/thank-you', payment: '/thank-you/payment', subscription: '/thank-you/subscription' } as const;

const WA_KEY = 'mahad-thank-you-wa';

/** Where a page of this site may send the visitor on from the thank-you page: a path here, never another site. */
export function safeNext(next: string | null | undefined): string {
  const value = String(next || '').trim();
  return value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\') ? value : '';
}

/**
 * A registration went through: on to /thank-you. `next` is where to carry on (the checkout of what was chosen), `whatsapp` the message to open the chat
 * with. A moment's wait lets the pixel's own request leave before the page goes (the server's copy is sent either way).
 */
export function goToRegistrationThankYou({ source = '', next = '', whatsapp = '' }: { source?: string; next?: string; whatsapp?: string } = {}): void {
  try { if (whatsapp) sessionStorage.setItem(WA_KEY, whatsapp); else sessionStorage.removeItem(WA_KEY); } catch { /* private mode */ }
  const query = new URLSearchParams();
  if (source) query.set('source', source.slice(0, 80));
  const onward = safeNext(next);
  if (onward) query.set('next', onward);
  const target = `${THANK_YOU_PATHS.registration}${query.toString() ? `?${query}` : ''}`;
  setTimeout(() => window.location.assign(target), 350);
}

/** The WhatsApp message the registration left, read once. */
export function takeRegistrationWhatsapp(): string {
  try { const text = sessionStorage.getItem(WA_KEY) || ''; sessionStorage.removeItem(WA_KEY); return text; } catch { return ''; }
}
