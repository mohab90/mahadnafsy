import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, Loader2, RefreshCw, Save, Send, XCircle } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useSiteData } from '../../../../context/SiteDataContext';
import { cairoDateTime } from '../../../../../shared/cairoDate';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import { explain } from './health/healthModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type Senders = {
  customerServiceChannelId: string | null;
  dokkiChannelId: string | null;
  paymentConfirmed: { enabled: boolean; template: string; onlineNewTemplate: string };
};
type Channel = { id: string; label: string; number: string; status: string; isActive: boolean };
type LogRow = { id: string; status: string; recipient: string; last_error: string | null; created_at: string; sent_at: string | null; client_name: string | null; client_code: string | null; branch: string | null; channel_id: string | null };
type State = { senders: Senders; defaults: { confirmed: string; onlineNew: string }; channels: Channel[]; log: { rows: LogRow[]; totals: { sent: number; failed: number; waiting: number } } };

const STATUS: Record<string, { label: string; cls: string }> = {
  sent: { label: 'اتبعتت', cls: 'bg-emerald-50 text-emerald-700' },
  pending: { label: 'مستنية دورها', cls: 'bg-amber-50 text-amber-700' },
  processing: { label: 'بتتبعت', cls: 'bg-amber-50 text-amber-700' },
  failed: { label: 'فشلت — هتتعاد', cls: 'bg-rose-50 text-rose-700' },
  dead: { label: 'فشلت نهائياً', cls: 'bg-rose-100 text-rose-800' },
};
// The provider's own words stay in the hover; the screen says it in Arabic.
const reasonOf = (error: string) => { const said = explain(error); return said === error ? 'المزود رفض الرسالة' : said; };
const PLACEHOLDERS = '{الاسم} {الكورس} {المبلغ} — وفي رسالة العميل الجديد كمان {الرابط} {الأيام}';

/**
 * «الإرسال التلقائي» (19 Nov 2026): the number customer service writes from and the number Dokki writes from, the WhatsApp to a
 * client whose payment is confirmed (with the personal link to the site for a new online client), and what the last ones did.
 */
export function AutoSendersPanel({ notify }: { notify: NotifyFn }) {
  const { isAdmin } = useSiteData();
  const [state, setState] = useState<State | null>(null);
  const [draft, setDraft] = useState<Senders | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await mysqlAdmin.adminGet<State>('/admin/messaging/senders');
      setState(next);
      setDraft(next.senders);
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذّر تحميل الإعدادات'); }
  }, [notify]);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      await mysqlAdmin.adminPut('/admin/messaging/senders', draft);
      notify('success', 'الإعدادات اتحفظت');
      await load();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذّر الحفظ'); } finally { setBusy(false); }
  };

  if (!state || !draft) return <div className="flex justify-center py-10 text-gray-400"><Loader2 className="animate-spin" /></div>;
  const channelName = (id: string | null) => {
    const found = state.channels.find(channel => channel.id === id);
    return found ? `${found.label}${found.number ? ` (${found.number})` : ''}` : 'الرقم الافتراضي';
  };
  const pick = (key: 'customerServiceChannelId' | 'dokkiChannelId', label: string, hint: string) => (
    <label className="block rounded-xl border border-gray-200 bg-white p-3">
      <span className="block text-sm font-bold text-gray-800">{label}</span>
      <span className="mb-2 block text-xs text-gray-500">{hint}</span>
      <select disabled={!isAdmin} value={draft[key] || ''} onChange={event => setDraft({ ...draft, [key]: event.target.value || null })}
        className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm">
        <option value="">الرقم الافتراضي للشركة</option>
        {state.channels.map(channel => (
          <option key={channel.id} value={channel.id}>{channel.label}{channel.number ? ` — ${channel.number}` : ''}{channel.status !== 'connected' ? ' (مش متصل)' : ''}</option>
        ))}
      </select>
    </label>
  );
  const template = (key: 'template' | 'onlineNewTemplate', label: string) => (
    <label className="block">
      <span className="mb-1 block text-xs font-bold text-gray-700">{label}</span>
      <textarea disabled={!isAdmin} rows={4} value={draft.paymentConfirmed[key]}
        onChange={event => setDraft({ ...draft, paymentConfirmed: { ...draft.paymentConfirmed, [key]: event.target.value } })}
        className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm leading-relaxed" />
    </label>
  );

  return (
    <div className="space-y-4" dir="rtl">
      <div className="rounded-2xl bg-gradient-to-l from-emerald-600 to-teal-600 p-5 text-white">
        <h2 className="flex items-center gap-2 text-xl font-bold"><Send size={20} /> الإرسال التلقائي</h2>
        <p className="mt-1 text-sm text-emerald-50">أنهي رقم بيكلم عملاء خدمة العملاء، وأنهي رقم بيكلم عملاء الدقي — والرسالة اللي بتروح أول ما دفعة العميل تتأكد.</p>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {pick('customerServiceChannelId', 'رقم خدمة العملاء', 'بيبعت لكل العملاء ما عدا الدقي (الأونلاين والباقي)، وبيبعت إشعارات اللايفات.')}
        {pick('dokkiChannelId', 'رقم الدقي', 'بيبعت لعملاء فرع الدقي بس.')}
      </div>

      <div className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
        <label className="flex items-center gap-2 text-sm font-bold text-gray-800">
          <input type="checkbox" disabled={!isAdmin} checked={draft.paymentConfirmed.enabled}
            onChange={event => setDraft({ ...draft, paymentConfirmed: { ...draft.paymentConfirmed, enabled: event.target.checked } })} />
          ابعت واتساب للعميل أول ما دفعته تتأكد
        </label>
        <p className="text-xs text-gray-500">
          مرة واحدة لكل دفعة، من رقم فرعه، ومش بتتبعت لرقم كتب «ستوب». لما تكون شغالة بتحل محل رسالة «تم تأكيد دفعتك» القديمة. وكمان لازم نوع «الدفع» يكون مفتوح في «صحة الرسايل».
        </p>
        {template('template', 'الرسالة العادية')}
        {template('onlineNewTemplate', 'رسالة عميل أونلاين جديد (فيها رابط تفعيل حسابه على الموقع)')}
        <p className="text-[11px] text-gray-400">تقدر تستخدم: {PLACEHOLDERS}. الرابط شخصي، صالح أسبوع، وبيتستخدم مرة واحدة.</p>
        {isAdmin ? (
          <button type="button" disabled={busy} onClick={() => void save()}
            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} حفظ
          </button>
        ) : <p className="text-xs font-bold text-amber-700">التغيير للإدارة بس.</p>}
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="font-bold text-gray-800">آخر الرسايل التلقائية</p>
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-emerald-700"><CheckCircle2 size={12} /> اتبعتت {state.log.totals.sent}</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-amber-700"><Clock size={12} /> مستنية {state.log.totals.waiting}</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-1 text-rose-700"><XCircle size={12} /> فشلت {state.log.totals.failed}</span>
            <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 text-gray-600 hover:bg-gray-50"><RefreshCw size={12} /> تحديث</button>
          </div>
        </div>
        {state.log.rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-gray-400">لسه مفيش رسايل تلقائية.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 text-gray-500">
                <tr>
                  <th className="px-2 py-1.5 text-right">العميل</th>
                  <th className="px-2 py-1.5 text-right">الرقم</th>
                  <th className="px-2 py-1.5 text-right">من رقم</th>
                  <th className="px-2 py-1.5 text-right">الحالة</th>
                  <th className="px-2 py-1.5 text-right">الوقت</th>
                </tr>
              </thead>
              <tbody>
                {state.log.rows.map(row => (
                  <tr key={row.id} className="border-t border-gray-100">
                    <td className="px-2 py-1.5 font-bold text-gray-800">{row.client_name || '—'} <span className="font-normal text-gray-400">{row.client_code || ''}</span></td>
                    <td className="px-2 py-1.5" dir="ltr">{phoneShown(row.recipient)}</td>
                    <td className="px-2 py-1.5 text-gray-600">{channelName(row.channel_id)}</td>
                    <td className="px-2 py-1.5">
                      <span className={`rounded-full px-2 py-0.5 font-bold ${STATUS[row.status]?.cls || 'bg-gray-100 text-gray-600'}`}>{STATUS[row.status]?.label || 'غير معروفة'}</span>
                      {row.last_error && row.status !== 'sent' && <span title={row.last_error} className="mr-1 text-[10px] text-rose-600">{reasonOf(row.last_error)}</span>}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-gray-500">{cairoDateTime(row.sent_at || row.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
