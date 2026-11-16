import { useState } from 'react';
import { useRememberedState } from '../../lib/rememberedState';

// Lead-list filter state, lifted out of the Dashboard god-hub (pure UI state, no
// effects). Returns identical names so the component body is unchanged apart from
// the single destructure that replaces the useState lines.
export function useLeadFilters() {
  const [leadsSearch, setLeadsSearch] = useRememberedState('leads.search', '');
  const [leadsStatusFilter, setLeadsStatusFilter] = useRememberedState<string[]>('leads.status', []); // empty = hide converted+hidden
  const [leadsFollowupFilter, setLeadsFollowupFilter] = useRememberedState<'all' | 'today' | 'overdue'>('leads.followup', 'all');
  const [leadsBranchFilter, setLeadsBranchFilter] = useRememberedState<'all' | string>('leads.branch', 'all');
  const [leadsSalesFilter, setLeadsSalesFilter] = useRememberedState<string>('leads.sales', 'all');
  const [leadsCourseFilter, setLeadsCourseFilter] = useRememberedState<string>('leads.course', 'all');
  return {
    leadsSearch, setLeadsSearch,
    leadsStatusFilter, setLeadsStatusFilter,
    leadsFollowupFilter, setLeadsFollowupFilter,
    leadsBranchFilter, setLeadsBranchFilter,
    leadsSalesFilter, setLeadsSalesFilter,
    leadsCourseFilter, setLeadsCourseFilter,
  };
}
