import { useCallback, useEffect, useState } from 'react';
import { CloudDownload, FileUp, Loader2, Save } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { readSheetFile } from '../../../../../shared/sheetImport';
import { cairoDateTime } from '../../../../../shared/cairoDate';

/**
 * «تسويات Paymob»: what Paymob pays out to the bank is recorded by itself as a transfer from the Paymob box to the bank box chosen here
 * (lib/paymobSettlements.js). Read from Paymob's API on a schedule or by «اسحب دلوقتي», or from the settlement sheet Paymob exports (CSV / Excel) —
 * shown as «هيتسجل» / «متسجلة قبل كده» before anything is saved. The same payout is never recorded twice.
 */
type Settings = { bank_box: string; auto_pull: boolean; last_pull_at: string | null; last_pull_status: string | null; last_pull_message: string };
type Recorded = { id: string; date: string; amount: number; currency: string; to: string; note: string; voided: boolean };
type Overview = { settings: Settings; apiKeySaved: boolean; recent: Recorded[] };
type PreviewRow = { id: string; date: string; amount: number; currency: string; fee?: number; state: 'new' | 'already'; note?: string };
type Skipped = { line: number; reason: string };
type Table = (string | number | null)[][];
type BoxOption = { method: string; currency: string };

const num = (value: number) => value.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 2 });
const errorText = (error: unknown) => (error instanceof Error ? error.message : 'حصل خطأ');
const API = '/admin/finance/paymob-settlements';

/** The settlements overview and the boxes a payout can go to. `error` is a refused or lost overview: said on the screen, never a blank one. */
export function usePaymobSettlements() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [boxes, setBoxes] = useState<string[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setOverview(await mysqlAdmin.adminGet<Overview>(API)); setError(''); }
    catch (failure) { setError(errorText(failure)); }
  }, []);
  useEffect(() => {
    void load();
    mysqlAdmin.adminGet<BoxOption[]>('/admin/finance/box-options')
      .then(list => setBoxes([...new Set((Array.isArray(list) ? list : []).filter(box => box.method !== 'Paymob').map(box => box.method))]), () => undefined);
  }, [load]);
  return { overview, boxes, error, load };
}

export function PaymobSettlementsPanel({ canManage, onChanged, useSettlements = usePaymobSettlements }: { canManage: boolean; onChanged: () => void; useSettlements?: typeof usePaymobSettlements }) {
  const { overview, boxes, error: loadError, load: reload } = useSettlements();
  // What was typed into the two settings is kept until the overview is read again, which puts the saved values back.
  const [bankEdit, setBankEdit] = useState<string | null>(null);
  const [autoEdit, setAutoEdit] = useState<boolean | null>(null);
  const bank = bankEdit ?? overview?.settings.bank_box ?? '';
  const auto = autoEdit ?? overview?.settings.auto_pull ?? false;
  const setBank = (value: string) => setBankEdit(value);
  const setAuto = (value: boolean) => setAutoEdit(value);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [table, setTable] = useState<Table | null>(null);
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<{ rows: PreviewRow[]; skipped: Skipped[] } | null>(null);
  const load = async () => { await reload(); setBankEdit(null); setAutoEdit(null); };

  const run = async (key: string, work: () => Promise<void>) => {
    setBusy(key); setMessage(null);
    try { await work(); } catch (error) { setMessage({ ok: false, text: errorText(error) }); } finally { setBusy(''); }
  };

  const save = () => run('save', async () => {
    await mysqlAdmin.adminPost(`${API}/settings`, { bank_box: bank, auto_pull: auto });
    setMessage({ ok: true, text: 'اتحفظت الإعدادات' });
    await load();
  });
  const pull = () => run('pull', async () => {
    const result = await mysqlAdmin.adminPost<{ ok: boolean; error?: string; recorded: number; already: number; failed: { id: string; reason: string }[] }>(`${API}/pull`, {});
    setMessage(result.ok
      ? { ok: true, text: `اتسجل ${result.recorded} تسوية جديدة · ${result.already} كانت متسجلة${result.failed.length ? ` · ${result.failed.length} فشلت: ${result.failed.map(item => `${item.id} (${item.reason})`).join('، ')}` : ''}` }
      : { ok: false, text: result.error || 'مقدرتش أسحب التسويات' });
    await load(); onChanged();
  });
  const pick = (file: File | undefined) => run('read', async () => {
    setPreview(null); setTable(null); setFileName('');
    if (!file) return;
    const tabs = await readSheetFile(file);
    const rows = (tabs.find(tab => tab.rows.length)?.rows || []) as Table;
    if (!rows.length) throw new Error('الملف فاضي');
    setTable(rows); setFileName(file.name);
    setPreview(await mysqlAdmin.adminPost<{ rows: PreviewRow[]; skipped: Skipped[] }>(`${API}/preview`, { table: rows }));
  });
  const record = () => run('import', async () => {
    if (!table) return;
    const result = await mysqlAdmin.adminPost<{ recorded: number; already: number; failed: { id: string; reason: string }[] }>(`${API}/import`, { table });
    setMessage({ ok: !result.failed.length, text: `اتسجل ${result.recorded} تسوية · ${result.already} كانت متسجلة${result.failed.length ? ` · ${result.failed.length} فشلت: ${result.failed.map(item => `${item.id} (${item.reason})`).join('، ')}` : ''}` });
    setPreview(null); setTable(null); setFileName('');
    await load(); onChanged();
  });

  if (!overview) return loadError ? <p role="alert" className="rounded-xl bg-red-50 px-3 py-3 text-xs font-bold text-red-700">تعذر تحميل تسويات Paymob: {loadError}</p> : null;
  const fresh = preview?.rows.filter(row => row.state === 'new') || [];
  const field = 'rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm outline-none focus:border-emerald-400';
  return (
    <section className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4" dir="rtl" data-testid="paymob-settlements">
      <h3 className="flex items-center gap-2 text-sm font-extrabold text-gray-800"><CloudDownload size={16} className="text-emerald-600" /> تسويات Paymob — من خزنة Paymob للبنك</h3>
      <p className="text-xs leading-relaxed text-gray-500">كل تسوية Paymob بتحوّلها للبنك بتتسجل لوحدها كتحويل من خزنة Paymob للخزنة اللي تختارها، ومش بتتسجل مرتين.</p>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-bold text-gray-600">خزنة البنك اللي بتستلم
          <select value={bank} onChange={event => setBank(event.target.value)} disabled={!canManage} className={`${field} mt-1 block min-w-[200px]`}>
            <option value="">— اختار الخزنة —</option>
            {[...new Set([...(bank ? [bank] : []), ...boxes])].map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2 text-xs font-bold text-gray-600">
          <input type="checkbox" checked={auto} onChange={event => setAuto(event.target.checked)} disabled={!canManage || !overview.apiKeySaved} />
          اسحب أوتوماتيك كل 6 ساعات
        </label>
        {canManage && (
          <>
            <button type="button" onClick={save} disabled={Boolean(busy)} className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
              {busy === 'save' ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} حفظ
            </button>
            <button type="button" onClick={pull} disabled={Boolean(busy) || !overview.apiKeySaved || !overview.settings.bank_box}
              title={overview.apiKeySaved ? '' : 'مفتاح Paymob مش متسجل في إعدادات الدفع'}
              className="flex items-center gap-1.5 rounded-lg border border-emerald-300 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
              {busy === 'pull' ? <Loader2 size={13} className="animate-spin" /> : <CloudDownload size={13} />} اسحب دلوقتي
            </button>
            <label className={`flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-gray-50 ${!overview.settings.bank_box ? 'pointer-events-none opacity-50' : ''}`}>
              {busy === 'read' ? <Loader2 size={13} className="animate-spin" /> : <FileUp size={13} />} ارفع كشف التسويات (CSV / Excel)
              <input type="file" accept=".csv,.xlsx,.xlsm,text/csv" className="hidden" onChange={event => { void pick(event.target.files?.[0]); event.target.value = ''; }} />
            </label>
          </>
        )}
      </div>
      {!overview.apiKeySaved && <p className="text-[11px] text-amber-700">مفتاح Paymob (API key) مش متسجل في إعدادات الدفع، فالسحب الأوتوماتيك مقفول — ارفع الكشف.</p>}
      {!overview.settings.bank_box && canManage && <p className="text-[11px] text-amber-700">اختار خزنة البنك واحفظ الأول.</p>}
      {overview.settings.last_pull_at && (
        <p className={`text-[11px] ${overview.settings.last_pull_status === 'error' ? 'text-red-600' : 'text-gray-500'}`}>
          آخر سحب {cairoDateTime(overview.settings.last_pull_at)} — {overview.settings.last_pull_message}
        </p>
      )}
      {message && <p className={`rounded-lg p-2 text-xs font-bold ${message.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{message.text}</p>}

      {preview && (
        <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3" data-testid="paymob-preview">
          <p className="text-xs font-bold text-gray-700">{fileName} — هيتسجل {fresh.length} تسوية ({num(fresh.reduce((sum, row) => sum + row.amount, 0))} ج.م) من خزنة Paymob إلى «{overview.settings.bank_box}»</p>
          <table className="w-full text-xs">
            <thead className="text-gray-500"><tr><th className="p-1 text-right">رقم التسوية</th><th className="p-1 text-right">التاريخ</th><th className="p-1 text-right">المبلغ</th><th className="p-1 text-right">عمولة Paymob</th><th className="p-1 text-right">الحالة</th></tr></thead>
            <tbody>
              {preview.rows.map(row => (
                <tr key={row.id} className="border-t border-emerald-100">
                  <td className="p-1" dir="ltr">{row.id}</td><td className="p-1">{row.date}</td><td className="p-1">{num(row.amount)} {row.currency}</td><td className="p-1">{row.fee ? `${num(row.fee)} ${row.currency}` : '—'}</td>
                  <td className={`p-1 font-bold ${row.state === 'new' ? 'text-emerald-700' : 'text-gray-400'}`}>{row.state === 'new' ? 'هيتسجل' : 'متسجلة قبل كده'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {preview.skipped.length > 0 && (
            <details className="text-[11px] text-amber-800"><summary>{preview.skipped.length} سطر اتخطّى</summary>
              <ul className="mt-1 list-disc pr-4">{preview.skipped.map(item => <li key={item.line}>سطر {item.line}: {item.reason}</li>)}</ul>
            </details>
          )}
          <div className="flex gap-2">
            <button type="button" disabled={!fresh.length || Boolean(busy)} onClick={record} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
              {busy === 'import' ? 'بيتسجل...' : `سجّل ${fresh.length} تسوية`}
            </button>
            <button type="button" onClick={() => { setPreview(null); setTable(null); }} className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-bold text-gray-600">إلغاء</button>
          </div>
        </div>
      )}

      {overview.recent.length > 0 && (
        <details className="text-xs" open>
          <summary className="cursor-pointer font-bold text-gray-600">آخر التسويات المتسجلة</summary>
          <ul className="mt-1 divide-y divide-gray-100">
            {overview.recent.slice(0, 8).map(row => (
              <li key={row.id} className={`flex justify-between gap-2 py-1 ${row.voided ? 'text-gray-400 line-through' : 'text-gray-700'}`}>
                <span>{row.date} — {row.note || 'تسوية Paymob'} ← {row.to}</span><span className="font-bold">{num(row.amount)} {row.currency}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
