import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useRememberedState } from '../../../../lib/rememberedState';
import { isMobileNow } from '../../../../hooks/useIsMobile';
import { FOLLOW_FILTERS, type FollowFilter } from '../../../../lib/clientFollowUp';
import { viewTabFromUrl, type OnlineViewTab } from './clientsScreenRules';

/**
 * What the person has chosen on «العملاء الأونلاين» / «عملاء الدقي»: the search, the filters, the page, the layout, the open view tab and a staff-built tab.
 * The search, the filters and the page outlive a save or a return to the screen (lib/rememberedState.ts), each list its own; the open view tab lives in the
 * address (?view=) so the link names what is on screen, can be sent to a colleague, and the browser's back button steps through tabs; a link from a
 * notification («عندك 3 متابعات النهاردة») opens the table already filtered (?follow=due|overdue|today).
 */
export function useClientsFilters(activeTab: string) {
  const listKey = (name: string) => `clients.${activeTab}.${name}`;
  const [search, setSearch] = useRememberedState(listKey('search'), '');
  const [page, setPage] = useRememberedState(listKey('page'), 1);
  const [dateFrom, setDateFrom] = useRememberedState(listKey('from'), '');
  const [dateTo, setDateTo] = useRememberedState(listKey('to'), '');
  const [remaining, setRemaining] = useRememberedState<'all' | 'has_remaining' | 'paid'>(listKey('remaining'), 'all');
  const [course, setCourse] = useRememberedState(listKey('course'), '');
  const [collector, setCollector] = useRememberedState(listKey('collection'), '');
  const [cert, setCert] = useRememberedState<'all' | 'has_cert' | 'no_cert'>(listKey('cert'), 'all');
  // «فلتر بحالة العميل»: the status in the table's «الحالة» column.
  const [status, setStatus] = useRememberedState(listKey('status'), '');
  // «المتابعات»: who is due to be called today / is overdue (lib/clientFollowUp.ts).
  const [follow, setFollow] = useRememberedState<FollowFilter>(listKey('follow'), '');
  // Dokki's own: seated or not, the round, the reception whose rounds the client follows.
  const [housing, setHousing] = useRememberedState<'all' | 'housed' | 'unhoused'>(listKey('housing'), 'all');
  const [round, setRound] = useRememberedState(listKey('round'), '');
  const [reception, setReception] = useRememberedState(listKey('reception'), '');

  // Cards or the table. A phone gets the cards unless it was told otherwise; a desk keeps the table. The
  // choice is remembered — «الجدول احتياطي، وعلى الموبايل الكروت هي الأساسي» (17 Oct 2026).
  const [layout, setLayoutState] = useState<'cards' | 'table'>(() => {
    try { const saved = localStorage.getItem('clients-layout'); if (saved === 'cards' || saved === 'table') return saved; } catch { /* private window */ }
    return isMobileNow() ? 'cards' : 'table';
  });
  const setLayout = (next: 'cards' | 'table') => {
    setLayoutState(next); setPage(1);
    try { localStorage.setItem('clients-layout', next); } catch { /* private window */ }
  };

  const [searchParams, setSearchParams] = useSearchParams();
  const urlFollow = searchParams.get('follow');
  useEffect(() => {
    if (urlFollow && FOLLOW_FILTERS.some(([key]) => key === urlFollow)) setFollow(urlFollow as FollowFilter);
  }, [urlFollow, setFollow]);
  const viewTab: OnlineViewTab = viewTabFromUrl(searchParams.get('view'));
  // A staff-built tab open in the same row; opening a built-in one closes it.
  const [customTabId, setCustomTabId] = useState<string | null>(null);
  const [customTabsSlot, setCustomTabsSlot] = useState<HTMLSpanElement | null>(null);
  const setViewTab = (value: OnlineViewTab) => {
    setCustomTabId(null);
    const next = new URLSearchParams(searchParams);
    next.set('view', value);
    // replace: switching tabs is not a navigation worth a history entry per
    // click, but the URL still reflects where you are.
    setSearchParams(next, { replace: true });
  };

  return {
    search, setSearch, page, setPage, dateFrom, setDateFrom, dateTo, setDateTo, remaining, setRemaining, course, setCourse, collector, setCollector,
    cert, setCert, status, setStatus, follow, setFollow, housing, setHousing, round, setRound, reception, setReception,
    layout, setLayout, viewTab, setViewTab, customTabId, setCustomTabId, customTabsSlot, setCustomTabsSlot,
  };
}
