// «الخزائن»'s table: each box with its balance, what came in today, yesterday and over the longer windows, the actions of whoever manages the books,
// the row of payments that name no box, and the totals of each currency. Drawn from the report it is given (boxesModel.ts adds the totals up).
import { useNavigate } from 'react-router-dom';
import { FileText, GitMerge, Pencil, RotateCcw, Trash2, ArrowDownToLine } from 'lucide-react';
import { boxName, footTotals, LONG_WINDOWS, num, unit, currenciesOf, type Balances, type Box, type BoxesReport } from './boxesModel';

/**
 * A row to review, named for what it holds. «غير محدد» is payments with no payment method; «أخرى» is money written against a box name that is not a registered
 * box — payments in and expenses out — and was named «دفعات» even when it held only expenses (−27,242 on 17 Dec 2026, which the summary called expenses).
 */
export function reviewRow(method: string) {
  if (method === 'أخرى') return { title: 'فلوس على خزن مش متسجلة', note: 'مش خزنة — دفعات ومصروفات اتسجلت على اسم خزنة مش موجودة في الإعدادات (بالسالب لو المصروفات أكتر)، فمحتاجة تتحدد خزنتها الصح.' };
  return { title: 'دفعات من غير وسيلة دفع', note: 'مش خزنة — دفعات اتسجلت من غير ما تتحدد وسيلة الدفع أو الخزنة، فمحتاجة مراجعة وتحديد.' };
}

const iconButton = 'rounded-lg border p-1.5 transition disabled:opacity-50';

type Props = {
  report: BoxesReport; balances: Balances | null; canManage: boolean; canWithdraw?: boolean; busy: string;
  onStatement: (box: Box) => void; onEdit: (box: Box) => void | Promise<void>; onWithdraw: (box: Box) => void;
  onMerge: (box: Box) => void; onReset: (box: Box) => void | Promise<void>; onRemove: (box: Box) => void | Promise<void>;
};

export function BoxesTable({ report, balances, canManage, canWithdraw = canManage, busy, onStatement, onEdit, onWithdraw, onMerge, onReset, onRemove }: Props) {
  const navigate = useNavigate();
  const currencies = currenciesOf(report.boxes);
  return (
    <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
      <table className="w-full min-w-[820px] text-sm">
        <thead className="bg-gray-50 text-xs text-gray-500">
          <tr>
            <th className="px-3 py-2.5 text-right font-semibold">وسيلة الدفع</th>
            {balances && <th className="px-3 py-2.5 text-right font-semibold">الرصيد الحالي</th>}
            <th className="px-3 py-2.5 text-right font-semibold">دخل اليوم<div className="text-[10px] font-normal text-gray-400">{report.today}</div></th>
            <th className="px-3 py-2.5 text-right font-semibold">دخل امبارح<div className="text-[10px] font-normal text-gray-400">{report.yesterday}</div></th>
            {LONG_WINDOWS.map(([days, label]) => (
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
                  <td className="px-3 py-2 font-bold text-amber-900">{reviewRow(box.method).title}
                    <div className="text-[10px] font-normal text-amber-800">{reviewRow(box.method).note}</div></td>
                  {balances && (
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="text-base font-extrabold text-amber-900">{num(box.balance ?? 0)} {unit(box.currency)}</span>
                      <button type="button" onClick={() => navigate(`/dashboard/financial/orders?method=${encodeURIComponent(box.method)}`)} className="mr-2 rounded-lg border border-amber-300 bg-white px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100">اعرض الدفعات وراجعها</button>
                    </td>
                  )}
                  <td className="px-3 py-2 whitespace-nowrap">{money(box.totals[1])}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{money(box.yesterday.total)}</td>
                  {LONG_WINDOWS.map(([days]) => <td key={days} className="px-3 py-2 whitespace-nowrap">{money(box.totals[days])}</td>)}
                </tr>
              );
            }
            return (
              <tr key={`${box.method}:${box.currency}`} className={`${index % 2 ? 'bg-gray-50' : 'bg-white'} border-t border-gray-100`}>
                <td className="px-3 py-2 font-bold text-gray-800">{boxName(box.method)}{box.unlisted && <div className="text-[10px] font-normal text-amber-700">فلوس خزن مش مضافة في الإعدادات (أو دفعات قديمة)</div>}</td>
                {balances && (
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className={`text-base font-extrabold ${(box.balance ?? 0) < 0 ? 'text-red-600' : 'text-gray-900'}`}>{num(box.balance ?? 0)} {unit(box.currency)}</span>
                    {(canManage || canWithdraw) && (
                      <span className="mr-2 inline-flex gap-1 align-middle">
                        <button type="button" title="كشف الخزنة" aria-label="كشف الخزنة" onClick={() => onStatement(box)} className={`${iconButton} border-sky-200 text-sky-700 hover:bg-sky-50`}><FileText size={12} /></button>
                        {canManage && <button type="button" title="تعديل الرصيد" aria-label="تعديل الرصيد" disabled={Boolean(busy)} onClick={() => void onEdit(box)} className={`${iconButton} border-gray-200 text-gray-600 hover:bg-gray-100`}><Pencil size={12} /></button>}
                        {canWithdraw && <button type="button" title="سحب من الرصيد" aria-label="سحب من الرصيد" disabled={Boolean(busy)} onClick={() => onWithdraw(box)} className={`${iconButton} border-amber-200 text-amber-700 hover:bg-amber-50`}><ArrowDownToLine size={12} /></button>}
                        {canManage && <button type="button" title="دمج في خزنة تانية" aria-label="دمج في خزنة تانية" disabled={Boolean(busy)} onClick={() => onMerge(box)} className={`${iconButton} border-violet-200 text-violet-700 hover:bg-violet-50`}><GitMerge size={12} /></button>}
                        {canManage && <button type="button" title="تصفير" aria-label="تصفير" disabled={Boolean(busy)} onClick={() => void onReset(box)} className={`${iconButton} border-red-200 text-red-600 hover:bg-red-50`}><RotateCcw size={12} /></button>}
                        {canManage && !box.unlisted && <button type="button" title="حذف الخزنة" aria-label="حذف الخزنة" disabled={Boolean(busy)} onClick={() => void onRemove(box)} className={`${iconButton} border-red-300 text-red-700 hover:bg-red-50`}><Trash2 size={12} /></button>}
                      </span>
                    )}
                  </td>
                )}
                <td className="px-3 py-2 whitespace-nowrap">{money(box.totals[1])}{box.counts[1] > 0 && <span className="mr-1 text-[10px] text-gray-400">({box.counts[1]} دفعة)</span>}</td>
                <td className="px-3 py-2 whitespace-nowrap">{money(box.yesterday.total)}{box.yesterday.count > 0 && <span className="mr-1 text-[10px] text-gray-400">({box.yesterday.count} دفعة)</span>}</td>
                {LONG_WINDOWS.map(([days]) => (
                  <td key={days} className="px-3 py-2 whitespace-nowrap">{money(box.totals[days])}{box.counts[days] > 0 && <span className="mr-1 text-[10px] text-gray-400">({box.counts[days]} دفعة)</span>}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
        <tfoot className="border-t-2 border-gray-200 bg-emerald-50/60 font-extrabold">
          {currencies.map(currency => {
            const total = footTotals(report.boxes, currency);
            return (
              <tr key={currency}>
                <td className="px-3 py-2 text-emerald-900">الإجمالي{currencies.length > 1 ? ` (${currency})` : ''}</td>
                {balances && <td className="px-3 py-2 whitespace-nowrap text-emerald-900">{num(total.balance)} {unit(currency)}</td>}
                <td className="px-3 py-2 whitespace-nowrap text-emerald-800">{num(total.today)} {unit(currency)}</td>
                <td className="px-3 py-2 whitespace-nowrap text-emerald-800">{num(total.yesterday)} {unit(currency)}</td>
                {LONG_WINDOWS.map(([days]) => (
                  <td key={days} className="px-3 py-2 whitespace-nowrap text-emerald-800">{num(total.windows[days])} {unit(currency)}</td>
                ))}
              </tr>
            );
          })}
        </tfoot>
      </table>
    </div>
  );
}
