import { waLink } from '../../../../../shared/links/whatsappLink';

// «زر التواصل … كان ايه سبب المشكلة الحقيقي عمل ايه؟ يختار من قايمة: المشكلة انتهت ولا لسه فى تواصل
// تانى ولا هيرجع للادارة ولا هيسترد» (15 Oct 2026). Calling, WhatsApp or e-mail opens the channel, then asks what
// happened, the real cause, what was done or said — and what comes next, which is then done: the
// problem is closed with its solution, a new contact is set for a date (it shows in the owner's
// follow-ups), it goes back to the administration, or it is sent to the accounts as a refund.
// A client with no number — a visitor, or a file without one — is no longer a client with no buttons:
// the number can be typed here (and is saved on the client's file), or the client is written to.
export type Channel = 'call' | 'whatsapp' | 'email';
export type Next = 'resolved' | 'follow_up' | 'escalate' | 'refund';

export const OUTCOMES: Array<[string, string]> = [
  ['answered', 'رد وكلمته'], ['no_answer', 'ماردش'], ['busy', 'مشغول'], ['wrong_number', 'الرقم غلط'],
];
export const NEXT: Array<[Next, string, string, string]> = [
  ['resolved', '✅ المشكلة انتهت', 'بتتقفل بالحل ويتسجل في ملف العميل', 'border-emerald-400 bg-emerald-50 text-emerald-800'],
  ['follow_up', '📞 لسه في تواصل تاني', 'بتفضل مفتوحة وبتظهر في متابعاتك يوم ما تحدده', 'border-sky-400 bg-sky-50 text-sky-800'],
  ['escalate', '⬆️ يرجع للإدارة', 'بتتصعّد للإدارة بسبب المشكلة والحل اللي جرّبناه', 'border-purple-400 bg-purple-50 text-purple-800'],
  ['refund', '💸 هيسترد', 'بتتحول للحسابات كطلب استرداد', 'border-rose-400 bg-rose-50 text-rose-800'],
];
export const NEXT_LABEL: Record<Next, string> = { resolved: 'اتقفلت بالحل', follow_up: 'اتحدد تواصل تاني', escalate: 'اتصعدت للإدارة', refund: 'اتحولت للحسابات للاسترداد' };

/** The same as the API's: an answered call or a sent e-mail was a conversation that has a cause and a next step. */
export const wasReached = (outcome: string): boolean => outcome === 'answered' || outcome === 'sent';

/** A conversation that did not happen can only be followed up again; one that did lets the person choose. */
export const effectiveNextOf = (reached: boolean, next: Next | ''): Next | '' => (reached ? next : 'follow_up');

/** The form can be saved once it says what happened, the cause (when reached), a next step, and a date when the next step is another contact. */
export const contactReady = (v: { said: string; cause: string; reached: boolean; effectiveNext: Next | ''; nextDate: string }): boolean =>
  Boolean(v.said.trim()) && (!v.reached || Boolean(v.cause.trim())) && Boolean(v.effectiveNext) && (v.effectiveNext !== 'follow_up' || Boolean(v.nextDate));

/** What the outcome starts as when a channel is picked: a sent e-mail, an answered call or message. */
export const firstOutcome = (channel: Channel): string => (channel === 'email' ? 'sent' : 'answered');

/** The title of the dialog that asks what was said. */
export const channelTitle = (channel: Channel): string => (channel === 'call' ? 'سجّل المكالمة' : channel === 'whatsapp' ? 'سجّل رسالة الواتساب' : 'سجّل الإيميل');

/** The link each channel opens on its own: WhatsApp, the phone (+ the dialable number) or the mail. */
export const contactUrl = (channel: Channel, number: string, dialable: string, mail: string): string | null =>
  channel === 'whatsapp' ? waLink(number) : channel === 'call' ? `tel:+${dialable}` : `mailto:${mail}`;
