// ══════════════════════════════════════════════════════════════
// lib/funnel.ts — the site's own count of where an ad's visitors stop
// ══════════════════════════════════════════════════════════════
//
// An ad on «مسار علم النفس المتكامل» brought 1000+ visitors and not one registration (22 Nov 2026), and Google Analytics, which an ad blocker or an in-app browser
// can silence, was the only witness. Each step a visitor reaches is posted to /api/public/funnel-step (api/lib/adFunnel.js) and counted on the server, per campaign.
//
// Privacy: no name, phone or e-mail is sent. The address goes without the keys a personal link carries (withoutSecrets), the campaign comes from the visit's
// stored parameters, and the visit is a random id the server hands out in a first-party cookie. Global Privacy Control is honoured as for the ad tags.
// A step is sent once per visit: a reload or a second visit to the same page adds nothing.

import { visitAttribution } from './attribution';
import { adConsentDenied, withoutSecrets } from './trackingPrivacy';

export type FunnelStep = 'landed' | 'buy_click' | 'login_wall' | 'signup_start' | 'signup_done' | 'checkout' | 'method' | 'pay_start' | 'paid' | 'lead';

const SENT_KEY = 'mahad-funnel-sent';
const VID_KEY = 'mahad-funnel-vid';
const sentInMemory = new Set<string>();
let vidInMemory = '';

function readStored(key: string): string {
  try { return sessionStorage.getItem(key) || ''; } catch { return ''; }
}
function writeStored(key: string, value: string): void {
  try { sessionStorage.setItem(key, value); } catch { /* storage blocked: the page's own memory is used */ }
}

/** True the first time a step is asked for in this visit, false after. */
function firstTime(step: FunnelStep): boolean {
  let sent: string[] = [];
  try { sent = JSON.parse(readStored(SENT_KEY) || '[]'); } catch { sent = []; }
  if (sentInMemory.has(step) || sent.includes(step)) return false;
  sentInMemory.add(step);
  writeStored(SENT_KEY, JSON.stringify([...sent, step]));
  return true;
}

/** The step the visitor has just reached. Never throws and never waits: a counter must not be in the way of a sale. */
export function funnelStep(step: FunnelStep, address?: string): void {
  try {
    if (typeof window === 'undefined' || adConsentDenied() || !firstTime(step)) return;
    const path = withoutSecrets(address || window.location.pathname + window.location.search).clean;
    const vid = vidInMemory || readStored(VID_KEY);
    void fetch('/api/public/funnel-step', {
      method: 'POST', credentials: 'include', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step, path, ...(vid ? { vid } : {}), attribution: visitAttribution() }),
    }).then(res => (res.ok ? res.json() : null)).then(data => {
      if (data && typeof data.vid === 'string') { vidInMemory = data.vid; writeStored(VID_KEY, data.vid); }
    }).catch(() => { /* offline or refused: the visit goes uncounted, nothing else changes */ });
  } catch { /* never in the way */ }
}

/** Steps a route change itself proves: the first page of the visit, and the two pages a buy button leads to. */
export function funnelRoute(address: string): void {
  funnelStep('landed', address);
  const path = withoutSecrets(address).clean;
  if (/^\/(checkout|enroll)(\/|\?|$)/.test(path)) funnelStep('buy_click', address);
}
