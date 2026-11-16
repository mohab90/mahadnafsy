import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDownToLine, FileText, GitMerge, History, Loader2, Pencil, RefreshCw, RotateCcw, Trash2, Vault } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { cairoDateTime } from '../../../../../shared/cairoDate';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { promptDialog } from '../../../../../shared/ui/promptDialog';
import { Modal } from '../../../../../shared/ui/Modal';
import { BoxWithdrawDialog } from './BoxWithdrawDialog';
import { BoxStatementDialog } from './BoxStatementDialog';
import { PartnerWithdrawalsTable } from './PartnerWithdrawalsTable';
import { PaymobSettlementsPanel } from './PaymobSettlementsPanel';

type Window = 1 | 7 | 15 | 30;
type Box = {
  method: string; currency: string; totals: Record<Window, number>; counts: Record<Window, number>;
  yesterday: { total: number; count: number }; balance?: number; unlisted?: boolean;
  /** Payments with no payment method at all: not a box, a list of payments to place. */
  review?: boolean;
};
type Balances = { unplaced?: Record<string, number>; unboxedExpenses?: { currency: string; count: number; total: number }[]; canManage: boolean; totals: Record<string, number>; general: Record<string, number>; partners?: { key: string; name: string }[] };
type BoxesReport = { branch: string | null; today: string; yesterday: string; windows: Record<Window, string>; boxes: Box[]; balances: Balances | null;
  /** The Dokki branch's view: the current balance of the cash box (cash is counted only there), the same figure the institute's screen shows. */
  cashBalances?: { method: string; currency: string; balance: number }[] };
type BoxEvent = { id: string; method: string; currency: string; kind: string; before: number; after: number; note: string; actor: string; at: string };

const WINDOWS: Array<[Window, string]> = [[1, 'اليوم'], [7, 'آخر 7 أيام'], [15, 'آخر 15 يوم'], [30, 'آخر 30 يوم']];
const KIND: Record<string, string> = {
  reset: 'تصفير خزنة', set_balance: 'تعديل رصيد خزنة', set_total: 'تعديل الرصيد العام', reset_all: 'تصفير كل الخزائن',
  withdraw: 'سحب من خزنة', transfer: 'تحويل بين خزائن', merge: 'دمج خزنتين', void_withdrawal: 'إلغاء سحب', box_deleted: 'حذف خزنة', box_archived: 'أرشفة خزنة',
};
const num = (value: number) => value.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 2 });
/** The brand box the system keeps itself reads in Arabic beside its name. */
const boxName = (method: string) => (method === 'Paymob' ? 'Paymob (الدفع الإلكتروني بالكارت)' : method);
const UNITS: Record<string, string> = { EGP: 'ج.م', SAR: 'ر.س', USD: '$' };
const unit = (currency: string) => UNITS[currency] || currency;

/**
 * «الخزائن — كل وسيلة دفع وفيها كام»: each box's CURRENT BALANCE beside what came in today, yesterday and over 7, 15 and 30
 * days (GET /api/admin/finance/boxes). The institute's books can reset a box to zero, correct a box to the amount counted and
 * correct the overall balance — each one written to a history with the balance before and after (lib/boxBalances.js). A branch
 * sees its own clients' money only, with no balances.
 */
export function BoxesReportPanel({ branch }: { branch?: string }) {
  const [report, setReport] = useState<BoxesReport | null>(null);
  const [events, setEvents] = useState<BoxEvent[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [withdrawing, setWithdrawing] = useState<Box | null>(null);
  const [merging, setMerging] = useState<Box | null>(null);
  const navigate = useNavigate();
  const [statement, setStatement] = useState<Box | null>(null);
  const [info, setInfo] = useState('');
  const [mergeTarget, setMergeTarget] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  const load = () => {
    setLoading(true);
    setError('');
    mysqlAdmin.adminGet<BoxesReport>(`/admin/finance/boxes${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`)
      .then(result => {
        setReport(result);
        if (result.balances) mysqlAdmin.adminGet<BoxEvent[]>('/admin/finance/boxes/history').then(setEvents).catch(() => setEvents([]));
      })
      .catch(err => setError(err instanceof Error ? err.message : 'تعذر تحميل الخزائن'))
      .finally(() => setLoading(false));
  };
  useEffect(load, [branch]);

  const balances = report?.balances || null;
  const canManage = Boolean(balances?.canManage);

  const send = async (key: string, path: string, body: Record<string, unknown>) => {
    setBusy(key);
    try { await mysqlAdmin.adminPost(`/admin/finance/boxes/${path}`, body); setError(''); load(); }
    catch (err) { setError(err instanceof Error ? err.message : 'تعذر الحفظ'); } finally { setBusy(''); }
  };

  const askAmount = async (title: string, message: string, current: number) => {
    const answer = await promptDialog({ title, message, defaultValue: String(current), confirmLabel: 'متابعة' });
    if (answer === null) return null;
    const value = Number(String(answer).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[,،\s]/g, ''));
    if (!Number.isFinite(value)) { setError('اكتب رقم صحيح'); return null; }
    return value;
  };
  const askNote = async () => {
    const note = await promptDialog({ title: 'السبب', message: 'اكتب سبب التعديل (يتسجل في السجل)', placeholder: 'مثلاً: جرد آخر اليوم', confirmLabel: 'حفظ' });
    return note === null ? null : note.trim();
  };

  const editBox = async (box: Box) => {
    const amount = await askAmount('تعديل رصيد الخزنة', `${box.method} — اكتب الرصيد الصح اللي في الخزنة دلوقتي`, box.balance ?? 0);
    if (amount === null) return;
    const note = await askNote();
    if (note === null) return;
    await send(`e:${box.method}:${box.currency}`, 'balance', { method: box.method, currency: box.currency, amount, note });
  };
  const resetBox = async (box: Box) => {
    if (!await confirmDialog(`تصفير خزنة «${box.method}»؟ الرصيد (${num(box.balance ?? 0)} ${unit(box.currency)}) هيرجع صفر ويبدأ العد من دلوقتي. الدفعات نفسها مش بتتمسح.`)) return;
    const note = await askNote();
    if (note === null) return;
    await send(`r:${box.method}:${box.currency}`, 'reset', { method: box.method, currency: box.currency, note });
  };
  const removeBox = async (box: Box) => {
    if (!await confirmDialog(`حذف خزنة «${box.method}»؟ لو معندهاش أي حركة هتتمسح من القايمة، ولو ليها حركة هتتخبّي بس وسجلها كله يفضل موجود (مفيش حاجة بتتمسح). الخزنة لازم يكون رصيدها صفر.`)) return;
    setBusy(`d:${box.method}:${box.currency}`);
    try {
      const answer = await mysqlAdmin.adminPost<{ result: 'deleted' | 'archived' }>('/admin/finance/boxes/remove', { method: box.method, currency: box.currency });
      setError('');
      setInfo(answer.result === 'deleted' ? `اتحذفت خزنة «${box.method}» (مكانش ليها حركة).` : `خزنة «${box.method}» ليها حركة، فاتخبّت بدل ما تتمسح — سجلها محفوظ.`);
      load();
    } catch (err) { setError(err instanceof Error ? err.message : 'تعذر حذف الخزنة'); } finally { setBusy(''); }
  };
  const editTotal = async (currency: string) => {
    const amount = await askAmount('تعديل الرصيد العام', `الرصيد العام بالـ${unit(currency)} — اكتب الرقم الصح. الخزائن نفسها مش هتتغير، بتتضاف تسوية عامة بالفرق.`, balances?.totals[currency] ?? 0);
    if (amount === null) return;
    const note = await askNote();
    if (note === null) return;
    await send(`t:${currency}`, 'total', { currency, amount, note });
  };
  const resetAll = async (currency: string) => {
    if (!await confirmDialog(`تصفير كل خزائن ${unit(currency)}؟ الرصيد العام (${num(balances?.totals[currency] ?? 0)}) هيرجع صفر ويبدأ العد من دلوقتي.`)) return;
    // The word is typed, so a stray click cannot zero every box (16 Nov 2026 full test).
    const word = await promptDialog({ title: 'تأكيد تصفير كل الخزائن', message: 'اكتب كلمة «تصفير» عشان تتأكد إنك عايز تصفّر كل الخزائن.', placeholder: 'تصفير', confirmLabel: 'متابعة' });
    if (word === null) return;
    if (word.trim() !== 'تصفير') { setError('الكلمة غلط — اتلغى التصفير.'); return; }
    const note = await askNote();
    if (note === null) return;
    await send(`a:${currency}`, 'reset-all', { currency, note, confirmWord: word.trim() });
  };

  const currencies = [...new Set((report?.boxes || []).map(box => box.currency))];
  const iconButton = 'rounded-lg border p-1.5 transition disabled:opacity-50';
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-gray-800">
          <Vault size={16} className="text-emerald-600" />
          الخزائن — كل وسيلة دفع وفيها كام
          {report?.today && <span className="text-[11px] font-semibold text-gray-400">لحد {report.today}</span>}
        </h3>
        <button onClick={load} disabled={loading}
          className="flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-50">
          {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} تحديث
        </button>
      </div>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {info && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{info}</div>}

      {!balances && report?.cashBalances && report.cashBalances.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {report.cashBalances.map(box => (
            <div key={`${box.method}|${box.currency}`} className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
              <p className="text-xs font-bold text-emerald-800">رصيد {box.method} الآن ({unit(box.currency)})</p>
              <p className={`mt-1 text-2xl font-extrabold ${box.balance < 0 ? 'text-red-600' : 'text-emerald-900'}`}>{num(box.balance)} {unit(box.currency)}</p>
            </div>
          ))}
        </div>
      )}

      {balances && Object.keys(balances.totals).length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(balances.totals).map(([currency, total]) => (
            <div key={currency} className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
              <p className="text-xs font-bold text-emerald-800">الرصيد العام الحالي ({unit(currency)})</p>
              <p className="mt-1 text-2xl font-extrabold text-emerald-900">{num(total)} {unit(currency)}</p>
              {balances.unplaced?.[currency] ? <p className="text-[11px] font-bold text-amber-700">فلوس مستنية تحديد خزنة: {num(balances.unplaced[currency])} {unit(currency)} (مش داخلة في الرصيد ده)</p> : null}
              {balances.general[currency] ? <p className="text-[11px] text-emerald-700">منه تسوية عامة {num(balances.general[currency])}</p> : null}
              {canManage && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <button type="button" disabled={Boolean(busy)} onClick={() => void editTotal(currency)} className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"><Pencil size={11} /> تعديل الرصيد العام</button>
                  <button type="button" disabled={Boolean(busy)} onClick={() => void resetAll(currency)} className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2 py-1 text-[11px] font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"><RotateCcw size={11} /> تصفير الكل</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {balances?.unboxedExpenses?.some(item => item.count > 0) && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
          في مصروفات اتسجلت من غير ما تتحدد خزنة، فمتخصمتش من أي رصيد: {balances.unboxedExpenses.filter(item => item.count > 0).map(item => `${item.count.toLocaleString('ar-EG-u-nu-latn')} مصروف بقيمة ${num(item.total)} ${unit(item.currency)}`).join(' · ')}. الرصيد اللي فوق مش شايلها.
          <button type="button" onClick={() => navigate('/dashboard/financial/no_box')} className="mr-2 font-bold text-amber-900 underline">حدد لها خزنة</button>
        </div>
      )}

      {loading && !report ? (
        <div className="flex items-center justify-center py-10 text-gray-400"><Loader2 size={18} className="ml-2 animate-spin" /> جاري التحميل...</div>
      ) : !report?.boxes.length ? (
        <div className="rounded-xl border border-dashed border-gray-200 p-8 text-center text-sm text-gray-400">مفيش فلوس دخلت أي خزنة في آخر 30 يوم.</div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-gray-50 text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2.5 text-right font-semibold">وسيلة الدفع</th>
                {balances && <th className="px-3 py-2.5 text-right font-semibold">الرصيد الحالي</th>}
                <th className="px-3 py-2.5 text-right font-semibold">دخل اليوم<div className="text-[10px] font-normal text-gray-400">{report.today}</div></th>
                <th className="px-3 py-2.5 text-right font-semibold">دخل امبارح<div className="text-[10px] font-normal text-gray-400">{report.yesterday}</div></th>
                {WINDOWS.filter(([days]) => days !== 1).map(([days, label]) => (
                  <th key={days} className="px-3 py-2.5 text-right font-semibold">
                    {label}
                    <div className="text-[10px] font-normal text-gray-400">من {report.windows[days]}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.boxes.map((box, index) => {
                const money = (value: number) => (
                  <span className={`font-bold ${value < 0 ? 'text-red-600' : value ? 'text-emerald-700' : 'text-gray-300'}`}>{num(value)} {unit(box.currency)}</span>
                );
                if (box.review) {
                  return (
                    <tr key={`${box.method}:${box.currency}`} className="border-t border-amber-200 bg-amber-50/70">
                      <td className="px-3 py-2 font-bold text-amber-900">دفعات من غير وسيلة دفع
                        <div className="text-[10px] font-normal text-amber-800">مش خزنة — دفعات اتسجلت من غير ما تتحدد وسيلة الدفع أو الخزنة، فمحتاجة مراجعة وتحديد.</div></td>
                      {balances && (
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span className="text-base font-extrabold text-amber-900">{num(box.balance ?? 0)} {unit(box.currency)}</span>
                          <button type="button" onClick={() => navigate(`/dashboard/financial/orders?method=${encodeURIComponent(box.method)}`)} className="mr-2 rounded-lg border border-amber-300 bg-white px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100">اعرض الدفعات وراجعها</button>
                        </td>
                      )}
                      <td className="px-3 py-2 whitespace-nowrap">{money(box.totals[1])}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{money(box.yesterday.total)}</td>
                      {WINDOWS.filter(([days]) => days !== 1).map(([days]) => <td key={days} className="px-3 py-2 whitespace-nowrap">{money(box.totals[days])}</td>)}
                    </tr>
                  );
                }
                return (
                  <tr key={`${box.method}:${box.currency}`} className={`${index % 2 ? 'bg-gray-50' : 'bg-white'} border-t border-gray-100`}>
                    <td className="px-3 py-2 font-bold text-gray-800">{boxName(box.method)}{box.unlisted && <div className="text-[10px] font-normal text-amber-700">فلوس خزن مش مضافة في الإعدادات (أو دفعات قديمة)</div>}</td>
                    {balances && (
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`text-base font-extrabold ${(box.balance ?? 0) < 0 ? 'text-red-600' : 'text-gray-900'}`}>{num(box.balance ?? 0)} {unit(box.currency)}</span>
                        {canManage && (
                          <span className="mr-2 inline-flex gap-1 align-middle">
                            <button type="button" title="كشف الخزنة" aria-label="كشف الخزنة" onClick={() => setStatement(box)} className={`${iconButton} border-sky-200 text-sky-700 hover:bg-sky-50`}><FileText size={12} /></button>
                            <button type="button" title="تعديل الرصيد" aria-label="تعديل الرصيد" disabled={Boolean(busy)} onClick={() => void editBox(box)} className={`${iconButton} border-gray-200 text-gray-600 hover:bg-gray-100`}><Pencil size={12} /></button>
                            <button type="button" title="سحب من الرصيد" aria-label="سحب من الرصيد" disabled={Boolean(busy)} onClick={() => setWithdrawing(box)} className={`${iconButton} border-amber-200 text-amber-700 hover:bg-amber-50`}><ArrowDownToLine size={12} /></button>
                            <button type="button" title="دمج في خزنة تانية" aria-label="دمج في خزنة تانية" disabled={Boolean(busy)} onClick={() => { setMerging(box); setMergeTarget(''); }} className={`${iconButton} border-violet-200 text-violet-700 hover:bg-violet-50`}><GitMerge size={12} /></button>
                            <button type="button" title="تصفير" aria-label="تصفير" disabled={Boolean(busy)} onClick={() => void resetBox(box)} className={`${iconButton} border-red-200 text-red-600 hover:bg-red-50`}><RotateCcw size={12} /></button>
                            {!box.unlisted && <button type="button" title="حذف الخزنة" aria-label="حذف الخزنة" disabled={Boolean(busy)} onClick={() => void removeBox(box)} className={`${iconButton} border-red-300 text-red-700 hover:bg-red-50`}><Trash2 size={12} /></button>}
                          </span>
                        )}
                      </td>
                    )}
                    <td className="px-3 py-2 whitespace-nowrap">{money(box.totals[1])}{box.counts[1] > 0 && <span className="mr-1 text-[10px] text-gray-400">({box.counts[1]} دفعة)</span>}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{money(box.yesterday.total)}{box.yesterday.count > 0 && <span className="mr-1 text-[10px] text-gray-400">({box.yesterday.count} دفعة)</span>}</td>
                    {WINDOWS.filter(([days]) => days !== 1).map(([days]) => (
                      <td key={days} className="px-3 py-2 whitespace-nowrap">{money(box.totals[days])}{box.counts[days] > 0 && <span className="mr-1 text-[10px] text-gray-400">({box.counts[days]} دفعة)</span>}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t-2 border-gray-200 bg-emerald-50/60 font-extrabold">
              {currencies.map(currency => {
                const own = report.boxes.filter(box => box.currency === currency);
                const sum = (pick: (box: Box) => number) => own.reduce((total, box) => total + pick(box), 0);
                return (
                  <tr key={currency}>
                    <td className="px-3 py-2 text-emerald-900">الإجمالي{currencies.length > 1 ? ` (${currency})` : ''}</td>
                    {balances && <td className="px-3 py-2 whitespace-nowrap text-emerald-900">{num(sum(box => (box.review ? 0 : box.balance ?? 0)))} {unit(currency)}</td>}
                    <td className="px-3 py-2 whitespace-nowrap text-emerald-800">{num(sum(box => box.totals[1]))} {unit(currency)}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-emerald-800">{num(sum(box => box.yesterday.total))} {unit(currency)}</td>
                    {WINDOWS.filter(([days]) => days !== 1).map(([days]) => (
                      <td key={days} className="px-3 py-2 whitespace-nowrap text-emerald-800">{num(sum(box => box.totals[days]))} {unit(currency)}</td>
                    ))}
                  </tr>
                );
              })}
            </tfoot>
          </table>
        </div>
      )}
      <p className="text-[11px] text-gray-400">
        {balances
          ? 'الرصيد الحالي = اللي دخل الخزنة من آخر تصفير (أو من الأول) ± تعديلاتك. التصفير والتعديل بيتسجلوا في السجل ومبيمسحوش الدفعات. '
          : ''}
        الاسترداد بيتخصم من الخزنة اللي خرج منها. الأرقام من الدفعات المعتمدة بس — الدفعات اللي مستنية مراجعة مش محسوبة.
      </p>

      {withdrawing && balances && (
        <BoxWithdrawDialog box={withdrawing.method} currency={withdrawing.currency} balance={withdrawing.balance ?? 0}
          boxes={report?.boxes.filter(item => item.currency === withdrawing.currency).map(item => item.method) || []}
          partners={balances.partners || []} onClose={() => setWithdrawing(null)} onDone={() => { load(); setRefreshKey(key => key + 1); }} />
      )}
      {statement && <BoxStatementDialog box={statement.method} currency={statement.currency} onClose={() => setStatement(null)} />}
      {merging && (
        <Modal open onClose={() => setMerging(null)} size="sm" title="دمج خزنة في خزنة تانية" subtitle={merging.method} icon={<GitMerge size={16} />}>
          <div className="space-y-3 text-sm" dir="rtl">
            <p className="text-xs text-gray-600">الخزنتين دول نفس الخزنة؟ «{merging.method}» هتتحسب من دلوقتي باسم الخزنة اللي تختارها، ورصيدها ({num(merging.balance ?? 0)} {unit(merging.currency)}) بيتجمع على رصيدها. الدفعات القديمة مبتتغيرش.</p>
            <select value={mergeTarget} onChange={event => setMergeTarget(event.target.value)} className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm">
              <option value="">— دمجها في أنهي خزنة؟ —</option>
              {(report?.boxes || []).filter(item => item.method !== merging.method).map(item => <option key={`${item.method}:${item.currency}`} value={item.method}>{item.method}</option>)}
            </select>
            <div className="flex gap-2">
              <button type="button" disabled={!mergeTarget || Boolean(busy)} onClick={async () => {
                const from = merging.method;
                const note = await askNote();
                if (note === null) return;
                setMerging(null);
                await send(`m:${from}`, 'merge', { from, into: mergeTarget, note });
                setRefreshKey(key => key + 1);
              }} className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-40">ادمج</button>
              <button type="button" onClick={() => setMerging(null)} className="rounded-lg border border-gray-200 px-4 py-2 text-xs text-gray-600">إلغاء</button>
            </div>
          </div>
        </Modal>
      )}
      {balances && <PartnerWithdrawalsTable canManage={canManage} refreshKey={refreshKey} onChanged={load} />}
      {balances && <PaymobSettlementsPanel canManage={canManage} onChanged={() => { load(); setRefreshKey(key => key + 1); }} />}

      {balances && events.length > 0 && (
        <div className="rounded-2xl border border-gray-200 bg-white">
          <button type="button" onClick={() => setShowHistory(open => !open)} className="flex w-full items-center gap-2 px-4 py-3 text-right text-sm font-extrabold text-gray-700">
            <History size={15} className="text-gray-500" /> سجل تعديلات الخزائن ({events.length})
          </button>
          {showHistory && (
            <ul className="divide-y divide-gray-100 border-t border-gray-100">
              {events.map(event => (
                <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs">
                  <span><b className="text-gray-800">{KIND[event.kind] || event.kind}</b> · {event.method} {event.actor && <span className="text-gray-500">— {event.actor}</span>}{event.note && <span className="text-gray-500"> · {event.note}</span>}</span>
                  <span className="whitespace-nowrap text-gray-600">{num(event.before)} ← <b>{num(event.after)}</b> {unit(event.currency)} · <span className="text-gray-400">{cairoDateTime(event.at)}</span></span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
