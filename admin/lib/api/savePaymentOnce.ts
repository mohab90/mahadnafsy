import type { AR } from '../apiTypes';

export type SavedAnswer = { ok: boolean; id: string; subscriberId: string; subscriberCreated: boolean; status: string; approvalRequired?: boolean; recovered?: boolean };
type Saved = { exists: boolean; subscriberId?: string; status?: string };

/** No answer to the save: the connection dropped, the request ran out of time, or the API was restarting (502/503/504). */
export const answerLost = (error: unknown) => error instanceof TypeError
  || (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError')
  || [502, 503, 504].includes(Number((error as { status?: unknown } | null)?.status));

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export const UNCONFIRMED = 'السيرفر مش بيرد دلوقتي ومش متأكدين الدفعة اتسجلت ولا لأ — افتح ملف العميل وشوف المدفوعات قبل ما تسجلها تاني.';

/**
 * Save a payment, and when the answer is lost find out whether it was saved before saying anything (8 Dec 2026, the owner: «مفيش اتصال بالسيرفر» on adding a
 * payment or a booking — the API restarts for a few seconds on a release or when its memory runs over). The payment carries its own id: the desk asks the
 * server about that id every few seconds until it answers — saved, it is reported as saved; not saved, it is sent once more with the same id (the server
 * refuses to record one id twice). Only when the server stays out of reach is the employee told to look at the client's payments before entering it again.
 */
export async function saveOnce(payment: AR, send: (payment: AR) => Promise<SavedAnswer>, askSaved: (id: string) => Promise<Saved>,
  { tries = 6, waitMs = 3000, wait = pause }: { tries?: number; waitMs?: number; wait?: (ms: number) => Promise<unknown> } = {}): Promise<SavedAnswer> {
  const id = String(payment.id || `pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const withId = { ...payment, id };
  try {
    return await send(withId);
  } catch (error) {
    if (!answerLost(error)) throw error;
    for (let attempt = 0; attempt < tries; attempt += 1) {
      await wait(waitMs);
      let saved: Saved;
      try { saved = await askSaved(id); } catch { continue; }
      if (saved.exists) return { ok: true, id, subscriberId: saved.subscriberId || '', subscriberCreated: false, status: saved.status || 'paid', recovered: true };
      return send(withId);
    }
    throw Object.assign(new Error(UNCONFIRMED), { code: 'PAYMENT_UNCONFIRMED' });
  }
}
