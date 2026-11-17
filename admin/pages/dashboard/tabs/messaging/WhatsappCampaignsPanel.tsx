import { useCallback, useEffect, useState } from 'react';
import {
  Megaphone, Plus, Eye, Send, XCircle, Trash2, Loader2, Users, Clock, AlertTriangle, CheckCircle2,
} from 'lucide-react';
import {
  mysqlAdmin,
  type WhatsappCampaign, type WhatsappCampaignPreview, type MessagingChannel,
  type WhatsappCampaignRecipient,
} from '../../../../lib/mysqlapi';
import { cairoInputToUtc } from '../../../../../shared/cairoDate';
import { CampaignTemplatePicker, templatePreview, type TemplateChoice } from './CampaignTemplatePicker';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

const STATUS_LABEL: Record<WhatsappCampaign['status'], string> = {
  draft: 'مسودة', scheduled: 'مجدولة', sending: 'جاري الإرسال',
  sent: 'تم الإرسال', failed: 'فشلت', cancelled: 'ملغاة',
};
const STATUS_STYLE: Record<WhatsappCampaign['status'], string> = {
  draft: 'bg-gray-100 text-gray-600',
  scheduled: 'bg-blue-100 text-blue-700',
  sending: 'bg-amber-100 text-amber-700',
  sent: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-red-100 text-red-700',
  cancelled: 'bg-gray-200 text-gray-500',
};

const RECIPIENT_LABEL: Record<string, string> = {
  queued: 'في الطابور', sent: 'وصلت', failed: 'فشلت', skipped: 'مستبعد',
};
const RECIPIENT_STYLE: Record<string, string> = {
  queued: 'bg-blue-100 text-blue-700',
  sent: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-red-100 text-red-700',
  skipped: 'bg-gray-200 text-gray-600',
};

const AUDIENCE_LABEL: Record<string, string> = {
  leads: 'العملاء المحتملون', subscribers: 'المشتركون', all: 'الكل',
  manual: 'قائمة يدوية', segment: 'شريحة مخصصة',
};

/**
 * Composing and sending a WhatsApp campaign.
 *
 * The preview is the centre of this screen, not a nicety. A blast cannot be
 * recalled and a bad one costs the number its reputation, so sending is
 * deliberately two steps: see exactly who receives it and who does not, then
 * commit.
 */
export function WhatsappCampaignsPanel({ notify }: { notify: NotifyFn }) {
  const [campaigns, setCampaigns] = useState<WhatsappCampaign[]>([]);
  const [channels, setChannels] = useState<MessagingChannel[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [preview, setPreview] = useState<{ id: string; data: WhatsappCampaignPreview } | null>(null);
  // The per-recipient outcome. Loaded on demand rather than with the list: it is
  // thousands of rows and only ever looked at for one campaign at a time.
  const [recipients, setRecipients] = useState<{ id: string; data: WhatsappCampaignRecipient[] } | null>(null);

  const [draft, setDraft] = useState({
    name: '', messageTemplate: '', audience: 'leads' as WhatsappCampaign['audience'],
    channelId: '', throttlePerMinute: 60, scheduledAt: '',
    // The company number on the official API sends approved templates only.
    mode: 'template' as 'template' | 'text', template: null as TemplateChoice,
    status: '', source: '', courseId: '',
  });
  const [optOuts, setOptOuts] = useState<number | null>(null);
  const [courses, setCourses] = useState<{ id: string; title: string }[]>([]);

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
    } catch { notify('error', 'تعذر تحميل الحملات'); }
    finally { setLoading(false); }
  }, [notify]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!showNew || courses.length) return;
    mysqlAdmin.listAllCourses().then(rows => setCourses(rows.map(row => ({ id: String(row.id), title: String(row.title || row.name || row.id) }))), () => {});
  }, [showNew, courses.length]);

  const create = async () => {
    if (!draft.name.trim()) { notify('error', 'اسم الحملة مطلوب'); return; }
    const template = draft.mode === 'template' ? draft.template : null;
    if (draft.mode === 'template' && !template) { notify('error', 'اختار القالب'); return; }
    const messageTemplate = template ? templatePreview(template) : draft.messageTemplate.trim();
    if (!messageTemplate) { notify('error', 'نص الرسالة مطلوب'); return; }
    const audienceFilter: Record<string, string> = {};
    if (draft.status.trim()) audienceFilter.status = draft.status.trim();
    if (draft.source.trim()) audienceFilter.source = draft.source.trim();
    if (draft.courseId) audienceFilter.courseId = draft.courseId;
    setBusyId('new');
    try {
      await mysqlAdmin.createWhatsappCampaign({
        name: draft.name.trim(),
        messageTemplate,
        templateName: template?.name || null,
        templateLanguage: template?.language || null,
        templateParams: template?.params || [],
        audienceFilter: Object.keys(audienceFilter).length ? audienceFilter : undefined,
        audience: draft.audience,
        channelId: draft.channelId || null,
        throttlePerMinute: draft.throttlePerMinute,
        // Typed on the Cairo clock. The sender reads scheduled_at as UTC, so
        // stored as typed, a campaign set for 20:00 went out at 23:00.
        scheduledAt: draft.scheduledAt ? cairoInputToUtc(draft.scheduledAt) : null,
      });
      notify('success', 'تم إنشاء الحملة — راجع المستقبلين قبل الإرسال');
      setShowNew(false);
      setDraft(d => ({ ...d, name: '', messageTemplate: '', scheduledAt: '', template: null, status: '', source: '', courseId: '' }));
      await load();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر إنشاء الحملة');
    } finally { setBusyId(''); }
  };

  const runPreview = async (id: string) => {
    setBusyId(id);
    try {
      setPreview({ id, data: await mysqlAdmin.previewWhatsappCampaign(id) });
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذرت المعاينة');
    } finally { setBusyId(''); }
  };

  const send = async (id: string) => {
    setBusyId(id);
    try {
      const result = await mysqlAdmin.sendWhatsappCampaign(id);
      notify('success', result.scheduled
        ? `اتجدولت لـ ${(result.total ?? result.queued).toLocaleString('ar-EG-u-nu-latn')} شخص على دفعات — هتبدأ في الموعد المحدد وتاخد ${result.estimatedMinutes} دقيقة تقريباً`
        : `بتتبعت لـ ${(result.total ?? result.queued).toLocaleString('ar-EG-u-nu-latn')} شخص على دفعات — هتخلص خلال ${result.estimatedMinutes} دقيقة تقريباً`);
      setPreview(null);
      await load();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر الإرسال');
    } finally { setBusyId(''); }
  };

  const cancel = async (id: string) => {
    setBusyId(id);
    try {
      const result = await mysqlAdmin.cancelWhatsappCampaign(id);
      notify('info', `تم إيقاف ${result.stopped} رسالة لسه ما اتبعتتش`);
      await load();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر الإيقاف');
    } finally { setBusyId(''); }
  };

  const showRecipients = async (id: string) => {
    setBusyId(id);
    try { setRecipients({ id, data: await mysqlAdmin.whatsappCampaignRecipients(id) }); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحميل التفاصيل'); }
    finally { setBusyId(''); }
  };

  const remove = async (id: string) => {
    setBusyId(id);
    try { await mysqlAdmin.deleteWhatsappCampaign(id); notify('success', 'تم الحذف'); await load(); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر الحذف'); }
    finally { setBusyId(''); }
  };

  const connectedChannels = channels.filter(c => c.isConnected && c.is_active === 1);

  return (
    <div className="space-y-5" dir="rtl">
      <div className="bg-gradient-to-l from-emerald-600 to-teal-600 rounded-2xl p-5 text-white flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2"><Megaphone size={22} />حملات الواتساب</h2>
          <p className="text-emerald-50 text-sm mt-1">رسائل تسويقية مجدولة بإيقاع آمن على الرقم</p>
          {optOuts !== null && <p className="text-emerald-100 text-xs mt-1">{optOuts} رقم طلبوا يوقفوا الرسائل — مش بيتبعتلهم.</p>}
        </div>
        <button
          onClick={() => setShowNew(v => !v)}
          className="flex items-center gap-2 px-4 py-2 bg-white/15 hover:bg-white/25 rounded-xl text-sm font-bold transition"
        >
          <Plus size={16} />حملة جديدة
        </button>
      </div>

      {connectedChannels.length === 0 && !loading && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3">
          <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="text-sm text-amber-800">
            مفيش أي قناة واتساب متصلة. اربط قناة من «قنوات المراسلة» واختبرها الأول، وبعدها الحملات هتقدر تشتغل.
          </p>
        </div>
      )}

      {showNew && (
        <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-4">
          <h3 className="font-bold text-gray-800 text-sm">حملة جديدة</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">اسم الحملة</label>
              <input
                value={draft.name} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))}
                placeholder="عرض دبلومة الصحة النفسية"
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">الجمهور</label>
              <select
                value={draft.audience}
                onChange={e => setDraft(d => ({ ...d, audience: e.target.value as WhatsappCampaign['audience'] }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm bg-white"
              >
                <option value="leads">العملاء المحتملون</option>
                <option value="subscribers">المشتركون</option>
                <option value="all">الكل</option>
              </select>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {draft.audience !== 'subscribers' && (
                  <>
                    <input value={draft.status} onChange={e => setDraft(d => ({ ...d, status: e.target.value }))}
                      placeholder="حالة الليد (اختياري)" className="rounded-lg border border-gray-300 px-2 py-1.5 text-xs" />
                    <input value={draft.source} onChange={e => setDraft(d => ({ ...d, source: e.target.value }))}
                      placeholder="المصدر (اختياري)" className="rounded-lg border border-gray-300 px-2 py-1.5 text-xs" />
                  </>
                )}
                {draft.audience !== 'leads' && (
                  <select value={draft.courseId} onChange={e => setDraft(d => ({ ...d, courseId: e.target.value }))}
                    className="col-span-2 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs">
                    <option value="">المشتركين في أي كورس</option>
                    {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
                  </select>
                )}
              </div>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">تُرسل من</label>
              <select
                value={draft.channelId}
                onChange={e => setDraft(d => ({ ...d, channelId: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm bg-white"
              >
                <option value="">القناة الافتراضية للشركة</option>
                {connectedChannels.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.label}{c.ownerName ? ` — ${c.ownerName}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">السرعة (رسالة/دقيقة)</label>
              <input
                type="number" min={1} max={600} value={draft.throttlePerMinute}
                onChange={e => setDraft(d => ({ ...d, throttlePerMinute: Number(e.target.value) || 60 }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono"
              />
              <p className="text-[11px] text-gray-500 mt-1">
                كل ما قلّت، كل ما كان أأمن على الرقم. 60 رقم معقول.
              </p>
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-semibold text-gray-700 mb-1">وقت البدء (اختياري)</label>
              <input
                type="datetime-local"
                value={draft.scheduledAt}
                onChange={e => setDraft(d => ({ ...d, scheduledAt: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm"
              />
              <p className="text-[11px] text-gray-500 mt-1">
                سيبها فاضية عشان تبدأ فوراً بعد المعاينة. لو حددت وقت، الرسايل هتستنى لحد الوقت ده.
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            {(['template', 'text'] as const).map(mode => (
              <button key={mode} type="button" onClick={() => setDraft(d => ({ ...d, mode }))}
                className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${draft.mode === mode ? 'border-emerald-400 bg-emerald-50 text-emerald-700' : 'border-gray-200 text-gray-500'}`}>
                {mode === 'template' ? 'قالب متوافق عليه (رقم الشركة الرسمي)' : 'نص حر (أرقام غير رسمية)'}
              </button>
            ))}
          </div>

          {draft.mode === 'template' ? (
            <CampaignTemplatePicker value={draft.template} onChange={template => setDraft(d => ({ ...d, template }))} />
          ) : (
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1">نص الرسالة</label>
            <textarea
              value={draft.messageTemplate}
              onChange={e => setDraft(d => ({ ...d, messageTemplate: e.target.value }))}
              rows={4}
              placeholder={'أهلاً {{name}} 👋\nعندنا عرض جديد على دبلومة الصحة النفسية...'}
              className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm leading-relaxed"
            />
            <p className="text-[11px] text-gray-500 mt-1">
              متغيرات متاحة: <code className="bg-gray-100 px-1 rounded">{'{{name}}'}</code>{' '}
              <code className="bg-gray-100 px-1 rounded">{'{{clientCode}}'}</code>{' '}
              <code className="bg-gray-100 px-1 rounded">{'{{status}}'}</code>
            </p>
          </div>
          )}

          <div className="flex justify-end gap-2">
            <button onClick={() => setShowNew(false)}
              className="px-4 py-2 border border-gray-200 text-gray-600 rounded-xl text-sm font-bold hover:bg-gray-50 transition">
              إلغاء
            </button>
            <button onClick={create} disabled={busyId === 'new'}
              className="flex items-center gap-2 px-5 py-2 bg-emerald-600 text-white rounded-xl text-sm font-bold hover:bg-emerald-700 transition disabled:opacity-50">
              {busyId === 'new' ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}إنشاء
            </button>
          </div>
        </div>
      )}

      {/* Preview — the review step before anything is sent */}
      {preview && (
        <div className="bg-white border-2 border-emerald-300 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="font-bold text-gray-800 text-sm flex items-center gap-2">
              <Eye size={16} className="text-emerald-600" />معاينة قبل الإرسال
            </h3>
            <button onClick={() => setPreview(null)} className="text-xs text-gray-400 hover:text-gray-700">إغلاق</button>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-emerald-50 rounded-xl p-3">
              <p className="text-[11px] text-emerald-700 flex items-center gap-1"><Users size={12} />هيستقبلوا</p>
              <p className="text-xl font-bold text-emerald-800 font-mono">{preview.data.recipientCount}</p>
            </div>
            <div className="bg-gray-50 rounded-xl p-3">
              <p className="text-[11px] text-gray-500">مستبعدين</p>
              <p className="text-xl font-bold text-gray-700 font-mono">{preview.data.skippedCount}</p>
            </div>
            <div className="bg-blue-50 rounded-xl p-3">
              <p className="text-[11px] text-blue-700 flex items-center gap-1"><Clock size={12} />المدة</p>
              <p className="text-xl font-bold text-blue-800 font-mono">~{preview.data.estimatedMinutes} د</p>
            </div>
            {preview.data.capReached && (
              <div className="bg-amber-50 rounded-xl p-3">
                <p className="text-[11px] text-amber-700">العدد تقريبي</p>
                <p className="text-xs font-bold text-amber-800 mt-1">قبل شيل المكرر واللي لغوا الاشتراك — هتتبعت للكل على دفعات</p>
              </div>
            )}
          </div>

          {preview.data.samples.length > 0 && (
            <div>
              <p className="text-xs font-bold text-gray-600 mb-2">أمثلة على الرسالة كما ستصل:</p>
              <div className="space-y-2">
                {preview.data.samples.map((sample, i) => (
                  <div key={i} className="bg-emerald-50 border border-emerald-100 rounded-xl p-3">
                    <p className="text-[11px] text-emerald-700 font-mono mb-1">+{sample.phone} · {sample.name || '—'}</p>
                    <p className="text-sm text-gray-800 whitespace-pre-wrap">{sample.message}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {preview.data.skipReasons.length > 0 && (
            <div>
              <p className="text-xs font-bold text-gray-600 mb-2">ليه استبعدنا ناس:</p>
              <div className="max-h-40 overflow-y-auto space-y-1">
                {preview.data.skipReasons.map((row, i) => (
                  <div key={i} className="flex items-center justify-between gap-2 text-xs bg-gray-50 rounded-lg px-3 py-1.5">
                    <span className="text-gray-600 truncate">{row.name || row.phone}</span>
                    <span className="text-gray-400 shrink-0">{row.reason}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              onClick={() => send(preview.id)}
              disabled={busyId === preview.id || preview.data.recipientCount === 0}
              className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 text-white rounded-xl text-sm font-bold hover:bg-emerald-700 transition disabled:opacity-50"
            >
              {busyId === preview.id ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              أرسل لـ {preview.data.recipientCount} شخص
            </button>
          </div>
        </div>
      )}

      {/* List */}
      {loading ? (
        <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center text-gray-400">
          <Loader2 className="animate-spin mx-auto mb-2" size={22} />جاري التحميل...
        </div>
      ) : campaigns.length === 0 ? (
        <p className="text-sm text-gray-400 bg-white border border-gray-100 rounded-2xl p-8 text-center">
          مفيش حملات لسه
        </p>
      ) : (
        <div className="space-y-3">
          {campaigns.map(campaign => {
            const busy = busyId === campaign.id;
            const editable = ['draft', 'scheduled', 'failed'].includes(campaign.status);
            return (
              <div key={campaign.id} className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-gray-800 text-sm">{campaign.name}</span>
                      <span className={`text-[11px] px-2 py-0.5 rounded font-bold ${STATUS_STYLE[campaign.status]}`}>
                        {STATUS_LABEL[campaign.status]}
                      </span>
                      <span className="text-[11px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded">
                        {AUDIENCE_LABEL[campaign.audience] || campaign.audience}
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 mt-1 line-clamp-2 whitespace-pre-wrap">{campaign.message_template}</p>
                  </div>
                  {campaign.status === 'sent' && (
                    <CheckCircle2 size={18} className="text-emerald-500 shrink-0" />
                  )}
                </div>

                {campaign.recipient_count > 0 && <CampaignFunnel campaign={campaign} />}

                <div className="flex flex-wrap gap-2">
                  {editable && (
                    <button
                      onClick={() => runPreview(campaign.id)} disabled={busy}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-bold hover:bg-emerald-100 transition disabled:opacity-40"
                    >
                      {busy ? <Loader2 size={12} className="animate-spin" /> : <Eye size={12} />}معاينة وإرسال
                    </button>
                  )}
                  {campaign.status === 'sending' && (
                    <button
                      onClick={() => cancel(campaign.id)} disabled={busy}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-red-50 text-red-600 rounded-lg text-xs font-bold hover:bg-red-100 transition disabled:opacity-40"
                    >
                      <XCircle size={12} />إيقاف الإرسال
                    </button>
                  )}
                  {campaign.recipient_count > 0 && (
                    <button
                      onClick={() => showRecipients(campaign.id)} disabled={busy}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-sky-50 text-sky-700 rounded-lg text-xs font-bold hover:bg-sky-100 transition disabled:opacity-40"
                    >
                      <Users size={12} />مين استلم ومين لأ
                    </button>
                  )}
                  {editable && (
                    <button
                      onClick={() => remove(campaign.id)} disabled={busy}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-50 text-gray-500 rounded-lg text-xs font-bold hover:bg-gray-100 transition disabled:opacity-40"
                    >
                      <Trash2 size={12} />حذف
                    </button>
                  )}
                </div>

                {/* Per-recipient outcome — answers "why didn't Ahmed get it?" */}
                {recipients?.id === campaign.id && (
                  <div className="border-t border-gray-100 pt-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold text-gray-600">
                        {recipients.data.length} مستقبل
                      </p>
                      <button onClick={() => setRecipients(null)} className="text-xs text-gray-400 hover:text-gray-700">
                        إغلاق
                      </button>
                    </div>
                    <div className="max-h-64 overflow-y-auto space-y-1">
                      {recipients.data.map(row => (
                        <div key={row.id} className="flex items-center justify-between gap-2 text-xs bg-gray-50 rounded-lg px-3 py-1.5">
                          <span className="text-gray-700 truncate">{row.name || row.phone}</span>
                          <span className="flex items-center gap-2 shrink-0">
                            {row.skip_reason && <span className="text-gray-400">{row.skip_reason}</span>}
                            {row.last_error && !row.skip_reason && (
                              <span className="text-red-500 truncate max-w-[12rem]" title={row.last_error}>
                                {row.last_error}
                              </span>
                            )}
                            {row.replied ? <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 font-bold">رد</span>
                              : row.was_read ? <span className="text-sky-600 font-bold" title="اتقرت">✓✓ اتقرت</span>
                                : row.delivered ? <span className="text-gray-500" title="وصلت">✓✓ وصلت</span> : null}
                            <span className={`px-2 py-0.5 rounded font-bold ${RECIPIENT_STYLE[row.status]}`}>
                              {RECIPIENT_LABEL[row.status]}
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * How far the campaign got: queued → sent → delivered → read → replied, each
 * as a share of who it was sent to. Delivered and read are WhatsApp's own
 * receipts; replied is the customer writing back to the company number after
 * the message went out.
 */
function CampaignFunnel({ campaign }: { campaign: WhatsappCampaign }) {
  const sent = campaign.sent_count;
  const pct = (n: number) => (sent > 0 ? Math.round((n / sent) * 100) : 0);
  const steps: [string, number, string][] = [
    ['اتبعتت', sent, 'bg-emerald-500'],
    ['وصلت', campaign.delivered_count || 0, 'bg-teal-500'],
    ['اتقرت', campaign.read_count || 0, 'bg-sky-500'],
    ['ردوا', campaign.replied_count || 0, 'bg-violet-500'],
  ];
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-4 gap-2">
        {steps.map(([label, value, tone], i) => (
          <div key={label} className="rounded-lg bg-gray-50 px-2 py-1.5">
            <div className="flex items-baseline justify-between gap-1">
              <span className="text-[10px] font-bold text-gray-500">{label}</span>
              <span className="text-[10px] tabular-nums text-gray-400">{i === 0 ? `من ${campaign.recipient_count}` : `${pct(value)}%`}</span>
            </div>
            <p className="text-sm font-black tabular-nums text-gray-900">{value}</p>
            <div className="mt-1 h-1 rounded-full bg-gray-200 overflow-hidden">
              <div className={`h-full ${tone}`} style={{ width: `${i === 0 ? (campaign.recipient_count ? Math.round((sent / campaign.recipient_count) * 100) : 0) : pct(value)}%` }} />
            </div>
          </div>
        ))}
      </div>
      {(campaign.fail_count > 0 || campaign.skipped_count > 0) && (
        <p className="text-[11px] text-gray-500">
          {campaign.fail_count > 0 && <span className="text-red-600">فشلت {campaign.fail_count}</span>}
          {campaign.fail_count > 0 && campaign.skipped_count > 0 && ' · '}
          {campaign.skipped_count > 0 && <span>مستبعدين {campaign.skipped_count} (ألغوا الاشتراك أو رقم غلط أو مكرر)</span>}
        </p>
      )}
    </div>
  );
}
