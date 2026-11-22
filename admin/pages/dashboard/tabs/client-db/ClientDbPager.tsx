/** «السابق / التالي» under the table of «قاعدة العملاء»; `page` counts from zero. */
export function ClientDbPager({ page, totalPages, total, onPage }: { page: number; totalPages: number; total: number; onPage: (next: (page: number) => number) => void }) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 bg-gray-50">
      <button
        onClick={() => onPage(p => Math.max(0, p - 1))}
        disabled={page === 0}
        className="px-3 py-1.5 text-xs font-bold bg-white border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50 transition"
      >
        السابق
      </button>
      <span className="text-xs text-gray-500">
        صفحة {page + 1} من {totalPages} ({total.toLocaleString('ar-EG-u-nu-latn')} نتيجة)
      </span>
      <button
        onClick={() => onPage(p => Math.min(totalPages - 1, p + 1))}
        disabled={page === totalPages - 1}
        className="px-3 py-1.5 text-xs font-bold bg-white border border-gray-200 rounded-lg disabled:opacity-40 hover:bg-gray-50 transition"
      >
        التالي
      </button>
    </div>
  );
}
