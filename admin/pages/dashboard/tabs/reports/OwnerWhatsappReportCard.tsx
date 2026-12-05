import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Save, Send } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';

type Settings = { enabled: boolean; phones: string[]; hour: number; parts: string[]; note: string; preview?: string; allParts?: Array<{ key: string; label: string }>; noteMax?: number };
type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * «التقرير اليومي على واتساب» (api/lib/ownerDailyReport.js): the numbers it goes to, the hour it leaves, the parts it carries, a line of the owner's own — and, beside
 * them, the message exactly as it would go now, redrawn as parts are ticked (5 Dec 2026: «محتاج اشوف شكل الرساله اليومية ... واطورها واعدلها»).
 * Nothing is sent until a number is saved and the report switched on, or «ابعت دلوقتي» is pressed.
 */
export function OwnerWhatsappReportCard({ notify }: { notify: Notify }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [phones, setPhones] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState('');
  const first = useRef(true);

  useEffect(() => {
    let cancelled = false;
    mysqlAdmin.adminGet<Settings>('/admin/reports/whatsapp')
      .then(data => { if (!cancelled) { setSettings(data); setPhones(data.phones.join('، ')); setPreview(data.preview || ''); } })
      .catch(error => notify('error', error instanceof Error ? error.message : 'تعذر تحميل إعدادات التقرير'));
    return () => { cancelled = true; };
  }, [notify]);

  // The preview follows the ticks and the note, half a second after the last change.
  const parts = settings?.parts.join(',');
  const note = settings?.note;
  useEffect(() => {
    if (parts === undefined) return undefined;
    if (first.current) { first.current = false; return undefined; }
    const timer = setTimeout(() => {
      mysqlAdmin.adminPost<{ preview: string }>('/admin/reports/whatsapp/preview', { parts: parts ? parts.split(',') : [], note })
        .then(result => setPreview(result.preview)).catch(() => setPreview('تعذّر تحديث شكل الرسالة — جرّب تاني'));
    }, 500);
    return () => clearTimeout(timer);
  }, [parts, note]);

  if (!settings) return null;

  const save = async () => {
    setBusy(true);
    try {
      const saved = await mysqlAdmin.adminPut<Settings & { ok: boolean }>('/admin/reports/whatsapp', { enabled: settings.enabled, hour: settings.hour, phones, parts: settings.parts, note: settings.note });
      setSettings(prev => ({ ...saved, allParts: prev?.allParts, noteMax: prev?.noteMax }));
      setPreview(saved.preview || '');
      notify('success', saved.enabled ? `اتحفظ — التقرير هيوصل كل يوم الساعة ${saved.hour}:00` : 'اتحفظ — التقرير اليومي مقفول');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر الحفظ');
    } finally { setBusy(false); }
  };

  const sendNow = async () => {
    setBusy(true);
    try {
      const result = await mysqlAdmin.adminPost<{ sent: number; results?: { phone: string; ok: boolean; reason?: string }[] }>('/admin/reports/whatsapp/send-now', {});
      const failed = (result.results || []).filter(item => !item.ok);
      notify(result.sent ? 'success' : 'error', result.sent
        ? `اتبعت لـ ${result.sent} رقم`
        : `ماوصلش: ${failed.map(item => `${item.phone} (${item.reason || 'فشل'})`).join('، ') || 'مفيش أرقام'}`);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر الإرسال');
    } finally { setBusy(false); }
  };

  const allKeys = (settings.allParts || []).map(part => part.key);
  const toggle = (key: string) => setSettings({ ...settings, parts: settings.parts.includes(key) ? settings.parts.filter(k => k !== key) : allKeys.filter(k => k === key || settings.parts.includes(k)) });

  return (
    <section className="grid gap-4 rounded-2xl border border-emerald-200 bg-white p-4 lg:grid-cols-2" data-testid="owner-whatsapp-report">
      <div className="space-y-3">
        <h4 className="flex items-center gap-1.5 text-sm font-bold text-gray-800"><MessageCircle size={15} className="text-emerald-600" /> الرسالة اليومية على واتساب</h4>
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-gray-600">الأرقام اللي بتوصلها (لحد 5، بينهم فاصلة)</span>
          <input value={phones} dir="ltr" onChange={event => setPhones(event.target.value)} placeholder="01xxxxxxxxx"
            className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm" />
        </label>
        <div className="flex flex-wrap items-end gap-4">
          <label className="block">
            <span className="mb-1 block text-xs font-bold text-gray-600">الساعة (القاهرة) — اليوم بيقفل 7 م</span>
            <select value={settings.hour} onChange={event => setSettings({ ...settings, hour: Number(event.target.value) })}
              className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm">
              {Array.from({ length: 5 }, (_, index) => index + 19).map(hour => <option key={hour} value={hour}>{String(hour).padStart(2, '0')}:00</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm font-bold text-gray-700">
            <input type="checkbox" checked={settings.enabled} onChange={event => setSettings({ ...settings, enabled: event.target.checked })} className="h-4 w-4" />
            يتبعت كل يوم
          </label>
        </div>
        {settings.allParts && (
          <div>
            <span className="mb-1 block text-xs font-bold text-gray-600">الرسالة فيها إيه</span>
            <div className="flex flex-wrap gap-1.5">
              {settings.allParts.map(part => {
                const on = settings.parts.includes(part.key);
                return (
                  <label key={part.key} className={`flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold ${on ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-gray-200 bg-white text-gray-400'}`}>
                    <input type="checkbox" checked={on} className="h-3 w-3" onChange={() => toggle(part.key)} />
                    {part.label}
                  </label>
                );
              })}
            </div>
          </div>
        )}
        <label className="block">
          <span className="mb-1 block text-xs font-bold text-gray-600">سطر منك في آخر الرسالة (اختياري)</span>
          <textarea value={settings.note} maxLength={settings.noteMax || 300} rows={2} onChange={event => setSettings({ ...settings, note: event.target.value })}
            placeholder="مثلاً: تذكير — اجتماع الفريق الساعة 11 الصبح" className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm" />
        </label>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void save()}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60"><Save size={14} /> حفظ</button>
          <button type="button" disabled={busy || !settings.phones.length} onClick={() => void sendNow()}
            className="flex items-center gap-1.5 rounded-xl border border-emerald-300 px-4 py-2 text-sm font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"><Send size={14} /> ابعت تقرير النهارده دلوقتي</button>
        </div>
        <p className="text-[11px] text-gray-400">الشكل اللي جنبك بيتغير وانت بتعلّم؛ اللي بيتبعت هو المحفوظ — دوس «حفظ» بعد أي تعديل.</p>
      </div>
      <div>
        <span className="mb-1 block text-xs font-bold text-gray-600">شكل الرسالة النهارده</span>
        <pre className="max-h-[520px] overflow-auto whitespace-pre-wrap rounded-xl bg-[#e7fbe6] p-3 font-sans text-xs leading-6 text-gray-800 shadow-inner" dir="rtl" data-testid="owner-whatsapp-preview">{preview}</pre>
      </div>
    </section>
  );
}
