// «سجل المدفوعات»'s table: every payment with its running number, the client, the service by name, its channel, who recorded it and the transfer's details,
// a receipt button for each, and the pager. The receipt is printed straight from the button on the 80 mm slip (lib/printReceipt.ts).
import { Pencil, Receipt, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { printReceipt } from '../../../../../lib/printReceipt';
import { cairoDay } from '../../../../../../shared/cairoDate';
import { TransferProofLink } from '../../../../../components/TransferProofLink';
import { fmt, institutionReceiptLabel, pageCount, PAGE_SIZE, paymentNumber, STATUS_LABEL, type Register, type RegisterRow } from './registerModel';

/** The receipt carrying the operation number, printed straight from the button on the 80 mm slip (lib/printReceipt.ts). */
function printRegisterReceipt(row: RegisterRow) {
  printReceipt({
    institute: 'معهد الدراسات النفسية',
    title: `إيصال ${institutionReceiptLabel(row) ? `${institutionReceiptLabel(row)} — ` : ''}رقم ${paymentNumber(row.number, row.receiptBranch)}`,
    date: cairoDay(row.date),
    sections: [
      [{ label: 'العميل:', value: `${row.client.name || '—'}${row.client.code ? ` (${row.client.code})` : ''}` }],
      [{ label: 'الخدمة:', value: row.service }, { label: 'النوع:', value: row.typeLabel }, { label: 'وسيلة الدفع:', value: row.channel },
        ...(row.transactionId ? [{ label: 'رقم العملية:', value: row.transactionId }] : [])],
      [{ label: 'المبلغ:', value: `${fmt(row.amount)} ${row.currency}`, strong: true }, ...(row.recordedBy ? [{ label: 'بواسطة:', value: row.recordedBy }] : [])],
    ],
    footer: ['mahadnafsy.com'],
  });
}

/** «تعديل» / «مسح» of a row, when the person looking may (6 Dec 2026, the owner: «العمليات في الصفحه دي ... اقدر اعملها حذف او تعديل لكل عمليه»). */
export type RegisterCorrector = {
  canEdit: (row: RegisterRow) => boolean; canVoid: (row: RegisterRow) => boolean; open: (row: RegisterRow, mode: 'edit' | 'void') => void;
  canRestoreClient?: boolean; restoreClient?: (row: RegisterRow) => void;
};
type Props = { data: Register | null; error: string; loading: boolean; page: number; onPage: (page: number) => void; corrector?: RegisterCorrector };

export function RegisterTable({ data, error, loading, page, onPage, corrector }: Props) {
  const navigate = useNavigate();
  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
      {error && <div className="px-4 py-3 text-xs text-red-600 bg-red-50">{error}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-right text-xs font-bold text-gray-500 bg-gray-50 border-b border-gray-100">
              <th className="px-3 py-3">رقم العملية</th>
              <th className="px-3 py-3">التاريخ</th>
              <th className="px-3 py-3">العميل</th>
              <th className="px-3 py-3">الخدمة</th>
              <th className="px-3 py-3">النوع</th>
              <th className="px-3 py-3">القناة</th>
              <th className="px-3 py-3 text-left">المبلغ</th>
              <th className="px-3 py-3">القائم بالعملية</th>
              <th className="px-3 py-3">بيانات التحويل</th>
              <th className="px-3 py-3">ملاحظة</th>
              <th className="px-3 py-3 w-12">إيصال</th>
              {corrector && <th className="px-3 py-3 w-16">تعديل / مسح</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {data?.rows.map(row => (
              <tr key={row.id} className="hover:bg-gray-50/80">
                <td className="px-3 py-2.5 font-mono text-xs font-bold text-gray-700">{paymentNumber(row.number, row.receiptBranch)}{institutionReceiptLabel(row) && <span className="block text-[10px] font-bold text-indigo-600">{institutionReceiptLabel(row)}</span>}</td>
                <td className="px-3 py-2.5 text-xs text-gray-500 whitespace-nowrap">{cairoDay(row.date)}</td>
                <td className="px-3 py-2.5">
                  {row.client.deleted
                    ? <span className="text-gray-600" title="ملف العميل اتمسح — الدفعة باقية في الحسابات">{row.client.name || '—'} <span className="text-[10px] font-bold text-red-600">(ملف ممسوح)</span>{corrector?.canRestoreClient && corrector.restoreClient && (
                        <button type="button" onClick={() => corrector.restoreClient?.(row)} className="block text-[10px] font-bold text-primary-700 hover:underline">رجّع الملف</button>
                      )}</span>
                    : row.client.id
                    ? <button type="button" onClick={() => navigate(`/client/${row.client.code || row.client.id}`)} className="font-bold text-primary-700 hover:underline text-right">{row.client.name || '—'}</button>
                    : <span className="text-gray-500">—</span>}
                  {row.client.code && <p className="text-[10px] text-gray-400">{row.client.code}</p>}
                </td>
                <td className="px-3 py-2.5 text-gray-700 max-w-[220px] truncate" title={row.service}>
                  {row.service}{row.installment ? <span className="mr-1 text-[10px] text-amber-600">(قسط)</span> : null}
                </td>
                <td className="px-3 py-2.5"><span className="text-[11px] px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 font-bold">{row.typeLabel}</span></td>
                <td className="px-3 py-2.5">
                  <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${row.online ? 'bg-blue-100 text-blue-700' : 'bg-emerald-100 text-emerald-700'}`}>{row.online ? '🌐 ' : ''}{row.channel}</span>
                </td>
                <td className="px-3 py-2.5 text-left whitespace-nowrap">
                  <span className="font-extrabold text-emerald-700">{row.amount.toLocaleString('ar-EG-u-nu-latn')}</span>
                  <span className="text-[10px] text-gray-400 mr-1">{row.currency}</span>
                  {row.status !== 'paid' && <p className="text-[10px] text-amber-600">{STATUS_LABEL[row.status] || row.status}</p>}
                </td>
                <td className="px-3 py-2.5 text-xs text-gray-700">{row.recordedBy || <span className="text-gray-400">—</span>}</td>
                <td className="px-3 py-2.5 text-xs min-w-[150px]">
                  {row.transactionId && <div className="font-mono font-bold text-gray-700" dir="ltr">#{row.transactionId}</div>}
                  {row.senderName && <div className="font-bold text-gray-600">{row.senderName}</div>}
                  {row.fromAccount && <div className="font-mono text-gray-500" dir="ltr">{row.fromAccount}</div>}
                  <TransferProofLink url={row.proofUrl} className="mt-0.5" />
                  {!row.transactionId && !row.senderName && !row.fromAccount && !row.proofUrl && <span className="text-gray-300">—</span>}
                </td>
                <td className="px-3 py-2.5 text-xs text-gray-400 max-w-[180px] truncate" title={row.note || ''}>{row.note || ''}</td>
                <td className="px-3 py-2.5">
                  <button type="button" onClick={() => printRegisterReceipt(row)} title="طباعة إيصال"
                    className="text-[11px] bg-gray-100 hover:bg-emerald-50 hover:text-emerald-700 text-gray-600 px-2 py-1 rounded-lg"><Receipt size={11} /></button>
                </td>
                {corrector && (
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    {row.status !== 'refunded' && corrector.canEdit(row) && (
                      <button type="button" onClick={() => corrector.open(row, 'edit')} title="تعديل العملية" aria-label="تعديل العملية"
                        className="rounded-md p-1 text-indigo-500 hover:bg-indigo-50 hover:text-indigo-700"><Pencil size={13} /></button>
                    )}
                    {row.status !== 'refunded' && corrector.canVoid(row) && (
                      <button type="button" onClick={() => corrector.open(row, 'void')} title="مسح العملية" aria-label="مسح العملية"
                        className="rounded-md p-1 text-red-400 hover:bg-red-50 hover:text-red-600"><Trash2 size={13} /></button>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {data && data.rows.length === 0 && (
              <tr><td colSpan={corrector ? 12 : 11} className="py-12 text-center text-gray-400 text-sm">{loading ? 'جاري التحميل…' : 'لا توجد مدفوعات مطابقة للفلتر'}</td></tr>
            )}
            {!data && <tr><td colSpan={corrector ? 12 : 11} className="py-12 text-center text-gray-400 text-sm">جاري التحميل…</td></tr>}
          </tbody>
        </table>
      </div>
      {data && data.total > PAGE_SIZE && (
        <div className="flex items-center justify-center gap-2 px-5 py-3 border-t border-gray-100">
          <button type="button" disabled={page <= 0} onClick={() => onPage(page - 1)} className="w-8 h-8 rounded-lg bg-gray-100 hover:bg-gray-200 disabled:opacity-30 text-gray-600 text-xs font-bold">‹</button>
          <span className="text-xs text-gray-500">{page + 1} / {pageCount(data.total)}</span>
          <button type="button" disabled={(page + 1) * PAGE_SIZE >= data.total} onClick={() => onPage(page + 1)} className="w-8 h-8 rounded-lg bg-gray-100 hover:bg-gray-200 disabled:opacity-30 text-gray-600 text-xs font-bold">›</button>
        </div>
      )}
    </div>
  );
}
