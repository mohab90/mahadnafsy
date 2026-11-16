import { useState } from 'react';
import { ListOrdered, RefreshCw } from 'lucide-react';
import { ReceiptGapsReport } from '../daqqi/ReceiptGapsAlert';

/**
 * «تسلسل الإيصالات والمصروفات»: the audit screen for the numbers each physical branch gives its
 * receipts and expenses. It was a red banner over the top of the whole accounts page; now it is
 * one screen under «الخزائن والدفاتر», read when the accountant wants to audit the run.
 */
export function ReceiptSequencePanel({ branch }: { branch?: string }) {
  const [round, setRound] = useState(0);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <ListOrdered size={18} className="text-indigo-600" />
        <h3 className="flex-1 text-base font-extrabold text-gray-900">تسلسل الإيصالات والمصروفات</h3>
        <button type="button" onClick={() => setRound(value => value + 1)} className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 hover:bg-gray-50">
          <RefreshCw size={12} /> فحص تاني
        </button>
      </div>
      <p className="text-xs leading-relaxed text-gray-500">
        كل فرع بيرقّم إيصالاته ومصروفاته 1، 2، 3… الرقم «الناقص» هو رقم أصغر من آخر رقم ومالوش سجل، و«المتمسح» رقم سجله اتحذف.
        مصروف اتنقل لفرع تاني، أو إيصال أو مصروف حذفه المالك أو الأدمن: مش بيظهروا هنا كتحذير. الحذف بيتم من المالك والأدمن بس، فأي حذف تاني بيفضل ظاهر.
      </p>
      <ReceiptGapsReport key={round} branch={branch} />
    </div>
  );
}
