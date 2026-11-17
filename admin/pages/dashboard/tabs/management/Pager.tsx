/** «السابق / التالي» under a list the server serves 50 rows at a time (the certificates screens). */
export default function Pager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (page: number) => void }) {
  if (pages <= 1) return <p className="py-2 text-center text-[11px] text-gray-400">{total.toLocaleString('ar-EG-u-nu-latn')} نتيجة</p>;
  const btn = 'rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 disabled:opacity-40';
  return (
    <div className="flex items-center justify-center gap-3 py-2" data-testid="pager">
      <button type="button" className={btn} disabled={page <= 1} onClick={() => onPage(page - 1)}>السابق</button>
      <span className="text-xs text-gray-600">صفحة {page.toLocaleString('ar-EG-u-nu-latn')} من {pages.toLocaleString('ar-EG-u-nu-latn')} — {total.toLocaleString('ar-EG-u-nu-latn')} نتيجة (٥٠ في الصفحة)</span>
      <button type="button" className={btn} disabled={page >= pages} onClick={() => onPage(page + 1)}>التالي</button>
    </div>
  );
}
