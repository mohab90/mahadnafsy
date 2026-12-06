import { Search } from 'lucide-react';
import type { ClientDbSort, ClientDbTypeFilter } from './clientDbRules';
import { useBranches } from '../../../../hooks/useBranches';

interface Props {
  search: string; onSearch: (value: string) => void;
  typeFilter: ClientDbTypeFilter; onType: (value: ClientDbTypeFilter) => void;
  branchFilter: string; onBranch: (value: string) => void; branchOptions: Array<{ value: string; label: string }>;
  courseFilter: string; onCourse: (value: string) => void; courseOptions: Array<{ id: string; title: string }>;
  sort: ClientDbSort; onSort: (value: ClientDbSort) => void;
  /** What the server counted for this account: a kind outside its reach is not offered. */
  seen?: { subscribers: boolean; leads: boolean; registrations: boolean };
  total: number; loading: boolean; failed: boolean; onRetry: () => void;
}

const SELECT = 'border border-gray-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-300';

/** The search, the type, branch, course and sort of «قاعدة العملاء», and how many results the server found. */
export function ClientDbFilters({ search, onSearch, typeFilter, onType, branchFilter, onBranch, branchOptions, courseFilter, onCourse, courseOptions, sort, onSort, seen, total, loading, failed, onRetry }: Props) {
  // «مشتركو التجمع» only while the branch is on, as the menu reads it (6 Dec 2026, U8).
  const tagamoaOn = useBranches().some(branch => String(branch.id).toUpperCase() === 'TAGAMOA');
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-3 shadow-sm">
      <div className="flex flex-wrap gap-2 items-center">
        {/* Search — compact */}
        <div className="relative w-48">
          <Search size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="اسم / هاتف / كود..."
            value={search}
            onChange={e => onSearch(e.target.value)}
            className="w-full border border-gray-200 rounded-lg pr-8 px-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-300"
          />
        </div>

        {/* Type filter with online/daqqi distinction */}
        <select value={typeFilter} onChange={e => onType(e.target.value as ClientDbTypeFilter)} className={SELECT}>
          <option value="all">كل الأنواع</option>
          <option value="subscriber">مشتركون (كل)</option>
          <option value="subscriber_online">مشتركون أونلاين</option>
          <option value="subscriber_daqqi">مشتركو الدقي</option>
          {(tagamoaOn || typeFilter === 'subscriber_regular') && <option value="subscriber_regular">مشتركو التجمع</option>}
          {seen?.leads !== false && (<>
            <option value="lead">عملاء محتملون (كل)</option>
            <option value="lead_local">عملاء محتملون محليون</option>
            <option value="lead_intl">عملاء محتملون دوليون</option>
          </>)}
          {seen?.registrations !== false && <option value="registration">تسجيلات الموقع (غير مصنَّفة)</option>}
        </select>

        {/* Branch filter */}
        {branchOptions.length > 1 && (
          <select value={branchFilter} onChange={e => onBranch(e.target.value)} className={SELECT}>
            <option value="">كل الفروع</option>
            {branchOptions.map(b => (
              <option key={b.value} value={b.value}>{b.label}</option>
            ))}
          </select>
        )}

        {/* Course filter */}
        {courseOptions.length > 0 && (
          <select value={courseFilter} onChange={e => onCourse(e.target.value)} className={`${SELECT} max-w-[160px]`}>
            <option value="">كل الكورسات</option>
            {courseOptions.map(c => (
              <option key={c.id} value={c.id}>{c.title}</option>
            ))}
          </select>
        )}

        {/* Sort */}
        <select value={sort} onChange={e => onSort(e.target.value as ClientDbSort)} className={SELECT}>
          <option value="date_desc">الأحدث أولاً</option>
          <option value="date_asc">الأقدم أولاً</option>
          <option value="name_asc">أبجدي</option>
        </select>

        <span className="text-xs text-gray-500 font-medium mr-auto">
          {total.toLocaleString('ar-EG-u-nu-latn')} نتيجة{loading ? ' …' : ''}
          {failed && <button type="button" onClick={onRetry} className="mr-2 rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">تعذر التحميل — إعادة المحاولة</button>}
        </span>
      </div>
    </div>
  );
}
