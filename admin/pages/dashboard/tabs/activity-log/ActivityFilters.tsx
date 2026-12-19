// «سجل النظام»'s filter panel: search, who, department, part of the system, from/to, and «مسح الفلاتر».
import type React from 'react';
import { Search } from 'lucide-react';
import { anyFilter, DEPARTMENTS, SECTIONS, type ActorOption, type Filters } from './activityLogModel';

const field = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm';

type Props = { draft: Filters; onField: (key: keyof Filters, value: string) => void; onClear: () => void; actors: ActorOption[] };

export function ActivityFilters({ draft, onField, onClear, actors }: Props) {
  const set = (key: keyof Filters) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onField(key, event.target.value);
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <div className="grid gap-3 md:grid-cols-4">
        <label className="relative md:col-span-2">
          <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input autoComplete="off" value={draft.q} onChange={set('q')} placeholder="بحث في السجل — اسم، عميل، كود، إجراء..."
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-sm outline-none focus:border-indigo-400" />
        </label>
        <select value={draft.actor} onChange={set('actor')} className={field} aria-label="المسئول">
          <option value="">كل الموظفين</option>
          {actors.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
        </select>
        <select value={draft.department} onChange={set('department')} className={field} aria-label="القسم">
          <option value="">كل الأقسام</option>
          {DEPARTMENTS.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
      </div>
      <div className="mt-3 grid gap-3 md:grid-cols-4">
        <select value={draft.section} onChange={set('section')} className={field} aria-label="الجزء">
          <option value="">كل أجزاء السيستم</option>
          {SECTIONS.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
        <input type="date" value={draft.from} onChange={set('from')} className={field} aria-label="من" />
        <input type="date" value={draft.to} onChange={set('to')} className={field} aria-label="إلى" />
        <button type="button" disabled={!anyFilter(draft)} onClick={onClear}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-40">
          مسح الفلاتر
        </button>
      </div>
    </div>
  );
}
