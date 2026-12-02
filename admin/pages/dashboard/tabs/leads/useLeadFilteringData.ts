import { useCallback, useMemo } from 'react';
import { cairoDateOnly, cairoDaysAgo, cairoDaysAhead } from '../../../../../shared/cairoDate';
import type { BranchOption } from '../../../../hooks/useBranches';
import type { LeadItem, LeadStatus, StaffMember } from '../../../../types';
import { DEFAULT_SOURCES, isOnlineSource } from '../crmConstants';
import { sourceKey } from '../../../../../shared/leadSources';
import {
  BRANCH_ENUM_LABELS,
  PIPELINE_COLS,
  calcLeadScore,
  getLeadBranchRaw,
  getRottenLevel,
} from '../leadUtils';
import { normBranchId } from './leadBranchUtils';
import { isOpenLeadStatus } from '../../../../../shared/leadStatuses';
import { matchesSearch, foldText, SEARCH_MIN_CHARS } from '../../../../lib/clientSearch';

type FollowupFilter =
  | 'all'
  | 'no_followup'
  | 'today'
  | 'overdue'
  | 'past3d'
  | 'past7d'
  | 'past30d'
  | 'next3d'
  | 'next7d';

type UseLeadFilteringDataArgs = {
  effectiveLeads: LeadItem[];
  leads: LeadItem[];
  salesReps: StaffMember[];
  selectedId: string | null;
  isSalesOnly: boolean;
  assignFilter: Set<string>;
  searchTerm: string;
  tagFilter: string | null;
  sourceFilter: Set<string>;
  courseFilter: string | null;
  branchFilter: string | null;
  singleStatus: LeadStatus | '';
  showHiddenLeads: boolean;
  rottenFilter: boolean;
  salesSourceFilter: string;
  leadsFollowupFilter: FollowupFilter;
  statusFilter: Set<LeadStatus>;
  instituteBranches: BranchOption[];
  pipelineColumns?: LeadStatus[];
};

export function useLeadFilteringData({
  effectiveLeads,
  leads,
  salesReps,
  selectedId,
  isSalesOnly,
  assignFilter,
  searchTerm,
  tagFilter,
  sourceFilter,
  courseFilter,
  branchFilter,
  singleStatus,
  showHiddenLeads,
  rottenFilter,
  salesSourceFilter,
  leadsFollowupFilter,
  statusFilter,
  instituteBranches,
  pipelineColumns = PIPELINE_COLS,
}: UseLeadFilteringDataArgs) {
  const today = cairoDateOnly();
  const activeLead = selectedId ? (leads.find((lead) => lead.id === selectedId) ?? null) : null;

  const assignedReps = useMemo(() => salesReps
    .map((staff) => ({ id: staff.id, name: staff.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar')), [salesReps]);

  // What the filter bar asks for, on its own.
  //
  // Kept separate from the three exclusions below it — hidden, online sources
  // and converted/lost — because those belong to the pipeline and table views,
  // not to the archive ones, which exist precisely to work through old
  // converted data. Exported so «محلي قديم» and «دولي» can honour the same
  // filters without a second copy of this predicate drifting from it.
  const matchesFilters = useCallback((lead: LeadItem) => (
    (isSalesOnly || sourceFilter.size === 0 || sourceFilter.has(lead.source || '')) &&
    (isSalesOnly || assignFilter.size === 0 || (() => {
      if (assignFilter.has('__none__')) return !lead.assignedSalesId && !lead.assignedSalesName;
      // A collection officer chosen in the filter: the leads handed to them too.
      return assignFilter.has(lead.assignedSalesId || '') || assignFilter.has(lead.assignedCsId || '')
        || (!lead.assignedSalesId && assignFilter.has(lead.assignedSalesName || ''));
    })()) &&
    (!tagFilter || (lead.tags || []).includes(tagFilter)) &&
    (courseFilter === null || (courseFilter === '__none__'
      ? !(lead.interestedCourseIds || []).length
      : (lead.interestedCourseIds || []).includes(courseFilter)
    )) &&
    (branchFilter === null || (branchFilter === '__none__'
      ? !getLeadBranchRaw(lead)
      : (() => {
          const raw = getLeadBranchRaw(lead);
          if (!raw) return false;
          if (raw === branchFilter) return true;
          const normRaw = normBranchId(raw);
          const normFilter = normBranchId(branchFilter);
          if (normRaw === normFilter) return true;
          const filterLabel = instituteBranches.find((branch) => branch.id === branchFilter)?.label
            || BRANCH_ENUM_LABELS[branchFilter] || BRANCH_ENUM_LABELS[normFilter];
          return !!filterLabel && (raw === filterLabel || normBranchId(raw) === normBranchId(filterLabel));
        })()
    )) &&
    (singleStatus === '' || lead.status === singleStatus) &&
    (!rottenFilter || getRottenLevel(lead) >= 1) &&
    !!(lead.name?.trim() || lead.phone?.trim()) &&
    (!salesSourceFilter || (salesSourceFilter === '__none__' ? !lead.source?.trim() : salesSourceFilter.split('||').includes(lead.source || ''))) &&
    (leadsFollowupFilter === 'all' || (() => {
      const todayDate = cairoDateOnly();
      const nextFollowupDate = lead.nextFollowUpDate || '';
      if (leadsFollowupFilter === 'no_followup') return !nextFollowupDate;
      if (!nextFollowupDate) return false;
      const past3 = cairoDaysAgo(3);
      const past7 = cairoDaysAgo(7);
      const past30 = cairoDaysAgo(30);
      const next3 = cairoDaysAhead(3);
      const next7 = cairoDaysAhead(7);
      if (leadsFollowupFilter === 'today') return nextFollowupDate === todayDate;
      if (leadsFollowupFilter === 'overdue') return nextFollowupDate < todayDate;
      if (leadsFollowupFilter === 'past3d') return nextFollowupDate >= past3 && nextFollowupDate < todayDate;
      if (leadsFollowupFilter === 'past7d') return nextFollowupDate >= past7 && nextFollowupDate < todayDate;
      if (leadsFollowupFilter === 'past30d') return nextFollowupDate >= past30 && nextFollowupDate < todayDate;
      if (leadsFollowupFilter === 'next3d') return nextFollowupDate > todayDate && nextFollowupDate <= next3;
      if (leadsFollowupFilter === 'next7d') return nextFollowupDate > todayDate && nextFollowupDate <= next7;
      return true;
    })()) &&
    // The same search as every other list (lib/clientSearch.ts).
    matchesSearch(searchTerm, { name: lead.name, phone: lead.phone, email: lead.email, code: lead.clientCode, extra: [lead.notes] })
  ), [isSalesOnly, assignFilter, searchTerm, tagFilter, sourceFilter, courseFilter, branchFilter, singleStatus, rottenFilter, salesSourceFilter, leadsFollowupFilter, instituteBranches]);

  const visibleLeads = useMemo(() => effectiveLeads.filter((lead) =>
    (showHiddenLeads ? lead.hidden === true : !lead.hidden) &&
    (isSalesOnly || !isOnlineSource(lead.source)) &&
    // Distributed only. The desk works this table by rep; an undistributed lead
    // has no rep to work it, and its home is the محلي جديد / دولي جديد pool,
    // where the bulk-assign tooling lives. Counting both here made the header
    // read 28,568 — a number that answered no question anyone was asking.
    // A rep sees only their own leads anyway, so this is a no-op for them.
    // Searching for a person, or asking for the leads nobody has, finds the unowned ones too (api/lib/leadTableFilter.js the same).
    (isSalesOnly || !!lead.assignedSalesId || foldText(searchTerm).length >= SEARCH_MIN_CHARS || assignFilter.has('__none__')) &&
    // lead-status-subset: the desk table hides only what moved elsewhere (a sale to the clients, a loss to the archive); api/lib/leadTableFilter.js the same
    !['converted', 'lost'].includes((lead.status || '').toLowerCase()) &&
    matchesFilters(lead)
  ), [effectiveLeads, showHiddenLeads, isSalesOnly, matchesFilters, searchTerm, assignFilter]);

  const scoredLeads = useMemo(() =>
    [...visibleLeads]
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .map((lead) => ({ ...lead, _score: calcLeadScore(lead) })),
    [visibleLeads]
  );

  const activeStatusCols = useMemo(() => {
    const alwaysOn: LeadStatus[] = ['new', 'interested_booking', 'interested_followup', 'no_answer_wa', 'no_answer_nowa', 'not_interested'];
    const inUse = new Set(visibleLeads.map((lead) => lead.status));
    const baseCols = pipelineColumns.filter((status) => alwaysOn.includes(status) || inUse.has(status));
    return statusFilter.size === 0 ? baseCols : baseCols.filter((status) => statusFilter.has(status));
  }, [visibleLeads, statusFilter, pipelineColumns]);

  const overdueLeads = useMemo(() =>
    leads
      .filter((lead) => !lead.hidden && lead.nextFollowUpDate && lead.nextFollowUpDate <= today && isOpenLeadStatus(lead.status))
      .sort((a, b) => (a.nextFollowUpDate || '').localeCompare(b.nextFollowUpDate || '')),
    [leads, today]
  );

  // One entry per source however it was spelled (shared/leadSources.ts), not one per spelling.
  const sourceOptions = useMemo(() => {
    const fromLeads = effectiveLeads.map((lead) => lead.source).filter(Boolean) as string[];
    const seen = new Set<string>();
    return [...DEFAULT_SOURCES, ...fromLeads].filter(source => {
      const key = sourceKey(source);
      return key && !seen.has(key) && seen.add(key);
    });
  }, [effectiveLeads]);

  return { activeLead, assignedReps, visibleLeads, scoredLeads, activeStatusCols, overdueLeads, sourceOptions, today, matchesFilters };
}
