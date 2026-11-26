// «قنوات المراسلة»'s data and actions: the channels and the receiving health, adding a channel, fetching a Wapilot key's instances, and the per-channel actions
// (test, make default, switch on/off, edit, delete). Each action reports in words, and reloads the list whether it worked or not, so what is shown is what is saved.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { mysqlAdmin, type MessagingChannel, type WapilotInstance } from '../../../../../lib/mysqlapi';
import {
  afterAdd, BLANK_EDIT, editOf, editRequest, editSavedMessage, newChannelRequest, NEW_CHANNEL, onlyInstanceChosen, splitChannels, testOkMessage, toggleOkMessage,
  type ChannelDraft, type ChannelEdit,
} from './channelModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/** GET /admin/messaging/channels/health: what receiving needs, and the last thing that arrived on each channel. */
export type ChannelHealth = {
  webhooks: Record<'whatsapp' | 'messenger', { url: string; appSecret: boolean; verifyToken: boolean }>;
  channels: Record<string, { lastInboundAt: string | null; inboundThisWeek: number }>;
  /** What Meta must be given, for whoever may change the settings (api/lib/metaWebhook.js); null for the others. */
  meta: { verifyToken: string; appSecretTail: string | null; appSecretInScreen: boolean } | null;
};

export function useMessagingChannels(notify: NotifyFn) {
  const [channels, setChannels] = useState<MessagingChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [wapilotInstances, setWapilotInstances] = useState<WapilotInstance[]>([]);
  const [editId, setEditId] = useState<string | null>(null);
  const [edit, setEdit] = useState<ChannelEdit>(BLANK_EDIT);
  const [health, setHealth] = useState<ChannelHealth | null>(null);
  const [draft, setDraft] = useState<ChannelDraft>(NEW_CHANNEL);

  const load = useCallback(async () => {
    setLoading(true);
    try { setChannels(await mysqlAdmin.listMessagingChannels()); }
    catch { notify('error', 'تعذر تحميل القنوات'); }
    finally { setLoading(false); }
    // The receiving side is a second question; a failure to ask it must not hide the channels.
    mysqlAdmin.adminGet<ChannelHealth>('/admin/messaging/channels/health').then(setHealth).catch(() => setHealth(null));
  }, [notify]);
  useEffect(() => { void load(); }, [load]);

  const { company, staff } = useMemo(() => splitChannels(channels), [channels]);

  const add = async () => {
    const request = newChannelRequest(draft);
    if ('error' in request) { notify('error', request.error); return; }
    setBusyId('new');
    try {
      await mysqlAdmin.createMessagingChannel(request.payload);
      notify('success', 'تمت إضافة القناة — اختبرها عشان تتأكد');
      setShowAdd(false);
      setDraft(afterAdd);
      await load();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذرت إضافة القناة');
    } finally { setBusyId(''); }
  };

  const loadWapilotInstances = async () => {
    setBusyId('wapilot');
    try {
      const result = await mysqlAdmin.listWapilotInstances(draft.wapilotKey.trim());
      setWapilotInstances(result.instances);
      if (!result.instances.length) notify('info', 'المفتاح سليم بس مفيش نسخ عليه');
      // One instance is the common case — picking it saves a click and removes
      // the chance of leaving the field empty.
      else setDraft(d => onlyInstanceChosen(d, result.instances));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'المفتاح مرفوض');
    } finally { setBusyId(''); }
  };

  const act = async (id: string, fn: () => Promise<unknown>, okMessage: string) => {
    setBusyId(id);
    try { await fn(); notify('success', okMessage); await load(); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'فشل الإجراء'); await load(); }
    finally { setBusyId(''); }
  };

  const saveEdit = async (channel: MessagingChannel) => {
    const request = editRequest(edit, channel);
    if ('error' in request) { notify('error', request.error); return; }
    if ('nothing' in request) { notify('info', 'مفيش تغيير'); return; }
    await act(channel.id, () => mysqlAdmin.updateMessagingChannel(channel.id, request.patch), editSavedMessage(request.patch));
    setEditId(null);
    setEdit(BLANK_EDIT);
  };

  // Changing the line the institute sends from used to mean deleting the channel and adding it again — losing the daily counter and the default flag with it.
  // The API has always accepted a partial update; only the panel had no way to send one.
  const toggleEdit = (channel: MessagingChannel) => { setEdit(editOf(channel)); setEditId(id => (id === channel.id ? null : channel.id)); };
  const test = (channel: MessagingChannel) => act(channel.id, () => mysqlAdmin.testMessagingChannel(channel.id), testOkMessage(channel));
  const makeDefault = (channel: MessagingChannel) => act(channel.id, () => mysqlAdmin.setDefaultMessagingChannel(channel.id), 'أصبحت القناة الافتراضية');
  const toggleActive = (channel: MessagingChannel) => act(channel.id, () => mysqlAdmin.updateMessagingChannel(channel.id, { isActive: channel.is_active === 0 }), toggleOkMessage(channel));
  /** Saves the Meta app's secret typed in the receiving box, then reads the health again. */
  const saveAppSecret = async (appSecret: string) => {
    try {
      await mysqlAdmin.adminPut('/admin/messaging/meta-app-secret', { appSecret });
      notify('success', appSecret ? 'اتحفظ الـ App Secret' : 'اتشال الـ App Secret');
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر الحفظ'); }
  };
  const remove = (channel: MessagingChannel) => act(channel.id, () => mysqlAdmin.deleteMessagingChannel(channel.id), 'تم حذف القناة');

  return {
    loading, busyId, showAdd, setShowAdd, wapilotInstances, editId, edit, setEdit, health, draft, setDraft, company, staff,
    add, loadWapilotInstances, saveEdit, toggleEdit, test, makeDefault, toggleActive, remove, saveAppSecret,
  };
}
