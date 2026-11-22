import { LayoutGrid, Table2 } from 'lucide-react';

/** «بطاقات / جدول»: how the clients are drawn. */
export function LayoutToggle({ layout, onChange }: { layout: 'cards' | 'table'; onChange: (next: 'cards' | 'table') => void }) {
  return (
    <div className="flex items-center gap-0.5 rounded-xl bg-gray-100 p-0.5" role="group" aria-label="طريقة العرض">
      {([['cards', 'بطاقات', LayoutGrid], ['table', 'جدول', Table2]] as const).map(([key, label, Icon]) => (
        <button key={key} type="button" aria-pressed={layout === key} onClick={() => onChange(key)}
          className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition ${layout === key ? 'bg-slate-800 text-white shadow-sm' : 'text-gray-600 hover:bg-gray-200'}`}>
          <Icon size={13} /> {label}
        </button>
      ))}
    </div>
  );
}
