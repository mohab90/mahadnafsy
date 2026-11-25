// «خلي في علامه تظهر الاسم دا ترجمتك ولا ادخال موظف يعني طلب من عميل» (25 Nov 2026): where the English name a certificate prints came from, as the server says
// (api/lib/englishNameAuto.js nameSource). A name the system made can be corrected with the certificate's edit; the corrected one is the employee's.
export type EnglishNameSource = 'auto' | 'staff' | 'client' | null | undefined;

const LOOK: Record<'auto' | 'staff' | 'client', { label: string; title: string; cls: string }> = {
  auto: { label: 'ترجمة تلقائية', title: 'السيستم ترجم الاسم من العربي لأن محدش كتبه — راجعه، ولو محتاج تصحيح اضغط «تعديل»', cls: 'border-violet-200 bg-violet-50 text-violet-700' },
  staff: { label: 'إدخال موظف', title: 'الاسم ده كتبه موظف', cls: 'border-slate-200 bg-slate-50 text-slate-600' },
  client: { label: 'طلب العميل', title: 'الاسم ده العميل نفسه طلبه أو كتبه', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
};

/** The small mark beside an English name; nothing for a name kept before its source was recorded. A system name is a button that opens the edit when given one. */
export function EnglishNameSourceBadge({ source, onCorrect }: { source: EnglishNameSource; onCorrect?: () => void }) {
  if (!source) return null;
  const look = LOOK[source];
  const cls = `inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 text-[10px] font-bold leading-none ${look.cls}`;
  if (source === 'auto' && onCorrect) {
    return <button type="button" onClick={onCorrect} title={look.title} className={`${cls} hover:bg-violet-100`} data-testid="name-source-badge">{look.label}</button>;
  }
  return <span title={look.title} className={cls} data-testid="name-source-badge">{look.label}</span>;
}
