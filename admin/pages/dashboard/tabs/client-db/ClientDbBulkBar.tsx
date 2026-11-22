import { Download, MessageSquare } from 'lucide-react';

/** The bar over the table while rows are ticked: how many, the export, the numbers to the clipboard, and clearing. */
export function ClientDbBulkBar({ count, onExport, onCopyPhones, onClear }: { count: number; onExport: () => void; onCopyPhones: () => void; onClear: () => void }) {
  if (count === 0) return null;
  return (
    <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-2.5 flex items-center gap-3 flex-wrap">
      <span className="text-indigo-700 font-bold text-sm">{count} عميل محدد</span>
      <button
        onClick={onExport}
        className="flex items-center gap-1.5 bg-indigo-600 text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-indigo-700 transition"
      >
        <Download size={13} /> تصدير CSV
      </button>
      <button
        onClick={onCopyPhones}
        className="flex items-center gap-1.5 bg-green-600 text-white text-xs font-bold px-3 py-1.5 rounded-lg hover:bg-green-700 transition"
      >
        <MessageSquare size={13} /> نسخ الأرقام
      </button>
      <button
        onClick={onClear}
        className="text-gray-500 text-xs hover:text-gray-700 mr-auto"
      >
        إلغاء التحديد
      </button>
    </div>
  );
}
