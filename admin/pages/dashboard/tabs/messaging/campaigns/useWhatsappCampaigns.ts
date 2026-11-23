// «حملات الواتساب»'s data and actions: the list and the channels, the opt-out count, the courses of the audience filter, and the six things a campaign goes through —
// create, preview, send, cancel, see who received it, delete. Sending is deliberately two steps: the preview says exactly who receives it and who does not, then the
// desk commits. The audience and the pace are the server's; none of it is paged here (the preview and the recipients are asked for one campaign at a time).
import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin, type MessagingChannel, type WhatsappCampaign, type WhatsappCampaignPreview, type WhatsappCampaignRecipient } from '../../../../../lib/mysqlapi';
import { afterCreate, campaignRequest, NEW_DRAFT, sendMessage, type CampaignDraft, type CampaignSenders } from './campaignModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

export function useWhatsappCampaigns(notify: NotifyFn) {
  const [campaigns, setCampaigns] = useState<WhatsappCampaign[]>([]);
  const [channels, setChannels] = useState<MessagingChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [preview, setPreview] = useState<{ id: string; data: WhatsappCampaignPreview } | null>(null);
  // The per-recipient outcome. Loaded on demand rather than with the list: it is
  // thousands of rows and only ever looked at for one campaign at a time.
  const [recipients, setRecipients] = useState<{ id: string; data: WhatsappCampaignRecipient[] } | null>(null);
  const [draft, setDraft] = useState<CampaignDraft>(NEW_DRAFT);
  const [optOuts, setOptOuts] = useState<number | null>(null);
  const [courses, setCourses] = useState<{ id: string; title: string }[]>([]);
  // The two company numbers (customer service's, Dokki's), for naming what «تلقائي» means.
  const [senders, setSenders] = useState<CampaignSenders | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, chans] = await Promise.all([
        mysqlAdmin.listWhatsappCampaigns(),
        mysqlAdmin.listMessagingChannels('whatsapp'),
      ]);
      setCampaigns(list);
      setChannels(chans);
      mysqlAdmin.adminGet<{ total: number }>('/admin/whatsapp-campaigns/opt-outs').then(r => setOptOuts(r.total), () => setOptOuts(null));
      mysqlAdmin.adminGet<{ senders: CampaignSenders }>('/admin/messaging/senders').then(r => setSenders(r.senders), () => setSenders(null));
    } catch { notify('error', 'تعذر تحميل الحملات'); }
    finally { setLoading(false); }
  }, [notify]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!showNew || courses.length) return;
    mysqlAdmin.listAllCourses().then(rows => setCourses(rows.map(row => ({ id: String(row.id), title: String(row.title || row.name || row.id) }))), () => {});
  }, [showNew, courses.length]);

  /** Runs one action on one campaign with its row marked busy, and tells the desk if it failed. */
  const act = async (id: string, failure: string, run: () => Promise<void>) => {
    setBusyId(id);
    try { await run(); }
    catch (error) { notify('error', error instanceof Error ? error.message : failure); }
    finally { setBusyId(''); }
  };

  const create = () => {
    const request = campaignRequest(draft);
    if ('error' in request) { notify('error', request.error); return Promise.resolve(); }
    return act('new', 'تعذر إنشاء الحملة', async () => {
      await mysqlAdmin.createWhatsappCampaign(request.payload);
      notify('success', 'تم إنشاء الحملة — راجع المستقبلين قبل الإرسال');
      setShowNew(false);
      setDraft(afterCreate);
      await load();
    });
  };
  const runPreview = (id: string) => act(id, 'تعذرت المعاينة', async () => { setPreview({ id, data: await mysqlAdmin.previewWhatsappCampaign(id) }); });
  const send = (id: string) => act(id, 'تعذر الإرسال', async () => {
    notify('success', sendMessage(await mysqlAdmin.sendWhatsappCampaign(id)));
    setPreview(null);
    await load();
  });
  const cancel = (id: string) => act(id, 'تعذر الإيقاف', async () => {
    const result = await mysqlAdmin.cancelWhatsappCampaign(id);
    notify('info', `تم إيقاف ${result.stopped} رسالة لسه ما اتبعتتش`);
    await load();
  });
  const showRecipients = (id: string) => act(id, 'تعذر تحميل التفاصيل', async () => { setRecipients({ id, data: await mysqlAdmin.whatsappCampaignRecipients(id) }); });
  const remove = (id: string) => act(id, 'تعذر الحذف', async () => { await mysqlAdmin.deleteWhatsappCampaign(id); notify('success', 'تم الحذف'); await load(); });

  return {
    campaigns, channels, loading, busyId, showNew, setShowNew, preview, setPreview, recipients, setRecipients, draft, setDraft, optOuts, courses, senders,
    load, create, runPreview, send, cancel, showRecipients, remove,
  };
}
