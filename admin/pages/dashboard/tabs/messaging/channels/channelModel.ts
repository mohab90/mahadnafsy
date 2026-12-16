// «قنوات المراسلة»: the drafts a channel is added and edited from, the credentials each provider needs, the patch an edit sends (only what was filled in), the
// words after each action and how close a channel is to its daily limit. Pure, so each is tested (api/tests/messagingChannelModelPinned.test.js): a token is
// secret and a wrong patch can seal a key without its instance, so what is sent is what these functions say.
import type { MessagingChannel, MessagingChannelInput } from '../../../../../lib/mysqlapi';
import { toDialable } from '../../../../../../shared/links/whatsappLink';

export type ChannelDraft = {
  kind: 'whatsapp' | 'messenger'; provider: string; label: string; displayNumber: string;
  instanceId: string; apiToken: string; wapilotKey: string; wapilotInstance: string;
  metaPhoneId: string; metaToken: string; metaWabaId: string; pageId: string; pageAccessToken: string;
  dailySendLimit: number; makeDefault: boolean;
};
export const NEW_CHANNEL: ChannelDraft = {
  kind: 'whatsapp', provider: 'green-api', label: '', displayNumber: '', instanceId: '', apiToken: '', wapilotKey: '', wapilotInstance: '',
  metaPhoneId: '', metaToken: '', metaWabaId: '', pageId: '', pageAccessToken: '', dailySendLimit: 1000, makeDefault: false,
};
/** What the form forgets once the channel is added: its identity and every secret — the kind, the provider, the limit and the default flag are the desk's choice and stay. */
export const afterAdd = (d: ChannelDraft): ChannelDraft => ({
  ...d, label: '', displayNumber: '', instanceId: '', apiToken: '', metaPhoneId: '', metaToken: '', metaWabaId: '', pageId: '', pageAccessToken: '', wapilotKey: '', wapilotInstance: '',
});

export type ChannelEdit = { label: string; displayNumber: string; instance: string; apiKey: string; metaPhoneId: string; metaWabaId: string; metaToken: string; pageId: string; pageAccessToken: string };
export const BLANK_EDIT: ChannelEdit = { label: '', displayNumber: '', instance: '', apiKey: '', metaPhoneId: '', metaWabaId: '', metaToken: '', pageId: '', pageAccessToken: '' };
/** The edit form of a channel: the saved identifiers come back filled in; the secrets never do. */
export function editOf(channel: Pick<MessagingChannel, 'credentialHints'>): ChannelEdit {
  const hints = channel.credentialHints || {};
  return { ...BLANK_EDIT, instance: hints.instance || '', metaPhoneId: hints.metaPhoneId || '', metaWabaId: hints.metaWabaId || '', pageId: hints.pageId || '' };
}

/** The credentials a new channel is sent with, by provider; the Business Account id is optional for sending (the templates list needs it). */
export function newChannelCredentials(draft: ChannelDraft): Record<string, string> {
  if (draft.kind === 'messenger') return { pageId: draft.pageId.trim(), pageAccessToken: draft.pageAccessToken.trim() };
  if (draft.provider === 'meta') {
    return { metaPhoneId: draft.metaPhoneId.trim(), metaToken: draft.metaToken.trim(), ...(draft.metaWabaId.trim() ? { metaWabaId: draft.metaWabaId.trim() } : {}) };
  }
  if (draft.provider === 'wapilot') return { apiKey: draft.wapilotKey.trim(), instance: draft.wapilotInstance.trim() };
  return { instanceId: draft.instanceId.trim(), apiToken: draft.apiToken.trim() };
}

/** What a new channel is sent as — or the sentence that says what is missing: the name first, then any empty credential. */
export function newChannelRequest(draft: ChannelDraft): { error: string } | { payload: MessagingChannelInput } {
  if (!draft.label.trim()) return { error: 'اسم القناة مطلوب' };
  const credentials = newChannelCredentials(draft);
  if (Object.values(credentials).some(v => !v)) return { error: 'أكمل بيانات الاتصال' };
  return {
    payload: {
      kind: draft.kind,
      provider: draft.kind === 'messenger' ? 'messenger' : draft.provider,
      label: draft.label.trim(),
      displayNumber: draft.displayNumber.trim() || undefined,
      credentials,
      dailySendLimit: draft.dailySendLimit,
      makeDefault: draft.makeDefault,
    },
  };
}

/**
 * Only the fields actually filled in are sent: a blank box means "leave it alone", not "clear it". The saved identifiers come back filled in, so only what differs
 * from them (and any token typed) is sent, merged into what is saved on the server: a new token needs no Phone Number ID typed again, and a channel is never deleted
 * just to change one field. A number that cannot be dialled stops the save.
 */
export function editRequest(edit: ChannelEdit, channel: Pick<MessagingChannel, 'label' | 'provider' | 'kind' | 'credentialHints'>): { error: string } | { nothing: true } | { patch: Record<string, unknown> } {
  const patch: Record<string, unknown> = {};
  if (edit.label.trim() && edit.label.trim() !== channel.label) patch.label = edit.label.trim();
  if (edit.displayNumber.trim()) {
    if (!toDialable(edit.displayNumber)) return { error: 'الرقم ده مش صالح للإرسال' };
    patch.displayNumber = edit.displayNumber.trim();
  }
  const hints = channel.credentialHints || {};
  const changed = (typed: string, saved?: string) => (typed.trim() && typed.trim() !== (saved || '') ? typed.trim() : '');
  const credentials: Record<string, string> = {};
  if (channel.provider === 'wapilot') {
    Object.assign(credentials, edit.instance.trim() && changed(edit.instance, hints.instance) ? { instance: edit.instance.trim() } : {}, edit.apiKey.trim() ? { apiKey: edit.apiKey.trim() } : {});
  } else if (channel.provider === 'meta') {
    const phoneId = changed(edit.metaPhoneId, hints.metaPhoneId);
    const wabaId = changed(edit.metaWabaId, hints.metaWabaId);
    if (phoneId) credentials.metaPhoneId = phoneId;
    if (wabaId) credentials.metaWabaId = wabaId;
    if (edit.metaToken.trim()) credentials.metaToken = edit.metaToken.trim();
  } else if (channel.kind === 'messenger') {
    const pageId = changed(edit.pageId, hints.pageId);
    if (pageId) credentials.pageId = pageId;
    if (edit.pageAccessToken.trim()) credentials.pageAccessToken = edit.pageAccessToken.trim();
  }
  if (Object.keys(credentials).length) { patch.credentials = credentials; patch.mergeCredentials = true; }
  return Object.keys(patch).length ? { patch } : { nothing: true };
}
/** The line after a saved edit: a changed credential is checked with the provider, so the desk is told to look at the channel's state. */
export const editSavedMessage = (patch: Record<string, unknown>): string => (patch.credentials ? 'اتحفظ واتفحص مع المزوّد — شوف حالة القناة' : 'تم حفظ التعديلات');

/** When there is exactly one instance on a Wapilot key, it is chosen for the desk — and the number and the name are filled in only where they are empty. */
export function onlyInstanceChosen(draft: ChannelDraft, instances: Array<{ uniqueName: string; number?: string | null; name?: string | null }>): ChannelDraft {
  if (instances.length !== 1) return draft;
  const only = instances[0];
  return { ...draft, wapilotInstance: only.uniqueName, displayNumber: draft.displayNumber || only.number || '', label: draft.label || only.name || '' };
}

/** The line after the test button: Messenger and Meta verify with the provider, the others send a message. */
export const testOkMessage = (channel: Pick<MessagingChannel, 'kind' | 'provider'>): string =>
  channel.kind === 'messenger' ? 'التوكن سليم — الصفحة متصلة' : channel.provider === 'meta' ? 'ميتا أكدت التوكن والرقم — القناة متصلة' : 'وصلت الرسالة — القناة شغالة';
/** Only a test *send* needs a number. Messenger, Meta and Wapilot verify against the provider instead, so requiring one would block the check that actually works for them. */
export const canTest = (channel: Pick<MessagingChannel, 'provider' | 'display_number'>): boolean => (channel.provider === 'green-api' ? Boolean(channel.display_number) : true);
export const toggleOkMessage = (channel: Pick<MessagingChannel, 'is_active'>): string => (channel.is_active === 1 ? 'تم إيقاف القناة' : 'تم تفعيل القناة');

/** How much of its daily limit a channel has used: whole percent, never above 100; no limit is nothing used. */
export function usedPercent(channel: Pick<MessagingChannel, 'daily_send_limit' | 'sent_today'>): number {
  const limit = channel.daily_send_limit || 0;
  return limit ? Math.min(100, Math.round((channel.sent_today / limit) * 100)) : 0;
}
export const usageTone = (percent: number): string => (percent > 85 ? 'bg-red-500' : percent > 60 ? 'bg-amber-500' : 'bg-emerald-500');

/** The company's channels (no owner) and the employees' own numbers, apart. */
export function splitChannels<C extends Pick<MessagingChannel, 'owner_staff_id'>>(channels: C[]): { company: C[]; staff: C[] } {
  return { company: channels.filter(c => !c.owner_staff_id), staff: channels.filter(c => c.owner_staff_id) };
}
