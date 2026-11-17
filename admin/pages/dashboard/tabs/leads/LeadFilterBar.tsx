import { useState, type Dispatch, type SetStateAction } from 'react';

import type { Bundle, Course, LeadStatus, StaffMember } from '../../../../types';
import { BRANCH_ENUM_LABELS, STATUS_CFG } from '../leadUtils';
import { normBranchId } from './leadBranchUtils';
import { DEFAULT_SOURCES } from '../crmConstants';
import { groupSources } from '../../../../../shared/leadSources';
import { knownSourceName } from '../../../../../shared/leadSourceLabel';

type BranchOption = {
  id: string;
  label: string;
};

type FollowupFilter =
  | 'all'
  | 'today'
  | 'overdue'
  | 'past3d'
  | 'past7d'
  | 'past30d'
  | 'next3d'
  | 'next7d'
  | 'no_followup';

type Props = {
  visible: boolean;
  searchTerm: string;
  setSearchTerm: Dispatch<SetStateAction<string>>;
  isSalesOnly: boolean;
  assignedReps: Pick<StaffMember, 'id' | 'name'>[];
  /** Collection officers holding leads, listed after the sales under a line. */
  collectionHolders?: Array<{ id: string; name: string; count: number }>;
  assignFilter: Set<string>;
  setAssignFilter: Dispatch<SetStateAction<Set<string>>>;
  singleStatus: LeadStatus | '';
  setSingleStatus: Dispatch<SetStateAction<LeadStatus | ''>>;
  courses: Course[];
  bundles: Bundle[];
  courseFilter: string | null;
  setCourseFilter: Dispatch<SetStateAction<string | null>>;
  branchFilter: string | null;
  setBranchFilter: Dispatch<SetStateAction<string | null>>;
  instituteBranches: BranchOption[];
  salesSourceFilter: string;
  setSalesSourceFilter: Dispatch<SetStateAction<string>>;
  leadsFollowupFilter: FollowupFilter;
  setLeadsFollowupFilter: Dispatch<SetStateAction<FollowupFilter>>;
  showHiddenLeads: boolean;
  setShowHiddenLeads: Dispatch<SetStateAction<boolean>>;
  totalConverted: number;
  totalLost: number;
  /** Every source in use, from the server's counts — effectiveLeads may be one page. */
  knownSources?: string[];
  /** Leads per source as the server counted them (leadStats.bySource). */
  sourceCounts?: Record<string, number>;
  visibleLeadsCount: number;
};

export function LeadFilterBar({
  visible,
  searchTerm,
  setSearchTerm,
  isSalesOnly,
  assignedReps,
  collectionHolders = [],
  assignFilter,
  setAssignFilter,
  singleStatus,
  setSingleStatus,
  courses,
  bundles,
  courseFilter,
  setCourseFilter,
  branchFilter,
  setBranchFilter,
  instituteBranches,
  salesSourceFilter,
  setSalesSourceFilter,
  leadsFollowupFilter,
  setLeadsFollowupFilter,
  showHiddenLeads,
  setShowHiddenLeads,
  totalConverted,
  totalLost,
  knownSources = [],
  sourceCounts,
  visibleLeadsCount,
}: Props) {
  // The filters people reach for every day stay on the bar; course, branch, source and the hidden leads wait behind «فلاتر أكتر», open by themselves while one of them is in use.
  const [moreOpen, setMoreOpen] = useState(false);
  if (!visible) return null;

  const enumEntries = Object.entries(BRANCH_ENUM_LABELS).map(([id, label]) => ({ id, label }));
  const masterBranchOptions = instituteBranches.length > 0
    ? [
        ...instituteBranches,
        ...enumEntries.filter(e => !instituteBranches.some(b => normBranchId(b.id) === normBranchId(e.id))),
      ]
    : enumEntries;
  // One line per source, however it was spelled — «فيسبوك» / «Facebook» / «facebook » are one — each with
  // how many leads it has (shared/leadSources.ts). The counts are the server's when it sent them.
  const sourceGroups = groupSources(
    sourceCounts && Object.keys(sourceCounts).length
      ? sourceCounts
      : Object.fromEntries(knownSources.filter(Boolean).map(source => [source.trim(), 0])),
    DEFAULT_SOURCES,
  );
  const extraActive = [courseFilter, branchFilter, salesSourceFilter].filter(Boolean).length + (showHiddenLeads ? 1 : 0);
  const showExtra = moreOpen || extraActive > 0;
  const hasActiveFilters = assignFilter.size > 0 || singleStatus || courseFilter || branchFilter || searchTerm || showHiddenLeads || salesSourceFilter || leadsFollowupFilter !== 'all';

  return (
    <div className="flex flex-wrap items-center gap-1.5 bg-gray-50 rounded-xl border border-gray-100 px-2.5 py-1.5">
      <input
        value={searchTerm}
        onChange={e => setSearchTerm(e.target.value)}
        placeholder="بحث بالاسم أو الهاتف..."
        className="border border-gray-200 rounded-lg px-2.5 py-1 text-xs flex-shrink-0 w-48 bg-white"
      />
      {!isSalesOnly && assignedReps.length > 0 && (
        <select
          value={assignFilter.size === 1 ? [...assignFilter][0] : ''}
          onChange={e => setAssignFilter(e.target.value ? new Set([e.target.value]) : new Set())}
          className="border border-gray-200 rounded-lg px-2 py-1 text-xs bg-white focus:outline-none flex-shrink-0">
          <option value="">👤 كل السيلز</option>
          <option value="__none__">⬜ بدون سيلز</option>
          {assignedReps.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          {collectionHolders.length > 0 && <option disabled>──────────</option>}
          {collectionHolders.length > 0 && (
            <optgroup label="التحصيل">
              {collectionHolders.map(holder => (
                <option key={holder.id} value={holder.id}>{holder.name} ({holder.count.toLocaleString('ar-EG-u-nu-latn')})</option>
              ))}
            </optgroup>
          )}
        </select>
      )}
      <select
        value={singleStatus}
        onChange={e => setSingleStatus(e.target.value as LeadStatus | '')}
        className="border border-gray-200 rounded-lg px-2 py-1 text-xs bg-white focus:outline-none flex-shrink-0">
        <option value="">كل الحالات</option>
        {(Object.keys(STATUS_CFG) as LeadStatus[]).filter(s =>
          !['not_interested_hidden'].includes(s) &&
          // lead-status-subset: the two the desk table does not hold (see useLeadFilteringData)
          (isSalesOnly || !['converted', 'lost'].includes(s))
        ).map(s => (
          <option key={s} value={s}>{STATUS_CFG[s].label}</option>
        ))}
        {/* Not a status anyone picks — the cold-lead job writes it — but on 3 Oct 2026
            it was the status of 18,809 of the 20,367 leads, and with no option here
            there was no way to list them. */}
        <option value={'archived' as LeadStatus}>📦 مؤرشف</option>
      </select>
      <select
        value={leadsFollowupFilter}
        onChange={e => setLeadsFollowupFilter(e.target.value as FollowupFilter)}
        className={`border rounded-lg px-2 py-1 text-xs bg-white focus:outline-none flex-shrink-0 ${
          leadsFollowupFilter !== 'all' ? 'border-blue-400 bg-blue-50 text-blue-800 font-bold' : 'border-gray-200'
        }`}>
        <option value="all">📅 كل المتابعات</option>
        <option value="today">🔴 متابعة اليوم</option>
        <option value="overdue">⚠️ متأخرة</option>
        <option value="past3d">🕐 فاتت 3 أيام</option>
        <option value="past7d">🕐 فاتت أسبوع</option>
        <option value="past30d">🕐 فاتت شهر</option>
        <option value="next3d">🟢 خلال 3 أيام</option>
        <option value="next7d">🟢 خلال أسبوع</option>
        <option value="no_followup">❓ بدون متابعة</option>
      </select>
      <button type="button" onClick={() => setMoreOpen(open => !open)}
        className={`px-2 py-1 rounded-lg text-xs font-bold border transition flex-shrink-0 ${extraActive > 0 ? 'bg-blue-50 text-blue-800 border-blue-300' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-100'}`}>
        فلاتر أكتر{extraActive > 0 ? ` (${extraActive})` : ''} {showExtra ? '▴' : '▾'}
      </button>
      {hasActiveFilters && (
        <button
          onClick={() => { setAssignFilter(new Set()); setSingleStatus(''); setCourseFilter(null); setBranchFilter(null); setSearchTerm(''); setShowHiddenLeads(false); setSalesSourceFilter(''); setLeadsFollowupFilter('all'); }}
          className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-red-600 bg-red-50 border border-red-200 hover:bg-red-100 transition font-bold flex-shrink-0">
          ✕ مسح
        </button>
      )}
      {!isSalesOnly && (
        <div className="mr-auto flex gap-2 text-[11px] text-gray-500 items-center flex-shrink-0">
          <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 bg-green-500 rounded-full" /> {totalConverted}</span>
          <span className="flex items-center gap-1"><span className="w-1.5 h-1.5 bg-red-400 rounded-full" /> {totalLost}</span>
          <span className="text-gray-400">{visibleLeadsCount}</span>
        </div>
      )}
      {showExtra && (
        <div className="flex w-full flex-wrap items-center gap-1.5 border-t border-gray-100 pt-1.5">
        {(courses.length > 0 || bundles.length > 0) && (
          <select
            value={courseFilter ?? ''}
            onChange={e => setCourseFilter(e.target.value || null)}
            className="border border-gray-200 rounded-lg px-2 py-1 text-xs bg-white focus:outline-none max-w-[130px] flex-shrink-0">
            <option value="">🎓 كل الكورسات</option>
            <option value="__none__">⬜ بدون كورس</option>
            {courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
            {bundles.map(b => <option key={b.id} value={b.id}>📚 {b.title}</option>)}
          </select>
        )}
        {masterBranchOptions.length > 0 && (
          <select
            value={branchFilter ?? ''}
            onChange={e => setBranchFilter(e.target.value || null)}
            className="border border-gray-200 rounded-lg px-2 py-1 text-xs bg-white focus:outline-none font-sans flex-shrink-0">
            <option value="">🏢 كل الفروع</option>
            <option value="__none__">⬜ بدون فرع</option>
            {masterBranchOptions.map((opt) => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
          </select>
        )}
        {sourceGroups.length > 0 && (
          <select
            value={salesSourceFilter}
            onChange={e => setSalesSourceFilter(e.target.value)}
            className="border border-gray-200 rounded-lg px-1.5 py-1 text-xs bg-white focus:outline-none flex-shrink-0 max-w-[130px]">
            <option value="">📡 مصادر</option>
            <option value="__none__">⬜ بدون مصدر</option>
            {sourceGroups.map(group => <option key={group.key} value={group.variants.map(variant => variant.name).join('||')}>{knownSourceName(group.name) || group.name} ({group.total.toLocaleString('ar-EG-u-nu-latn')})</option>)}
          </select>
        )}
        <button
          onClick={() => setShowHiddenLeads(v => !v)}
          title={showHiddenLeads ? 'عرض الكل' : 'عرض المخفيين فقط'}
          className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-bold border transition flex-shrink-0 ${showHiddenLeads ? 'bg-amber-100 text-amber-700 border-amber-300' : 'bg-gray-50 text-gray-500 border-gray-200 hover:bg-gray-100'}`}>
          {showHiddenLeads ? '👁 الكل' : '🙈 مخفيون'}
        </button>
        </div>
      )}
    </div>
  );
}
