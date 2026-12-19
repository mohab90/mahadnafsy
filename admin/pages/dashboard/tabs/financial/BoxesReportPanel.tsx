import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { GitMerge, History, Loader2, Pencil, RefreshCw, RotateCcw, Vault } from 'lucide-react';
import { cairoDateTime } from '../../../../../shared/cairoDate';
import { Modal } from '../../../../../shared/ui/Modal';
import { BoxWithdrawDialog } from './BoxWithdrawDialog';
import { BoxStatementDialog } from './BoxStatementDialog';
import { PartnerWithdrawalsTable } from './PartnerWithdrawalsTable';
import { PaymobSettlementsPanel } from './PaymobSettlementsPanel';
import { BoxesTable } from './boxes/BoxesTable';
import { boxesOfCurrency, kindLabel, num, unit, type Box } from './boxes/boxesModel';
import { useBoxActions } from './boxes/useBoxActions';
import { useBoxesReport, type BoxesData } from './boxes/useBoxesReport';

/**
 * «الخزائن — كل وسيلة دفع وفيها كام»: each box's CURRENT BALANCE beside what came in today, yesterday and over 7, 15 and 30
 * days (GET /api/admin/finance/boxes). The institute's books can reset a box to zero, correct a box to the amount counted and
 * correct the overall balance — each one written to a history with the balance before and after (lib/boxBalances.js). A branch
 * sees its own clients' money only, with no balances. `useReport` is the report's data hook; a test hands in one that answers with known figures.
 */
export function BoxesReportPanel({ branch, useReport = useBoxesReport }: { branch?: string; useReport?: (branch: string | undefined) => BoxesData }) {
  const { report, events, error, setError, loading, load } = useReport(branch);
  const [showHistory, setShowHistory] = useState(false);
  const [withdrawing, setWithdrawing] = useState<Box | null>(null);
  const [merging, setMerging] = useState<Box | null>(null);
  const navigate = useNavigate();
  const [statement, setStatement] = useState<Box | null>(null);
  const [info, setInfo] = useState('');
  const [mergeTarget, setMergeTarget] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);

  const balances = report?.balances || null;
  const canManage = Boolean(balances?.canManage);
  const canWithdraw = Boolean(balances?.canWithdraw);
  const { busy, send, askNote, editBox, resetBox, removeBox, editTotal, resetAll } = useBoxActions({ balances, load, setError, setInfo });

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
              {balances.unplaced?.[currency] ? <p className="text-[11px] font-bold text-amber-700">{balances.unplaced[currency] < 0 ? `مصروفات من خزن مش متسجلة: ${num(-balances.unplaced[currency])} ${unit(currency)} — محتاجة تتحدد خزنتها` : `فلوس مستنية تحديد خزنة: ${num(balances.unplaced[currency])} ${unit(currency)}`} (مش داخلة في الرصيد ده)</p> : null}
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

      {balances?.waiting?.some(item => item.count > 0) && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs leading-relaxed text-sky-900" data-testid="boxes-waiting">
          فلوس اتسلمت ومستنية تأكيد المحاسب، ومش داخلة في أي خزنة ولا في الإيراد لحد ما تتأكد: {balances.waiting.filter(item => item.count > 0).map(item => `${item.count.toLocaleString('ar-EG-u-nu-latn')} دفعة بقيمة ${num(item.total)} ${unit(item.currency)}`).join(' · ')}.
          <button type="button" onClick={() => navigate('/dashboard/orders')} className="mr-2 font-bold text-sky-900 underline">راجعها</button>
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
        <BoxesTable report={report} balances={balances} canManage={canManage} canWithdraw={canWithdraw} busy={busy}
          onStatement={setStatement} onEdit={editBox} onWithdraw={setWithdrawing} onMerge={box => { setMerging(box); setMergeTarget(''); }}
          onReset={resetBox} onRemove={removeBox} />
      )}
      <p className="text-[11px] text-gray-400">
        {balances
          ? 'الرصيد الحالي = اللي دخل الخزنة من آخر تصفير (أو من الأول) ± تعديلاتك. التصفير والتعديل بيتسجلوا في السجل ومبيمسحوش الدفعات. '
          : ''}
        الاسترداد بيتخصم من الخزنة اللي خرج منها. الأرقام من الدفعات المعتمدة بس — الدفعات اللي مستنية مراجعة مش محسوبة.
      </p>

      {withdrawing && balances && (
        <BoxWithdrawDialog box={withdrawing.method} currency={withdrawing.currency} balance={withdrawing.balance ?? 0}
          boxes={boxesOfCurrency(report?.boxes, withdrawing.currency)}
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
      {balances && <PartnerWithdrawalsTable canManage={canWithdraw} refreshKey={refreshKey} onChanged={load} />}
      {balances && <PaymobSettlementsPanel canManage={Boolean(balances.canReconcile)} onChanged={() => { load(); setRefreshKey(key => key + 1); }} />}

      {balances && events.length > 0 && (
        <div className="rounded-2xl border border-gray-200 bg-white">
          <button type="button" onClick={() => setShowHistory(open => !open)} className="flex w-full items-center gap-2 px-4 py-3 text-right text-sm font-extrabold text-gray-700">
            <History size={15} className="text-gray-500" /> سجل تعديلات الخزائن ({events.length})
          </button>
          {showHistory && (
            <ul className="divide-y divide-gray-100 border-t border-gray-100">
              {events.map(event => (
                <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs">
                  <span><b className="text-gray-800">{kindLabel(event.kind)}</b> · {event.method} {event.actor && <span className="text-gray-500">— {event.actor}</span>}{event.note && <span className="text-gray-500"> · {event.note}</span>}</span>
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
