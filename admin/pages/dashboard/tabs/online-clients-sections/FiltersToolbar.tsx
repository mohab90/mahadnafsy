import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Eye, Search, SlidersHorizontal } from 'lucide-react';
import { cairoDateOnly, cairoDaysAgo } from '../../../../../shared/cairoDate';
import type { Bundle, Course, DaqqiRound, StaffMember } from '../../../../types';
import { SUB_STATUS_CFG } from '../../dashboardShared';
import { FOLLOW_FILTERS, type FollowFilter } from '../../../../lib/clientFollowUp';
import { isCollectionJob } from '../../../../constants/permissions';

/** The collection filter's «none»: clients with no collection officer. */
export const NO_COLLECTOR = '__none__';

// The date filter's quick ranges, in Cairo days; «مخصص» opens the two dates.
const DATE_PRESETS: [string, string, number][] = [
  ['today', 'النهارده', 0], ['yesterday', 'أمس', 1], ['7', 'آخر 7 أيام', 6], ['15', 'آخر 15 يوم', 14], ['30', 'آخر 30 يوم', 29],
];

type HousingInfo = { roundId: string; roundCode: string; receptionId: string; receptionName: string };

interface Props {
  isDaqqiClientsTab: boolean;
  collOnlineSearch: string;
  setCollOnlineSearch: (v: string) => void;
  setCollOnlinePage: (n: number) => void;
  daqqiHousingFilter: 'all'|'housed'|'unhoused';
  setDaqqiHousingFilter: (v: 'all'|'housed'|'unhoused') => void;
  daqqiRoundFilter: string;
  setDaqqiRoundFilter: (v: string) => void;
  salesOwnDaqqiRounds: DaqqiRound[];
  housingMap: Map<string, HousingInfo>;
  daqqiReceptionFilter: string;
  setDaqqiReceptionFilter: (v: string) => void;
  collOnlineRemainingFilter: 'all'|'has_remaining'|'paid';
  setCollOnlineRemainingFilter: (v: 'all'|'has_remaining'|'paid') => void;
  collOnlineCollectionFilter: string;
  setCollOnlineCollectionFilter: (v: string) => void;
  isOnlineManager: boolean;
  isAdmin: boolean;
  onlineTeamMembers: StaffMember[];
  staffMembers: StaffMember[];
  collOnlineCertFilter: 'all'|'has_cert'|'no_cert';
  collOnlineStatusFilter: string;
  setCollOnlineStatusFilter: (v: string) => void;
  collOnlineFollowFilter: FollowFilter;
  setCollOnlineFollowFilter: (v: FollowFilter) => void;
  followCounts: { overdue: number; today: number; tomorrow: number };
  setCollOnlineCertFilter: (v: 'all'|'has_cert'|'no_cert') => void;
  collOnlineCourseFilter: string;
  setCollOnlineCourseFilter: (v: string) => void;
  courses: Course[];
  bundles: Bundle[];
  collOnlineDateFrom: string;
  setCollOnlineDateFrom: (v: string) => void;
  collOnlineDateTo: string;
  setCollOnlineDateTo: (v: string) => void;
  vc: Record<string, boolean>;
  toggleCol: (col: string) => void;
  /** The cards / table switch, drawn in the same row as the column control. */
  viewToggle?: ReactNode;
}

const COLUMNS: [string, string][] = [
  ['courses', 'الكورسات'], ['value', 'القيمة'], ['paid', 'المدفوع'], ['remaining', 'المتبقي'],
  ['installments', 'الأقساط'], ['status', 'الحالة'], ['sales', 'المسئول'],
  ['contact', 'التواصل والمتابعة'], ['createdAt', 'تاريخ الاشتراك'], ['certificates', 'الشهادات'],
];

/** «تحكم في الأعمدة» as a menu: it opens over the page instead of pushing the table down. */
function ColumnsMenu({ vc, toggleCol }: { vc: Record<string, boolean>; toggleCol: (col: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const hidden = COLUMNS.filter(([col]) => vc[col] === false).length;
  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} onClick={() => setOpen(value => !value)}
        className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-600 transition hover:bg-gray-50">
        <Eye size={13} /> الأعمدة
        {hidden > 0 && <span className="rounded-full bg-amber-100 px-1.5 text-[10px] text-amber-700">{hidden} مخفي</span>}
        <ChevronDown size={12} className={`text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-1 grid w-56 gap-1.5 rounded-xl border border-gray-200 bg-white p-3 shadow-lg">
          {COLUMNS.map(([col, label]) => (
            <label key={col} className="flex cursor-pointer select-none items-center gap-2 text-xs">
              <input type="checkbox" checked={vc[col] !== false} onChange={() => toggleCol(col)} className="accent-teal-500" />
              {label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function FiltersToolbar({
  isDaqqiClientsTab, collOnlineSearch, setCollOnlineSearch, setCollOnlinePage,
  daqqiHousingFilter, setDaqqiHousingFilter, daqqiRoundFilter, setDaqqiRoundFilter,
  salesOwnDaqqiRounds, housingMap, daqqiReceptionFilter, setDaqqiReceptionFilter,
  collOnlineRemainingFilter, setCollOnlineRemainingFilter,
  collOnlineCollectionFilter, setCollOnlineCollectionFilter, isOnlineManager, isAdmin,
  onlineTeamMembers, staffMembers, collOnlineCertFilter, setCollOnlineCertFilter,
  collOnlineStatusFilter, setCollOnlineStatusFilter,
  collOnlineFollowFilter, setCollOnlineFollowFilter, followCounts,
  collOnlineCourseFilter, setCollOnlineCourseFilter, courses, bundles,
  collOnlineDateFrom, setCollOnlineDateFrom, collOnlineDateTo, setCollOnlineDateTo,
  vc, toggleCol, viewToggle,
}: Props) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  // How many of the dropdown filters are set, for the phone's «فلاتر» button.
  const activeFilters = [
    collOnlineRemainingFilter !== 'all', collOnlineCourseFilter, collOnlineDateFrom || collOnlineDateTo, collOnlineCollectionFilter,
    collOnlineCertFilter !== 'all', collOnlineStatusFilter, collOnlineFollowFilter, daqqiHousingFilter !== 'all', daqqiRoundFilter, daqqiReceptionFilter,
  ].filter(Boolean).length;
  const [datePreset, setDatePreset] = useState(collOnlineDateFrom || collOnlineDateTo ? 'custom' : '');
  const pickDate = (preset: string) => {
    setDatePreset(preset);
    setCollOnlinePage(1);
    const quick = DATE_PRESETS.find(([key]) => key === preset);
    if (quick) {
      const [, , back] = quick;
      setCollOnlineDateFrom(cairoDaysAgo(back));
      setCollOnlineDateTo(preset === 'yesterday' ? cairoDaysAgo(1) : cairoDateOnly());
    } else if (preset === '') {
      setCollOnlineDateFrom('');
      setCollOnlineDateTo('');
    }
  };
  // The word «متابعات» is dropped on a phone, where three chips must share one line. «فات ميعادها», not «متأخرة»: on a phone the chip read «🔴 متأخرة 8» beside
  // «متأخرين 22 عميل» on the branch's report, which are the clients late on their instalment (6 Dec 2026, L19).
  const chips: Array<[FollowFilter, ReactNode, number, string]> = [
    ['overdue', <>🔴 <span className="hidden md:inline">متابعات </span>فات ميعادها</>, followCounts.overdue, 'border-red-200 bg-red-50 text-red-700'],
    ['today', <>🟡 <span className="hidden md:inline">متابعات </span>النهاردة</>, followCounts.today, 'border-amber-200 bg-amber-50 text-amber-800'],
    ['tomorrow', '📅 بكرة', followCounts.tomorrow, 'border-indigo-200 bg-indigo-50 text-indigo-700'],
  ];
  return (
    <>
      {/* One row, wrapping rather than scrolling sideways: the search and the filters, then the follow-ups (who must be
          called today, one click away, with how many), then — after a gap, at the far end — the cards / table switch
          and the columns menu side by side. */}
      {/* On a phone: the search and one «فلاتر» button on a line, the dropdowns two to a line behind it, then the
          follow-ups and the view switch. From a tablet up everything is the one row. */}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <div className="flex w-full items-center gap-2 md:contents">
        <div className="relative min-w-0 flex-1 md:w-[140px] md:flex-none">
          <Search size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={collOnlineSearch} onChange={e=>{setCollOnlineSearch(e.target.value);setCollOnlinePage(1);}}
            placeholder="بحث اسم / هاتف..."
            className="w-full border border-gray-200 rounded-lg pr-7 pl-3 py-1.5 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-200" />
        </div>
        <button type="button" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(value => !value)}
          className={`flex shrink-0 items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-bold md:hidden ${activeFilters ? 'border-teal-400 bg-teal-50 text-teal-700' : 'border-gray-200 bg-white text-gray-600'}`}>
          <SlidersHorizontal size={13} /> فلاتر{activeFilters > 0 && <span className="rounded-full bg-teal-600 px-1.5 text-[10px] text-white">{activeFilters}</span>}
        </button>
        </div>
        <div className={`${filtersOpen ? 'grid' : 'hidden'} w-full grid-cols-2 gap-2 md:contents [&_select]:w-full [&_select]:min-w-0 md:[&_select]:w-auto`}>
        {isDaqqiClientsTab && (
          <>
            <select value={daqqiHousingFilter} onChange={e=>{setDaqqiHousingFilter(e.target.value as 'all'|'housed'|'unhoused');setCollOnlinePage(1);}}
              className="border border-indigo-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none">
              <option value="all">كل التسكين</option>
              <option value="housed">مسكنين ✅</option>
              <option value="unhoused">غير مسكنين ❌</option>
            </select>
            <select value={daqqiRoundFilter} onChange={e=>{setDaqqiRoundFilter(e.target.value);setCollOnlinePage(1);}}
              className="border border-indigo-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none max-w-[240px]">
              <option value="">كل الروندات</option>
              {(salesOwnDaqqiRounds ?? []).map((r: DaqqiRound) => (
                <option key={r.id} value={r.id}>{r.code} — {r.instructorName || 'محاضر غير محدد'} — {r.dayOfWeek} {r.timeSlot}</option>
              ))}
            </select>
            {/* فلتر رسيبشن الدقي */}
            {(() => {
              const uniqueReceptions = Array.from(
                new Map([...housingMap.values()].map(h => [h.receptionId, { id: h.receptionId, name: h.receptionName }])).values()
              );
              return uniqueReceptions.length > 0 ? (
                <select value={daqqiReceptionFilter} onChange={e=>{setDaqqiReceptionFilter(e.target.value);setCollOnlinePage(1);}}
                  className="border border-indigo-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none max-w-[160px]">
                  <option value="">كل الريسبشن</option>
                  {uniqueReceptions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              ) : null;
            })()}
          </>
        )}
        {/* Status is the tabs' — «النشطين، المنتهين، المتوقفين، المستردين». A
            status dropdown beside them only ever narrowed a tab to nothing. */}
        <select value={collOnlineRemainingFilter} onChange={e=>{setCollOnlineRemainingFilter(e.target.value as 'all'|'has_remaining'|'paid');setCollOnlinePage(1);}}
          className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none">
          <option value="all">كل المدفوعات</option>
          <option value="has_remaining">لديه متبقي</option>
          <option value="paid">مكتمل الدفع</option>
        </select>
        {/* فلتر مسئول التحصيل — للأونلاين فقط */}
        {!isDaqqiClientsTab && (
          <select value={collOnlineCollectionFilter} onChange={e=>{setCollOnlineCollectionFilter(e.target.value);setCollOnlinePage(1);}}
            className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none max-w-[150px]">
            <option value="">كل مسئولي التحصيل</option>
            <option value={NO_COLLECTOR}>⚠️ بدون مسئول تحصيل</option>
            {(isOnlineManager ? onlineTeamMembers : isAdmin ? staffMembers : staffMembers).filter(s => isCollectionJob(s.role)).map(s => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        )}
        <select value={collOnlineFollowFilter} onChange={e=>{setCollOnlineFollowFilter(e.target.value as FollowFilter);setCollOnlinePage(1);}}
          aria-label="المتابعات" className={`border rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none ${collOnlineFollowFilter ? 'border-teal-400 font-bold text-teal-700' : 'border-gray-200'}`}>
          {FOLLOW_FILTERS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        {/* «فلتر بحالة العميل» — the table's «الحالة» */}
        <select value={collOnlineStatusFilter} onChange={e=>{setCollOnlineStatusFilter(e.target.value);setCollOnlinePage(1);}}
          aria-label="حالة العميل" className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none">
          <option value="">كل الحالات</option>
          {Object.entries(SUB_STATUS_CFG).map(([key, cfg]) => <option key={key} value={key}>{cfg.label}</option>)}
        </select>
        {/* فلتر الشهادات */}
        <select value={collOnlineCertFilter} onChange={e=>{setCollOnlineCertFilter(e.target.value as 'all'|'has_cert'|'no_cert');setCollOnlinePage(1);}}
          className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none">
          <option value="all">كل الشهادات</option>
          <option value="has_cert">لديه شهادة</option>
          <option value="no_cert">بدون شهادة</option>
        </select>
        <select value={collOnlineCourseFilter} onChange={e=>{setCollOnlineCourseFilter(e.target.value);setCollOnlinePage(1);}}
          className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none max-w-[160px]">
          <option value="">كل الكورسات</option>
          {courses.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}
          {bundles.map(b=><option key={`bundle:${b.id}`} value={`bundle:${b.id}`}>📦 {b.title}</option>)}
        </select>
        <select value={datePreset} onChange={e => pickDate(e.target.value)}
          className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none" title="تاريخ الاشتراك">
          <option value="">كل التواريخ</option>
          {DATE_PRESETS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          <option value="custom">من — إلى</option>
        </select>
        {datePreset === 'custom' && (<>
          <input type="date" value={collOnlineDateFrom} onChange={e=>{setCollOnlineDateFrom(e.target.value);setCollOnlinePage(1);}}
            className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none" title="من تاريخ" />
          <input type="date" value={collOnlineDateTo} onChange={e=>{setCollOnlineDateTo(e.target.value);setCollOnlinePage(1);}}
            className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-white focus:outline-none" title="إلى تاريخ" />
        </>)}
        {(collOnlineSearch||collOnlineRemainingFilter!=='all'||collOnlineCourseFilter||collOnlineDateFrom||collOnlineDateTo||collOnlineCollectionFilter||collOnlineCertFilter!=='all'||collOnlineStatusFilter||daqqiHousingFilter!=='all'||daqqiRoundFilter||daqqiReceptionFilter) && (
          <button onClick={()=>{setCollOnlineSearch('');setCollOnlineRemainingFilter('all');setCollOnlineCourseFilter('');setCollOnlineDateFrom('');setCollOnlineDateTo('');setDatePreset('');setCollOnlineCollectionFilter('');setCollOnlineCertFilter('all');setCollOnlineStatusFilter('');setDaqqiHousingFilter('all');setDaqqiRoundFilter('');setDaqqiReceptionFilter('');setCollOnlinePage(1);}}
            className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-gray-50 text-gray-500 hover:bg-gray-100">مسح الفلاتر</button>
        )}
        {/* Export lives in ⚙️ الإعدادات now, on both halves of the screen. */}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 md:gap-2" role="group" aria-label="المتابعات">
        {chips.map(([key, label, count, tone]) => (
          <button key={key} type="button" aria-pressed={collOnlineFollowFilter === key}
            onClick={() => { setCollOnlineFollowFilter(collOnlineFollowFilter === key ? '' : key); setCollOnlinePage(1); }}
            className={`rounded-xl border px-2.5 py-1.5 text-xs font-bold transition md:px-3 ${tone} ${collOnlineFollowFilter === key ? 'ring-2 ring-offset-1 ring-teal-400' : 'opacity-90 hover:opacity-100'}`}>
            {label} <span className="mr-1 rounded-full bg-white/70 px-1.5 font-extrabold">{count}</span>
          </button>
        ))}
        {collOnlineFollowFilter && <button type="button" onClick={() => { setCollOnlineFollowFilter(''); setCollOnlinePage(1); }} className="text-xs font-bold text-gray-500 hover:text-gray-700">✕ إلغاء</button>}
        </div>
        {/* After a gap, at the far end of the same row: how the list is drawn, and which columns it shows. */}
        <div className="ms-auto flex flex-wrap items-center gap-1.5">
          {viewToggle}
          <ColumnsMenu vc={vc} toggleCol={toggleCol} />
        </div>
      </div>
    </>
  );
}
