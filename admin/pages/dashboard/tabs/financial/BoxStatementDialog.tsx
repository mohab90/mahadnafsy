import { useEffect, useState } from 'react';
import { FileText, Loader2 } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { cairoDateTime } from '../../../../../shared/cairoDate';
import { Modal } from '../../../../../shared/ui/Modal';

type Line = { key: string; label: string; amount: number };
type Statement = {
  method: string; currency: string; since: string | null; opening: number; in: Line[]; out: Line[]; totalIn: number; totalOut: number; balance: number; addsUp: boolean;
  rows: { at: string; kind: string; amount: number; note: string }[];
};

const num = (value: number) => value.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 2 });
const unit = (currency: string) => ({ EGP: 'ج.م', SAR: 'ر.س', USD: '$' } as Record<string, string>)[currency] || currency;
const KIND: Record<string, string> = {
  payment: 'دفعة', refund: 'مرتجع', withdraw: 'سحب', transfer_out: 'تحويل خارج', transfer_in: 'تحويل داخل', transfer_arrived: 'تحويل وصل', expense: 'مصروف', adjust: 'تعديل رصيد يدوي',
};

/**
 * «كشف الخزنة»: the opening, what came in, what went out and the balance of one box, each line by its name, with the movements behind them. The lines are the ones the balance
 * itself is made of (GET /api/admin/finance/boxes/statement), so the screen always adds up: opening + in − out = balance.
 */
export function BoxStatementDialog({ box, currency, onClose }: { box: string; currency: string; onClose: () => void }) {
  const [data, setData] = useState<Statement | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    mysqlAdmin.adminGet<Statement>(`/admin/finance/boxes/statement?method=${encodeURIComponent(box)}&currency=${currency}`)
      .then(setData, err => setError(err instanceof Error ? err.message : 'تعذر تحميل كشف الخزنة'));
  }, [box, currency]);

  const row = (label: string, value: number, tone = 'text-gray-800', bold = false) => (
    <div className={`flex items-center justify-between py-1.5 ${bold ? 'font-extrabold' : ''}`}>
      <span className="text-gray-700">{label}</span>
      <span className={tone}>{num(value)} {unit(currency)}</span>
    </div>
  );
  return (
    <Modal open onClose={onClose} size="lg" title="كشف الخزنة" subtitle={`${box} — ${unit(currency)}`} icon={<FileText size={16} />}>
      <div className="space-y-4 text-sm" dir="rtl">
        {error && <p className="rounded-xl bg-red-50 p-3 text-red-700">{error}</p>}
        {!data && !error && <div className="flex justify-center py-8 text-gray-400"><Loader2 size={18} className="animate-spin" /></div>}
        {data && (
          <>
            <div className="divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white px-4">
              {row(data.since ? `الرصيد الافتتاحي (من ${cairoDateTime(data.since)})` : 'الرصيد الافتتاحي', data.opening)}
              <p className="pt-2 text-xs font-bold text-emerald-700">دخل</p>
              {data.in.length === 0 && <p className="py-1 text-xs text-gray-400">مفيش</p>}
              {data.in.map(line => <div key={line.key}>{row(line.label, line.amount, 'text-emerald-700')}</div>)}
              {row('إجمالي الداخل', data.totalIn, 'text-emerald-700', true)}
              <p className="pt-2 text-xs font-bold text-red-700">خرج</p>
              {data.out.length === 0 && <p className="py-1 text-xs text-gray-400">مفيش</p>}
              {data.out.map(line => <div key={line.key}>{row(line.label, line.amount, 'text-red-700')}</div>)}
              {row('إجمالي الخارج', data.totalOut, 'text-red-700', true)}
              {row('الرصيد الحالي', data.balance, data.balance < 0 ? 'text-red-600' : 'text-gray-900', true)}
            </div>
            <p className={`text-xs ${data.addsUp ? 'text-emerald-700' : 'font-bold text-red-600'}`}>
              {data.addsUp ? `✓ الافتتاحي ${num(data.opening)} + الداخل ${num(data.totalIn)} − الخارج ${num(data.totalOut)} = ${num(data.balance)}` : 'الكشف مش بيجمع مع الرصيد — بلّغ المطوّر'}
            </p>
            {data.rows.length > 0 && (
              <div className="max-h-72 overflow-y-auto rounded-2xl border border-gray-200">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-gray-50 text-gray-500"><tr><th className="px-3 py-2 text-right">التاريخ</th><th className="px-3 py-2 text-right">النوع</th><th className="px-3 py-2 text-right">المبلغ</th><th className="px-3 py-2 text-right">تفاصيل</th></tr></thead>
                  <tbody>
                    {data.rows.map((entry, index) => (
                      <tr key={index} className="border-t border-gray-100">
                        <td className="whitespace-nowrap px-3 py-1.5 text-gray-500">{cairoDateTime(entry.at)}</td>
                        <td className="px-3 py-1.5">{KIND[entry.kind] || entry.kind}</td>
                        <td className={`whitespace-nowrap px-3 py-1.5 font-bold ${entry.amount < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{num(entry.amount)}</td>
                        <td className="px-3 py-1.5 text-gray-600">{entry.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
