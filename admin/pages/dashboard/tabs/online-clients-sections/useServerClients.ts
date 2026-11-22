import React, { useEffect } from 'react';
import { useSiteData } from '../../../../context/SiteDataContext';
import type { SubscriberItem } from '../../../../types';
import { staffClientsPageOf, staffClientsQuery, useStaffClientsPage, type StaffClientsFilters, type StaffClientsSource } from '../useStaffClientsPage';
import { staffClientsArePaged } from '../../staffListTabs';

interface Deps {
  activeTab: string;
  filters: StaffClientsFilters;
  source: StaffClientsSource;
  page: number;
  setPage: (page: number) => void;
  pageSize: number;
  updateSubscriber: (s: SubscriberItem, only?: string[]) => Promise<boolean>;
  deleteSubscriber: (id: string) => Promise<boolean>;
  reloadSubscribers: () => Promise<void>;
}

/**
 * The clients of «العملاء الأونلاين» / «عملاء الدقي»: one page at a time from the server, which filters and counts (useStaffClientsPage), for every account — the
 * administration's online screen held the whole client table and filtered it here. Also the screen's own writes as they reach the page: a row changed or
 * removed shows at once and the server is asked again; the sections take these in place of the dashboard's, which reload the whole list.
 */
export function useServerClients({ activeTab, filters, source, page, setPage, pageSize, updateSubscriber: updateSubscriberProp, deleteSubscriber: deleteSubscriberProp, reloadSubscribers: reloadSubscribersProp }: Deps) {
  const paged = staffClientsArePaged(activeTab);
  const serverPage = useStaffClientsPage({ enabled: paged, filters, page, pageSize, source });
  const serverData = paged ? serverPage.data : null;
  // The rows the person has on screen are the copy a save is compared against (useCrmCoreState.updateSubscriber sends only
  // the fields that changed, so a payment or another desk's edit made meanwhile is kept).
  const { setStaffScopedSubscribers } = useSiteData();
  useEffect(() => {
    if (paged && serverData) setStaffScopedSubscribers([...serverPage.seen.current.values()]);
  }, [paged, serverData, serverPage.seen, setStaffScopedSubscribers]);

  // Only the paged screen holds rows of its own to patch; the others read the context's list, which the writes update.
  const patchRows: React.Dispatch<React.SetStateAction<SubscriberItem[]>> = paged ? serverPage.patchRows : () => undefined;
  const reloadSubscribers = paged ? async () => { await serverPage.reload(); } : reloadSubscribersProp;
  const updateSubscriber = paged ? async (row: SubscriberItem) => {
    const ok = await updateSubscriberProp(row);
    if (ok) serverPage.patchRows(rows => rows.map(existing => (existing.id === row.id ? row : existing)));
    return ok;
  } : updateSubscriberProp;
  const deleteSubscriber = paged ? async (id: string) => {
    const ok = await deleteSubscriberProp(id);
    if (ok) serverPage.patchRows(rows => rows.filter(existing => existing.id !== id));
    return ok;
  } : deleteSubscriberProp;
  // Every page of the matching clients, for the export (the table shows one).
  const loadMatching = async (only: Partial<StaffClientsFilters> = {}): Promise<SubscriberItem[]> => {
    const rows: SubscriberItem[] = [];
    for (let at = 1; ; at += 1) {
      const part = await staffClientsPageOf(source, staffClientsQuery({ ...filters, ...only }, at, 500, source));
      rows.push(...(part.rows as unknown as SubscriberItem[]));
      if (part.rows.length === 0 || rows.length >= part.total) return rows;
    }
  };
  // The tab or the filters left the page past the last one (a client deleted, a search narrowed): back to the last.
  const serverPages = serverData ? Math.max(1, Math.ceil(serverData.total / pageSize)) : 1;
  useEffect(() => {
    if (paged && serverData && page > serverPages) setPage(serverPages);
  }, [paged, serverData, page, serverPages, setPage]);

  return {
    paged, serverPage, serverData, serverPages, patchRows, reloadSubscribers, updateSubscriber, deleteSubscriber, loadMatching,
    /** Every client this screen has shown, as last seen: the rows a bulk action picks from, on whatever page they were. */
    actionSubscribers: [...serverPage.seen.current.values()],
  };
}
