/**
 * «واتساب» from anywhere opens the floating «واتسابي» drawer over the page you are on, with that chat ready —
 * not the «واتسابي» page (17 Nov 2026). The drawer (pages/dashboard/WhatsAppBubble.tsx) listens here; every
 * «واتساب» link and button asks here. `openWhatsAppBubble` says whether a drawer took the request, so a caller
 * with no drawer on screen (an account without WhatsApp, a page outside the dashboard) can fall back.
 */
export type WhatsAppTarget = { phone: string; name?: string; text?: string };
export type WhatsAppOpenRequest = WhatsAppTarget & { nonce: number };

const OPEN_EVENT = 'mahad:open-whatsapp-bubble';
let listeners = 0;
let counter = 0;

/** The drawer calls this while it is mounted; the returned function stops listening. */
export function listenForWhatsAppRequests(onRequest: (request: WhatsAppOpenRequest) => void): () => void {
  const handler = (event: Event) => onRequest((event as CustomEvent<WhatsAppOpenRequest>).detail);
  window.addEventListener(OPEN_EVENT, handler);
  listeners += 1;
  return () => { window.removeEventListener(OPEN_EVENT, handler); listeners -= 1; };
}

/** Whether a drawer is on screen to take a «واتساب» click: a button that also opens its own window (the contact log) leaves the drawer alone then. */
export function whatsAppBubbleMounted(): boolean {
  return listeners > 0;
}

/** Opens the drawer on this number's chat (a new chat when there is none). False when no drawer is mounted. */
export function openWhatsAppBubble(target: WhatsAppTarget): boolean {
  if (listeners <= 0) return false;
  counter += 1;
  window.dispatchEvent(new CustomEvent<WhatsAppOpenRequest>(OPEN_EVENT, { detail: { ...target, nonce: counter } }));
  return true;
}
