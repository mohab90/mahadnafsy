// The red strip at the top of a client's page: how many instalments are overdue (singular for one), and a button to the instalments tab. Nothing when none.
export const overdueText = (count: number): string => `لدى هذا العميل ${count} ${count === 1 ? 'قسط متأخر' : 'أقساط متأخرة'} —`;

export function OverdueInstallmentsBanner({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (count <= 0) return null;
  return (
    <div className="bg-red-600 text-white px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap">
      <div className="flex items-center gap-2 text-sm font-bold">
        <span className="text-lg">🔴</span>
        {overdueText(count)} يجب المتابعة
      </div>
      <button onClick={onOpen}
        className="text-xs bg-white text-red-700 font-bold px-3 py-1.5 rounded-lg hover:bg-red-50 transition flex-shrink-0">
        عرض الأقساط ←
      </button>
    </div>
  );
}
