// «رسايل العملاء»: what each kind of message is and how much it risks the number, why a message died in words a person can act on, which kinds a click switches on or
// off, and what the Meta template save sends. Pure, so each is tested (api/tests/messagesHealthModelPinned.test.js).
export type TemplateChoice = { name: string; language: string };

export const KINDS: Record<string, { label: string; hint: string; risk?: boolean }> = {
  otp: { label: 'أكواد الدخول', hint: 'كود الدخول ونسيت كلمة المرور' },
  owner_report: { label: 'تقرير الإدارة اليومي', hint: 'للأرقام المحفوظة في «تقارير الإدارة»' },
  staff_alert: { label: 'تنبيهات الموظفين', hint: 'ليد اتأخرت متابعته — لرقم الموظف' },
  inbox_reply: { label: 'الرد على العملاء', hint: 'ردود صندوق الرسائل وتذاكر الدعم — العميل هو اللي بدأ' },
  payment: { label: 'إيصالات الدفع', hint: 'تأكيد كل دفعة للعميل' },
  reminder: { label: 'التذكير', hint: 'جلسة مباشرة، كورس وقف عنه العميل، حجز ما كملش' },
  crm: { label: 'رسايل المتابعة', hint: 'استلمنا رسالتك، الشهادة جاهزة، رسايل الموظفين' },
  welcome: { label: 'الترحيب', hint: 'لما حد يسجل أو يشترك' },
  online_welcome: { label: 'ترحيب الحجز الأونلاين', hint: 'أول دفعة لعميل أونلاين في كورس جديد: المدفوع من الإجمالي ورابط صفحة الكورس' },
  shipping: { label: 'الشحن', hint: 'رسالة واحدة للعميل لما شحنته تخرج: شركة الشحن ورقم البوليصة' },
  automation: { label: 'الرسايل التلقائية', hint: 'الحملات المتسلسلة', risk: true },
  broadcast: { label: 'الحملات الجماعية', hint: 'رسايل لعدد كبير — أعلى خطر حظر للرقم', risk: true },
  // «ابعت STOP أو ستوب يوقف الرسايل» (11 Oct 2026): its own switch, never 'reminder'.
  marketing: { label: 'رسايل إعادة التواصل', hint: 'رسالة كل 30 يوم لليد اللي سكت — مش بتروح لحد بعت «ستوب»', risk: true },
};
/** A kind the screen has no label for is shown by its key; the lookup never reads an inherited property. */
export const kindInfo = (kind: string) => (Object.prototype.hasOwnProperty.call(KINDS, kind) ? KINDS[kind] : undefined);
export const kindLabel = (kind: string): string => kindInfo(kind)?.label || kind;

/** Why a message died, in words a person can act on; an error it does not know is shown as it came. */
export function explain(error: string): string {
  if (/category_disabled|موقوف/.test(error)) return 'النوع ده مقفول — يتفتح من «أنواع الرسايل» تحت.';
  if (/opted_out|ستوب/.test(error)) return 'العميل بعت «ستوب» — رسايل العروض مش بتروحله، ولو بعت «ابدأ» بترجع.';
  if (/templates_need_meta/.test(error)) return 'القالب محتاج رقم على واتساب الرسمي (Meta) — والرسالة ملهاش نص يتبعت بداله.';
  if (/daily_limit_reached/.test(error)) return 'الرقم وصل لحده اليومي — الباقي بيتبعت تاني يوم.';
  if (/535|authentication failed|Invalid login/i.test(error)) return 'سيرفر الإيميل رافض كلمة السر — «الإعدادات ← البريد»: حط كلمة السر الصح واعمل إرسال تجربة.';
  if (/ETIMEDOUT|ENETUNREACH|timeout/i.test(error)) return 'سيرفر الإيميل مش بيرد — راجع العنوان والبورت في «الإعدادات ← البريد».';
  if (/invalid_number/.test(error)) return 'رقم العميل مكتوب غلط — يتصلح من ملف العميل.';
  if (/not_configured/.test(error)) return 'القناة مش متظبطة.';
  if (/payment|suspend|expired|not paid|unpaid/i.test(error)) return 'مزود الواتساب موقف الخدمة — جدّد الاشتراك.';
  if (/did not accept the intended recipient/i.test(error)) return 'سيرفر الإيميل رفض عنوان المستلم — غالباً الإيميل مكتوب غلط في ملف العميل.';
  if (/No recipients defined/i.test(error)) return 'الرسالة ملهاش عنوان مستلم — العميل مالوش إيميل متسجل.';
  return error;
}

type ChannelReading = { state: 'ok' | 'degraded' | 'down' | 'idle'; label: string; reason: string | null; queued: number };
/** The chip's colour per state. */
export const STATE_STYLE: Record<ChannelReading['state'], string> = {
  ok: 'bg-emerald-100 text-emerald-700', degraded: 'bg-amber-100 text-amber-800', down: 'bg-red-100 text-red-700', idle: 'bg-gray-100 text-gray-600',
};
/** Dead on purpose, not the channel failing (the same list as api/lib/channelHealth.js NOT_THE_CHANNEL): a closed kind, an opt-out, a wrong number. */
export const REFUSED = /category_disabled|موقوف|opted_out|ستوب|invalid_number|undialable_phone|No recipients defined|did not accept the intended recipient/i;
/**
 * The channel's state as the server read it (api/lib/channelHealth.js). An older server sends none: then the plain facts are judged the same way — the
 * refusals left out — and never «شغال» for a channel that lost more than it sent.
 */
export function stateOf(server: Partial<ChannelReading> | undefined, { sent, died, refused = 0 }: { sent: number; died: number; refused?: number }): ChannelReading {
  if (server?.state) return { state: server.state, label: server.label || server.state, reason: server.reason ?? null, queued: Number(server.queued) || 0 };
  const failed = Math.max(0, died - Math.min(refused, died));
  if (failed > 0 && failed >= sent) return { state: 'down', label: 'واقف', reason: 'الإرسال بيفشل — مفيش رسايل بتوصل. شوف الأسباب تحت.', queued: 0 };
  if (failed > 0 && (failed >= 10 || failed / (failed + sent) >= 0.1)) return { state: 'degraded', label: 'فيه مشاكل', reason: 'جزء من الإرسال بيفشل.', queued: 0 };
  return sent || died ? { state: 'ok', label: 'شغال', reason: null, queued: 0 } : { state: 'idle', label: 'مفيش إرسال', reason: null, queued: 0 };
}

/** The kinds that are on after one click: the clicked one flipped, the others as they were. */
export const nextPanel = (panel: string[], kind: string): string[] => (panel.includes(kind) ? panel.filter(item => item !== kind) : [...panel, kind]);
/** Opening a risky kind (one that goes to many people who did not ask) is confirmed first; closing never is. */
export const needsConfirm = (panel: string[], kind: string): boolean => !panel.includes(kind) && Boolean(kindInfo(kind)?.risk);

/** What the Meta template save sends: only the kinds with a template name, trimmed, the language Arabic when empty. */
export function templatesPayload(templates: Record<string, TemplateChoice>): Record<string, TemplateChoice> {
  return Object.fromEntries(Object.entries(templates).filter(([, choice]) => choice.name.trim()).map(([kind, choice]) => [kind, { name: choice.name.trim(), language: choice.language.trim() || 'ar' }]));
}

/** The owner and the managers switch kinds; nobody else. */
export const canSwitchKinds = (isAdmin: boolean, role: unknown): boolean => isAdmin || ['admin', 'manager'].includes(String(role || '').toLowerCase());
