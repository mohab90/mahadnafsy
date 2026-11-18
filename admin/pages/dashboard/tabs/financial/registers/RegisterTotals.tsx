// «سجل المدفوعات»'s three cards: the total of what is shown, the average of an operation, and the channels left after duplicate spellings are merged.
import { fmt, registerFigures, type Register } from './registerModel';

export function RegisterTotals({ data, active }: { data: Register | null; active: boolean }) {
  const figures = registerFigures(data);
  return (
  <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
    <div className="bg-emerald-600 rounded-2xl p-4 text-white shadow-sm">
      <p className="text-xs opacity-80 mb-1">{active ? 'إجمالي المفلتر' : 'إجمالي المدفوعات المؤكدة'}</p>
      <p className="text-xl font-extrabold">{fmt(figures.totalEgp)} <span className="text-sm font-normal">ج.م</span></p>
      <p className="text-[11px] opacity-70 mt-1">{figures.total.toLocaleString('ar-EG-u-nu-latn')} عملية</p>
    </div>
    <div className="bg-violet-600 rounded-2xl p-4 text-white shadow-sm">
      <p className="text-xs opacity-80 mb-1">متوسط العملية</p>
      <p className="text-xl font-extrabold">{fmt(figures.average)} <span className="text-sm font-normal">ج.م</span></p>
    </div>
    <div className="bg-amber-500 rounded-2xl p-4 text-white shadow-sm col-span-2 md:col-span-1">
      <p className="text-xs opacity-80 mb-1">القنوات</p>
      <p className="text-xl font-extrabold">{figures.channels}</p>
      <p className="text-[11px] opacity-70 mt-1">بعد دمج المكرر</p>
    </div>
  </div>
  );
}
