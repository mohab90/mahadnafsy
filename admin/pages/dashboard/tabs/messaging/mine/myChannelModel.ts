// «واتساب الخاص بي»: the credentials each provider needs, the check before a save (a first connection needs both halves; once one is saved, one changed field is
// merged), the hint of what is saved without ever showing it, and the status of the channel. Pure, so each is tested (api/tests/myWhatsappChannelModelPinned.test.js).
import type { MessagingChannel } from '../../../../../lib/mysqlapi';

export type Provider = 'green-api' | 'meta' | 'wapilot';
export type MyForm = { provider: Provider; instanceId: string; apiToken: string; metaPhoneId: string; metaToken: string; wapilotKey: string; wapilotInstance: string };

export const providerOf = (value: string | undefined | null): Provider => (value === 'meta' ? 'meta' : value === 'wapilot' ? 'wapilot' : 'green-api');

/** The credentials of the chosen provider, trimmed. */
export function credentialsOf(f: MyForm): Record<string, string> {
  if (f.provider === 'meta') return { metaPhoneId: f.metaPhoneId.trim(), metaToken: f.metaToken.trim() };
  if (f.provider === 'wapilot') return { apiKey: f.wapilotKey.trim(), instance: f.wapilotInstance.trim() };
  return { instanceId: f.instanceId.trim(), apiToken: f.apiToken.trim() };
}

/** The sentence that stops a save, or null: nothing typed, or half of a first connection. */
export function saveError(credentials: Record<string, string>, reconnecting: boolean): string | null {
  const filled = Object.values(credentials).filter(Boolean).length;
  if (filled === 0) return 'أدخل بيانات الاتصال من مزوّد الخدمة';
  if (filled < 2 && !reconnecting) return 'أكمل الحقلين معاً — بيانات ناقصة لن تعمل';
  return null;
}

/** What a saved secret looks like in a box: that it is saved and its last four characters — never the secret. Empty when nothing is saved. */
export const savedSecretHint = (channel: Pick<MessagingChannel, 'hasCredentials' | 'credentialHints'> | null): string =>
  channel?.hasCredentials ? `محفوظ${channel.credentialHints?.secretTail ? ` (••••${channel.credentialHints.secretTail})` : ''} — سيبه فاضي لو مش هتغيّره` : '';

export type Status = { tone: 'ok' | 'error' | 'pending' | 'none'; title: string };
export function statusOf(channel: Pick<MessagingChannel, 'isConnected' | 'status'> | null): Status {
  if (channel?.isConnected) return { tone: 'ok', title: 'متصل وشغال' };
  if (channel?.status === 'error') return { tone: 'error', title: 'في مشكلة في الاتصال' };
  if (channel) return { tone: 'pending', title: 'محفوظ — لسه محتاج اختبار' };
  return { tone: 'none', title: 'مش مربوط — رسايلك بتخرج من رقم الشركة' };
}
export const STATUS_BOX: Record<Status['tone'], string> = { ok: 'bg-emerald-50 border-emerald-200', error: 'bg-red-50 border-red-200', pending: 'bg-amber-50 border-amber-200', none: 'bg-gray-50 border-gray-200' };

/** The day's use of the limit: whole percent up to 100; no limit is none. */
export const usedPercent = (sent: number, limit: number): number => (limit ? Math.min(100, Math.round((sent / limit) * 100)) : 0);
export const usageTone = (p: number): string => (p > 85 ? 'bg-red-500' : p > 60 ? 'bg-amber-500' : 'bg-emerald-500');

/** The server's answer when an account has no staff row: not a fault, a page that is not for it. */
export const isNotStaffError = (message: string): boolean => message.includes('حساب موظف مطلوب') || message.includes('403');
