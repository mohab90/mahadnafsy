// «الإرسال التلقائي»: the automatic messages as the screen holds them — the shapes the server sends and takes (api/lib/autoMessages.js), a new message from a
// trigger's built-in wording, a copy, the preview filled with sample data, and the check before saving. Pure, so each is tested.

export type Variant = { key: string; label: string; placeholders: string[]; text: string };
export type TriggerInfo = { label: string; hint: string; variants: Variant[] };
export type Catalog = Record<string, TriggerInfo>;
export type Template = { id: string; variant: string; text: string };
export type Audience = 'all' | 'dokki' | 'online';
export type SenderChoice = 'branch' | 'customerService' | 'dokki';
export type AutoMessage = { id: string; name: string; trigger: string; enabled: boolean; audience: Audience; sender: SenderChoice; templates: Template[] };
export type Senders = { version: number; customerServiceChannelId: string | null; dokkiChannelId: string | null; messages: AutoMessage[] };

export const PAYMENT_MESSAGE_ID = 'payment-confirmed';
export const MAX_MESSAGES = 30;
export const MAX_TEMPLATES = 10;

export const AUDIENCE_LABEL: Record<Audience, string> = { all: 'كل العملاء', dokki: 'عملاء الدقي بس', online: 'عملاء الأونلاين بس' };
export const SENDER_LABEL: Record<SenderChoice, string> = { branch: 'حسب فرع العميل (تلقائي)', customerService: 'رقم خدمة العملاء', dokki: 'رقم الدقي' };

let counter = 0;
/** An id that is unique on this screen and between sessions. */
export const newId = (): string => `${Date.now().toString(36)}${(counter += 1).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A new message for a trigger, holding the built-in wording of each of its variants as its templates. */
export function newMessage(trigger: string, catalog: Catalog): AutoMessage {
  const info = catalog[trigger];
  return {
    id: newId(), name: info.label, trigger, enabled: true, audience: 'all', sender: 'branch',
    templates: info.variants.map(variant => ({ id: newId(), variant: variant.key, text: variant.text })),
  };
}

/** A copy, switched off, so the two never answer the same event until the desk decides. */
export const duplicateMessage = (message: AutoMessage): AutoMessage => ({
  ...message, id: newId(), name: `${message.name} (نسخة)`.slice(0, 80), enabled: false,
  templates: message.templates.map(template => ({ ...template, id: newId() })),
});

/** A template's text with {الاسم}, {الكورس}… filled from the sample; a placeholder the trigger does not have is left as written. */
export const preview = (text: string, samples: Record<string, string | number>): string =>
  text.replace(/\{([^{}]{1,20})\}/g, (whole, key: string) => (samples[key] != null ? String(samples[key]) : whole));

/** The placeholders of a trigger's variant, as written in a template. */
export const placeholdersOf = (catalog: Catalog, trigger: string, variant: string): string[] =>
  (catalog[trigger]?.variants.find(item => item.key === variant) || catalog[trigger]?.variants[0])?.placeholders || [];

/** Placeholders a template uses that its variant does not offer — they would reach the client as written. */
export function unknownPlaceholders(text: string, allowed: string[]): string[] {
  const used = [...text.matchAll(/\{([^{}]{1,20})\}/g)].map(match => match[1]);
  return [...new Set(used.filter(key => !allowed.includes(key)))];
}

/** The first thing wrong with the list, as a sentence, or null. */
export function problemWith(senders: Senders, catalog: Catalog): string | null {
  for (const message of senders.messages) {
    if (!message.name.trim()) return 'كل رسالة لازم ليها اسم';
    if (!message.templates.length || message.templates.some(template => !template.text.trim())) return `الرسالة «${message.name}»: اكتب نص القالب (أو امسح القالب الفاضي)`;
    for (const template of message.templates) {
      const unknown = unknownPlaceholders(template.text, placeholdersOf(catalog, message.trigger, template.variant));
      if (unknown.length) return `الرسالة «${message.name}»: {${unknown[0]}} مش متاح في الرسالة دي`;
    }
    if (message.sender === 'dokki' && !senders.dokkiChannelId) return `الرسالة «${message.name}»: اختار رقم الدقي فوق الأول`;
    if (message.sender === 'customerService' && !senders.customerServiceChannelId) return `الرسالة «${message.name}»: اختار رقم خدمة العملاء فوق الأول`;
  }
  return null;
}

export type Channel = {
  id: string; label: string; number: string; status: string; isActive: boolean; isDefault: boolean;
  lastError: string | null; lastSent: string | null; sentWeek: number; failedWeek: number;
};
/** Whether a number can send now, in the screen's words. */
export const channelReady = (channel: Channel | undefined): boolean => Boolean(channel && channel.isActive && channel.status === 'connected');

export const LOG_KIND: Record<string, string> = { payment_confirmed: 'تأكيد دفعة', live_stream: 'لايف', live_stream_cancel: 'إلغاء لايف' };
