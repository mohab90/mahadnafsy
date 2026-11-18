import { Plus, TrendingUp } from 'lucide-react';

type Props = {
  branchFilter?: string;
  branchName: string;
  subscriberCount: number | null | undefined;
  fxFresh: boolean;
  sarRate: number;
  usdRate: number;
  canManageFinancial: boolean;
  fxRefreshing: boolean;
  onRefreshFx: () => void;
  onAddIncome: () => void;
  onAddExpense: () => void;
};

/** The top of the books: the branch banner, the title, the exchange rates (the main books' only) and «إضافة دخل» / «إضافة مصروف». */
export default function FinancialHeader({ branchFilter, branchName, subscriberCount, fxFresh, sarRate, usdRate, canManageFinancial, fxRefreshing, onRefreshFx, onAddIncome, onAddExpense }: Props) {
  return (
    <>
      {/* Branch filter banner */}
      {branchFilter && (
        <div className="flex items-center gap-3 bg-amber-50 border border-amber-200 rounded-2xl px-5 py-3">
          <span className="text-2xl">🏢</span>
          <div>
            <p className="font-bold text-amber-800 text-sm">محاسبة فرع {branchName} فقط</p>
            <p className="text-xs text-amber-600">البيانات مفلترة على المشتركين المسجلين في فرع {branchName} · المدفوعات اليدوية فقط (الأونلاين يُحسب في النظام المحاسبي الرئيسي)</p>
          </div>
          <span className="mr-auto text-xs font-bold text-amber-700 bg-amber-100 border border-amber-200 px-3 py-1 rounded-lg">{subscriberCount ?? '…'} مشترك</span>
        </div>
      )}
      {/* Title and quick actions, then the section tabs on their own row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-gray-900">{branchFilter ? `حسابات فرع ${branchName}` : 'الحسابات'}</h2>
          <p className="text-xs text-gray-500">الفلوس الداخلة والخارجة، المديونيات، الدفاتر والتقارير.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {/* FX Rates widget — the main books' only: a branch takes pounds,
              and «ليه بيظهرله فلوس بالريال» was this. */}
          {!branchFilter && <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-xs">
            {fxFresh ? (
              <>
                <span className="text-gray-500">ر.س =</span>
                <span className="font-bold text-gray-800">{sarRate} ج.م</span>
                <span className="text-gray-400">|</span>
                <span className="text-gray-500">$ =</span>
                <span className="font-bold text-gray-800">{usdRate} ج.م</span>
              </>
            ) : <span className="font-bold text-red-600">سعر الصرف مش متسجل</span>}
            {canManageFinancial && <button onClick={onRefreshFx} disabled={fxRefreshing} title="تحديث أسعار الصرف من الإنترنت"
              className="mr-1 p-1 rounded-lg hover:bg-gray-200 transition disabled:opacity-50">
              {fxRefreshing
                ? <span className="w-3 h-3 border border-gray-400 border-t-transparent rounded-full animate-spin inline-block" />
                : <TrendingUp size={12} className="text-emerald-600" />}
            </button>}
          </div>}
          <button onClick={onAddIncome}
            className="flex items-center gap-1.5 bg-emerald-600 text-white px-3 py-2 rounded-xl text-sm font-bold hover:bg-emerald-700 transition">
            <Plus size={14} /> إضافة دخل
          </button>
          <button onClick={onAddExpense}
            className="flex items-center gap-1.5 bg-red-600 text-white px-3 py-2 rounded-xl text-sm font-bold hover:bg-red-700 transition">
            <Plus size={14} /> إضافة مصروف
          </button>
        </div>
      </div>
    </>
  );
}
