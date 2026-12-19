import { useCallback, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { ConsultationItem, JoinUsApplication, LeadItem, LeadStats, NewLeadDraft, OrderItem, SubscriberItem } from '../../types';
import { mysqlAdmin, mysqlForms } from '../../lib/mysqlapi';
import { normalizeApplicants } from './normalizeApplicants';
import { normalizeOrders } from './normalizeOrders';
import { announceCrmChanged, staffListsWanted } from '../../lib/crmChanged';
import { coalesce, patchRowsById } from '../../lib/reloadCoalescing';
import { fetchClientsByIds } from '../../pages/dashboard/useClientsByIds';
import { heldRowsOf, mergeSubscribers, normalizeLeads, normalizeSubscribers, type WholeTables } from './crmRows';

type Track = (action: string, entity: string, label: string) => void;


// subscribers/leads/staffScoped*/consultations/orders/joinUsApplications are kept
// together as one "CRM core" domain rather than split further — they're read and
// written from almost every tab (Sales/Collection/Financial/HR/CRM all touch
// overlapping fields), and addSubscriber/addLead/addConsultation/addJoinUsApplication
// all cross-write into `leads` directly (dedup-on-convert, auto-create-lead-from-X),
// so a clean single-domain split would just relocate the coupling rather than
// remove it. Automation execution is exclusively server-owned; browser CRUD
// never mutates CRM projections as a substitute for the backend engine.
// What the server said; without it every refusal read «تحقق من الاتصال بالإنترنت».
const errorText = (error: unknown) => (error instanceof Error ? error.message : '');

export function useCrmCoreState(
  initialSubscribers: SubscriberItem[],
  initialLeads: LeadItem[],
  initialConsultations: ConsultationItem[],
  initialOrders: OrderItem[],
  initialJoinUsApplications: JoinUsApplication[],
  subscribersRef: MutableRefObject<SubscriberItem[]>,
  leadsRef: MutableRefObject<LeadItem[]>,
  lastCRMWriteRef: MutableRefObject<number>,
  wholeTablesRef: MutableRefObject<WholeTables>,
  track: Track,
  issueClientCodeAsync: () => Promise<string>,
  isValidClientCodeFormat: (code: string) => boolean,
) {
  const [subscribers, setSubscribers] = useState<SubscriberItem[]>(initialSubscribers);
  subscribersRef.current = subscribers;
  // The newest version of each client this session has seen — its own saves
  // included. The server answers every save with the row's new updated_at and
  // refuses the next one that names an older version («تعارض في البيانات»).
  // That answer was dropped, so the second change to the same client — a status,
  // then a note — was always refused, rolled back and reported as an error; and
  // the online manager's list, which is not this context's list, never learnt
  // the new version at all. Kept by id so every list saves against the latest.
  const knownVersionRef = useRef(new Map<string, string>());
  const newestVersion = (...versions: (string | null | undefined)[]) =>
    versions.filter((value): value is string => Boolean(value)).sort().pop();
  const [leads, setLeads] = useState<LeadItem[]>(initialLeads);
  leadsRef.current = leads;
  // Whole-table totals from the database — see LeadStats in types.ts. One small
  // request in place of counting 26,878 rows the browser had to download first.
  // Kept beside `leads` so a consumer can move onto it without the two ever
  // disagreeing about which tenant or which moment they describe.
  const [leadStats, setLeadStats] = useState<LeadStats | null>(null);
  const refreshLeadStats = useCallback(async () => {
    try {
      setLeadStats(await mysqlAdmin.getLeadStats() as unknown as LeadStats);
    } catch {
      // A failed aggregate must not blank a figure already on screen: consumers
      // fall back to counting the array while this is null.
    }
  }, []);
  // Scoped data for non-admin staff — set by Dashboard after fetchSalesData
  const [staffScopedSubscribers, setStaffScopedSubscribers] = useState<SubscriberItem[]>([]);
  const [staffScopedLeads, setStaffScopedLeads] = useState<LeadItem[]>([]);
  const [consultations, setConsultations] = useState<ConsultationItem[]>(initialConsultations);
  const [orders, setOrders] = useState<OrderItem[]>(initialOrders);
  const [joinUsApplications, setJoinUsApplications] = useState<JoinUsApplication[]>(initialJoinUsApplications);

  // MySQL-only: subscriber/lead/consultation/order/joinUs data lives in MySQL.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const persistSubscriberToCollection = (_sub: SubscriberItem) => { /* MySQL */ };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const persistPaymentHistoryToCollection = (_subscriberId: string, _entries: SubscriberItem['paymentHistory']) => { /* PG-only */ };

  // What the session holds is what a write refreshes (crmRows.ts heldRowsOf): the whole table only when a screen pulled
  // the whole table, the first page when one asked for a page, and nothing — only the announcement, which the screens
  // that page from the server answer by asking again — when no screen holds the list.
  const fetchHeldLeads = useCallback(async () => {
    const held = heldRowsOf(wholeTablesRef.current.leads, leadsRef.current.length);
    try {
      if (held !== 'none') {
        // A few rows held (a client page, a booking) are read again by id, never as «the 500 newest» (18 Nov 2026).
        const normalized = normalizeLeads(held === 'whole' ? await mysqlAdmin.listAllLeads() : await mysqlAdmin.listLeadsByIds(leadsRef.current.slice(0, 100).map(row => row.id)));
        leadsRef.current = normalized;
        setLeads(normalized);
      }
    } catch { /* silent */ }
    // The staff's own lists follow (lib/crmChanged.ts).
    announceCrmChanged();
  }, [leadsRef, wholeTablesRef]);

  // reloadLeads() is called from dozens of places — several at once after one save (a payment reloaded it from the
  // dialog, the handler and the client page together). Callers share the download (lib/reloadCoalescing.ts).
  const reloadAllLeads = useMemo(() => coalesce(fetchHeldLeads), [fetchHeldLeads]);

  /**
   * reloadLeads({ only: [id] }) refreshes just those leads in place: what a
   * payment converts is the client's own lead, not the table. Rows the server
   * no longer returns (hidden by a merge, out of scope) leave the list. With no
   * list loaded yet there is nothing to patch, and an API that ignored the
   * filter (answered other rows) gets the whole reload instead.
   */
  const reloadLeads = useCallback(async (opts?: { only?: string[] }): Promise<void> => {
    // Handlers wired straight to onClick pass an event here; only a real list counts.
    const only = Array.isArray(opts?.only) ? opts.only.filter(Boolean) : null;
    // A whole reload refreshes the counts too (the leads page's total and its breakdowns).
    if (!only) { void refreshLeadStats(); return reloadAllLeads(); }
    if (!only.length || leadsRef.current.length === 0) { announceCrmChanged(); return; }
    let fresh: LeadItem[];
    try {
      fresh = normalizeLeads(await mysqlAdmin.listLeadsByIds(only));
    } catch { return reloadAllLeads(); }
    const wanted = new Set(only);
    if (fresh.some(row => !wanted.has(row.id))) return reloadAllLeads();
    const next = patchRowsById(leadsRef.current, fresh, only);
    leadsRef.current = next;
    setLeads(next);
    announceCrmChanged();
  }, [leadsRef, reloadAllLeads, refreshLeadStats]);

  const reloadSubscribers = useCallback(async () => {
    // A screen that pages from the server has no list to reload (lib/crmChanged.ts staffListsWanted), and neither has a
    // session where no screen has asked for the clients yet: the first one that does reads them fresh. Without this a
    // payment taken on the Dokki schedule (which holds no list) downloaded the whole client table to refresh nothing.
    if (!staffListsWanted()) { announceCrmChanged(); return; }
    const held = heldRowsOf(wholeTablesRef.current.subscribers, subscribersRef.current.length);
    if (held === 'none') { announceCrmChanged(); return; }
    try {
      // The whole table is replaced by the whole table; a page is laid over what is held (a branch screen's clients stay).
      // The rows held, by id (a client page, a booking), never «the 500 newest» (18 Nov 2026).
      const fresh = normalizeSubscribers(held === 'whole' ? await mysqlAdmin.listAllSubscribers() : await fetchClientsByIds(subscribersRef.current.slice(0, 200).map(row => row.id)));
      const next = held === 'whole' ? fresh : mergeSubscribers(subscribersRef.current, fresh);
      subscribersRef.current = next;
      setSubscribers(next);
    } catch { /* caller keeps current state on a transient refresh failure */ }
    announceCrmChanged();
  }, [subscribersRef, wholeTablesRef]);

  const recordSubscriberPayment = async (
    subscriberId: string,
    payment: Record<string, unknown>,
  ): Promise<{ ok: boolean; id: string; status: string; approvalRequired?: boolean; housed?: string }> => {
    const result = await mysqlAdmin.saveSubscriberPayment(subscriberId, payment) as {
      ok: boolean; id: string; status?: string; approvalRequired?: boolean; housed?: string;
    };
    // Money and entitlements are committed together by the API. Always reload
    // the server projection instead of granting access through crm_json locally.
    await reloadSubscribers();
    return {
      ok: result.ok,
      id: result.id,
      status: result.status || 'pending',
      approvalRequired: result.approvalRequired,
      housed: result.housed,
    };
  };

  // A receipt of several items, saved whole or not at all (13 Dec 2026, the owner: «خلي كل الإيصال مع بعضه»), then the clients read again as after a payment.
  const recordSubscriberReceipt = async (
    subscriberId: string,
    payments: Record<string, unknown>[],
  ): Promise<Array<{ ok: boolean; id: string; status: string; approvalRequired?: boolean; housed?: string }>> => {
    const answer = await mysqlAdmin.saveReceipt({ subscriber_id: subscriberId }, payments);
    await reloadSubscribers();
    return (answer.items?.length ? answer.items : [answer]).map(item => ({
      ok: item.ok, id: item.id, status: item.status || 'pending', approvalRequired: item.approvalRequired, housed: item.housed,
    }));
  };

  // Used after POST /api/admin/orders/:id/confirm-payment — that endpoint
  // mutates status/linked_transfer_id server-side, so the client refetches
  // rather than trying to hand-roll the same normalization as an optimistic
  // update for a moderately complex financial state change.
  // The orders desk pages from the server (GET /admin/orders/page) and answers the announcement; only a session that holds the
  // orders list (the database move) downloads it again — every confirmation re-read the newest 500 orders and 2,000 payments for nothing.
  const ordersHeldRef = useRef(initialOrders.length > 0);
  ordersHeldRef.current = orders.length > 0;
  const reloadOrders = useCallback(async () => {
    if (!ordersHeldRef.current) { announceCrmChanged(); return; }
    try {
      const fresh = await mysqlAdmin.listAllOrders();
      setOrders(normalizeOrders(fresh));
    } catch { /* caller keeps current state on a transient refresh failure */ }
    announceCrmChanged();
  }, []);

  const addSubscriber = async (item: SubscriberItem): Promise<boolean> => {
    const currentSubs = subscribersRef.current;
    const normPhone = (item.phone || '').replace(/\D/g, '');
    const normEmail = (item.email || '').toLowerCase().trim();
    const alreadyExists = currentSubs.some((s) => {
      const sp = (s.phone || '').replace(/\D/g, '');
      const se = (s.email || '').toLowerCase().trim();
      return (normPhone.length >= 7 && sp === normPhone) || (normEmail && se === normEmail);
    });
    if (alreadyExists) return false;

    let finalItem = item;
    if (!item.clientCode) {
      // No code provided — issue fresh atomic code
      finalItem = { ...item, clientCode: await issueClientCodeAsync() };
    } else {
      // Code was provided (e.g. inherited from lead) — MUST verify it is not already
      // used by another subscriber OR any lead. If taken, issue a fresh code.
      const isValidFmt = isValidClientCodeFormat(item.clientCode);
      const codeUsedBySub = currentSubs.some(s => s.id !== item.id && s.clientCode === item.clientCode);
      const codeUsedByLead = leadsRef.current.some(l => l.clientCode === item.clientCode);
      if (!isValidFmt || codeUsedBySub || codeUsedByLead) {
        finalItem = { ...item, clientCode: await issueClientCodeAsync() };
      }
    }
    const nextSubscribers = [finalItem, ...currentSubs];
    subscribersRef.current = nextSubscribers;
    lastCRMWriteRef.current = Date.now();
    setSubscribers(nextSubscribers);
    persistSubscriberToCollection(finalItem);
    // Await DB save so we can rollback if server rejects (e.g. duplicate phone already in DB)
    try {
      await mysqlAdmin.saveSubscriber(finalItem as unknown as Record<string,unknown>);
    } catch (saveErr) {
      // Rollback local state — the DB rejected the subscriber
      subscribersRef.current = currentSubs;
      lastCRMWriteRef.current = Date.now();
      setSubscribers(currentSubs);
      const msg = saveErr instanceof Error ? saveErr.message : String(saveErr);
      throw new Error(msg); // propagate real error so UI shows correct message
    }
    // The API links and converts the matching lead in the same subscriber
    // transaction. Keep the lead as CRM history instead of deleting it.
    await Promise.all([reloadLeads(), reloadSubscribers()]);
    // Sync initial enrollments handled via crm_json in saveSubscriber
    void 0;
    track('create', 'subscriber', finalItem.name);
    return true;
  };

  const updateSubscriber = async (item: SubscriberItem, only?: string[]): Promise<boolean> => {
    // Snapshot the old record BEFORE updating so we can diff.
    const oldSub = subscribersRef.current.find(r => r.id === item.id);
    // Upsert: add if not found (handles non-admin staff whose context subscribers are initially empty)
    const exists = !!oldSub;
    const nextSubscribers = exists
      ? subscribersRef.current.map((row) => (row.id === item.id ? item : row))
      : [...subscribersRef.current, item];
    subscribersRef.current = nextSubscribers;
    lastCRMWriteRef.current = Date.now();
    setSubscribers(nextSubscribers);
    // The API strips table-owned projections such as paymentHistory and certificate
    // requests; financial changes must use their dedicated transactional endpoints.
    // Pass updatedAt for OCC — server rejects with 409 if another write happened since last load
    // What this save changes, against the copy the screen loaded — the context's
    // list, or for staff the scoped list their screens draw from. The server
    // applies only these fields to the row as it stands (api/routes/admin/
    // subscribers.js «partial»), so a payment or another manager's edit since
    // then is kept instead of refused or overwritten. A caller that knows what it changes (a status, a conversion) names the fields in `only`: the
    // paginated screens hold no copy of the row in either list, and without one the save fell back to the whole record and its version check — the
    // «تم تعديل هذا المشترك من طرف آخر» errors on activate / pause (4 Nov 2026). No copy, no list, no `only`: the whole-record save, as before.
    const base = oldSub ?? staffScopedSubscribers.find(row => row.id === item.id);
    const changedFields = only ? [...new Set(only)] : base
      ? [...new Set([...Object.keys(item), ...Object.keys(base)])]
        .filter(key => key !== 'updatedAt'
          && JSON.stringify((item as unknown as Record<string, unknown>)[key]) !== JSON.stringify((base as unknown as Record<string, unknown>)[key]))
      : undefined;
    const payload = {
      ...item,
      updatedAt: newestVersion(knownVersionRef.current.get(item.id), oldSub?.updatedAt, item.updatedAt),
      ...(changedFields ? { changedFields } : {}),
    };
    try {
      const saved = await mysqlAdmin.saveSubscriber(payload as unknown as Record<string,unknown>) as { updatedAt?: string };
      if (saved?.updatedAt) {
        knownVersionRef.current.set(item.id, saved.updatedAt);
        subscribersRef.current = subscribersRef.current.map(row => (row.id === item.id ? { ...row, updatedAt: saved.updatedAt } : row));
        setSubscribers(subscribersRef.current);
      }
    } catch (err: unknown) {
      subscribersRef.current = exists
        ? subscribersRef.current.map((row) => (row.id === item.id ? oldSub! : row))
        : subscribersRef.current.filter((row) => row.id !== item.id);
      setSubscribers(subscribersRef.current);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('تعارض') || msg.includes('conflict') || msg.includes('409')) {
        await Promise.all([reloadLeads(), reloadSubscribers()]).catch(() => {});
      }
      window.dispatchEvent(new CustomEvent('site-persist-error', {
        detail: { field: 'subscriber', name: item.name, reason: msg },
      }));
      return false;
    }
    persistSubscriberToCollection(item);
    persistPaymentHistoryToCollection(item.id, item.paymentHistory ?? []);
    track('update', 'subscriber', item.name);
    // Every screen that shows this client reads it again — the client file shows the server's copy (8 Dec 2026, the owner: «لما باجي أعدل إنها باسم سيلز
    // معين مش بيظهر»: the save went through and the open file kept the old seller).
    announceCrmChanged();
    return true;
  };

  // Subscriber removal is confirmed by the canonical API before it remains hidden.
  const deleteSubscriber = async (id: string): Promise<boolean> => {
    const removed = subscribersRef.current.find((row) => row.id === id);
    const nextSubscribers = subscribersRef.current.filter((row) => row.id !== id);
    subscribersRef.current = nextSubscribers;
    lastCRMWriteRef.current = Date.now();
    setSubscribers(nextSubscribers);
    // This had no .catch() at all: a 403 (e.g. a role like reception_daqqi that isn't
    // allowed to delete) silently left the row removed from the UI while it still
    // existed in the DB — it just reappeared on the next reload with zero explanation.
    // Revert the optimistic removal on failure and surface the existing error toast.
    try {
      await mysqlAdmin.deleteSubscriber(id);
    } catch (error) {
      if (removed) {
        subscribersRef.current = [removed, ...subscribersRef.current];
        setSubscribers(subscribersRef.current);
      }
      window.dispatchEvent(new CustomEvent('site-persist-error', { detail: { field: 'subscriber', name: removed?.name, action: 'delete', reason: errorText(error) } }));
      return false;
    }
    track('delete', 'subscriber', id);
    return true;
  };

  /**
   * `skipReload` is for bulk importers. reloadLeads() re-fetches the entire
   * lead table (paged, 5k at a time — 16k rows today), so reloading after every
   * single row turned a 2,000-row import into ~2,000 full table reads: it ran
   * for the best part of an hour and the grid showed stale, half-imported state
   * the whole time. The caller reloads once when the batch is done.
   */
  const addLead = async (item: NewLeadDraft, opts?: { skipReload?: boolean }): Promise<void> => {
    lastCRMWriteRef.current = Date.now();
    await mysqlAdmin.saveLead(item as unknown as Record<string, unknown>);
    if (!opts?.skipReload) await reloadLeads();
    // A lead can legitimately arrive without a name (a phone-only capture), and
    // the tracker takes a string.
    track('create', 'lead', item.name || '(بدون اسم)');
  };

  // addPublicLead: for public registration forms — uses MySQL /api/registrations (no auth needed).
  const addPublicLead = async (item: Omit<LeadItem, 'clientCode'> & { clientCode?: string }): Promise<void> => {
    try {
      const { clientCode, id } = await mysqlForms.submitRegistration(item as unknown as Record<string,unknown>);
      const leadWithCode: LeadItem = { ...(item as LeadItem), id: id || (item as LeadItem).id, clientCode };
      // Update local state for instant UI feedback
      leadsRef.current = [leadWithCode, ...leadsRef.current];
      setLeads(prev => [leadWithCode, ...prev.filter(l => l.id !== leadWithCode.id)]);
      track('create', 'lead', leadWithCode.name);
    } catch (error) {
      throw error instanceof Error ? error : new Error('تعذر حفظ طلب العميل.');
    }
  };

  // The latest `track`, for the memoized writers: useActivityLogState rebuilds it every render around the signed-in
  // account, and the one captured on the first render — before /auth/me answered — logged every lead edit as
  // «unknown». Read through the ref, the writer stays stable and logs who made the change.
  const trackRef = useRef(track);
  trackRef.current = track;
  const updateLead = useCallback(async (item: LeadItem): Promise<boolean> => {
    lastCRMWriteRef.current = Date.now();
    const prevLeads = leadsRef.current;
    // Upsert, as updateSubscriber does: a lead opened alone (no list held) is kept.
    const nextLeads = leadsRef.current.some(row => row.id === item.id)
      ? leadsRef.current.map((row) => (row.id === item.id ? item : row))
      : [...leadsRef.current, item];
    leadsRef.current = nextLeads;
    setLeads(nextLeads);
    try {
      const saved = await mysqlAdmin.saveLead(item as unknown as Record<string,unknown>);
      // The version the server now holds, so the next save of this lead from this screen is not read as stale.
      if (saved?.updatedAt) {
        const versioned = leadsRef.current.map(row => (row.id === item.id ? { ...row, updatedAt: saved.updatedAt as string } : row));
        leadsRef.current = versioned;
        setLeads(versioned);
      }
    } catch (error) {
      leadsRef.current = prevLeads;
      setLeads(prevLeads);
      // The server's reason, when it gave one: without it every refusal read
      // «تحقق من الاتصال بالإنترنت», and staff checked their wifi over a lead
      // that had simply moved to someone else.
      const reason = error instanceof Error && !/^HTTP \d+$/.test(error.message) ? error.message : '';
      window.dispatchEvent(new CustomEvent('site-persist-error', {
        detail: { field: 'lead', name: item.name, reason },
      }));
      // Someone else saved this lead first: show what they saved (the message above says so), not the copy this screen still holds.
      if (reason.includes('حدّث الصفحة')) void reloadLeads({ only: [item.id] }).catch(() => {});
      return false;
    }
    trackRef.current('update', 'lead', item.name);
    // As for a client: the open file and the lists read the saved lead again.
    announceCrmChanged();
    return true;
  }, [lastCRMWriteRef, leadsRef, reloadLeads]);

  // Updates local state only — no API call. Use for bulk auto-convert on mount.
  const markLeadsConverted = (ids: string[]) => {
    const idSet = new Set(ids);
    const nextLeads = leadsRef.current.map((l) =>
      idSet.has(l.id) ? { ...l, status: 'converted' as const, hidden: true } : l
    );
    leadsRef.current = nextLeads;
    setLeads(nextLeads);
  };

  const deleteLead = async (id: string): Promise<boolean> => {
    lastCRMWriteRef.current = Date.now();
    const prevLeads = leadsRef.current;
    const nextLeads = leadsRef.current.filter((row) => row.id !== id);
    leadsRef.current = nextLeads;
    setLeads(nextLeads);
    try {
      await mysqlAdmin.deleteLead(id);
    } catch (error) {
      leadsRef.current = prevLeads;
      setLeads(prevLeads);
      window.dispatchEvent(new CustomEvent('site-persist-error', { detail: { field: 'lead', name: id, action: 'delete', reason: errorText(error) } }));
      return false;
    }
    track('delete', 'lead', id);
    return true;
  };

  // Batch-assign client codes — write only the changed documents to their collections.
  const bulkAssignClientCodes = (updatedSubs: SubscriberItem[], updatedLeads: LeadItem[]) => {
    lastCRMWriteRef.current = Date.now();
    if (updatedSubs.length > 0) {
      const prevSubs = subscribersRef.current;
      const subsMap = new Map(updatedSubs.map(s => [s.id, s]));
      const nextSubs = subscribersRef.current.map(s => subsMap.get(s.id) ?? s);
      subscribersRef.current = nextSubs;
      setSubscribers(nextSubs);
      // Write to BOTH Firestore and PostgreSQL so codes survive PG bootstrap on next reload
      updatedSubs.forEach(s => persistSubscriberToCollection(s));
      Promise.allSettled(updatedSubs.map(s => mysqlAdmin.saveSubscriber(s as unknown as Record<string,unknown>))).then((results) => {
        if (results.some(r => r.status === 'rejected')) {
          console.error('[clientCode] Bulk subscriber code assignment: one or more saves failed — rolling back the whole batch');
          subscribersRef.current = prevSubs;
          setSubscribers(prevSubs);
          window.dispatchEvent(new CustomEvent('site-persist-error', { detail: { field: 'subscriber', name: `bulk:${updatedSubs.length}` } }));
        }
      });
    }
    if (updatedLeads.length > 0) {
      const prevLeads = leadsRef.current;
      const leadsMap = new Map(updatedLeads.map(l => [l.id, l]));
      const nextLeads = leadsRef.current.map(l => leadsMap.get(l.id) ?? l);
      leadsRef.current = nextLeads;
      setLeads(nextLeads);
      Promise.allSettled(updatedLeads.map(l => mysqlAdmin.saveLead(l as unknown as Record<string,unknown>))).then((results) => {
        if (results.some(r => r.status === 'rejected')) {
          console.error('[clientCode] Bulk lead code assignment: one or more saves failed — rolling back the whole batch');
          leadsRef.current = prevLeads;
          setLeads(prevLeads);
          window.dispatchEvent(new CustomEvent('site-persist-error', { detail: { field: 'lead', name: `bulk:${updatedLeads.length}` } }));
        }
      });
    }
    track('update', 'clientCode', `bulk:${updatedSubs.length + updatedLeads.length}`);
  };

  const bulkRedistributeLeads = async (mode: 'unassigned' | 'all', dailyCap = 0): Promise<number> => {
    // Delegate distribution entirely to the server — avoids N parallel saveLead calls
    // A request hands out a bounded part of the pool and says how many are still waiting: call again until nothing is.
    let assigned = 0;
    let skip = 0;
    for (let round = 0; round < 50; round++) {
      const result = await mysqlAdmin.distributeLeads(mode, dailyCap, skip);
      assigned += result.assigned ?? 0;
      // No new lead handed out and the carry-on point did not move: nothing more can be placed.
      if (!result.remaining || result.skip == null || ((result.assigned ?? 0) === 0 && result.skip <= skip)) break;
      skip = result.skip;
    }
    if (assigned === 0) return 0;
    // What the session holds follows the new assignments (fetchHeldLeads): this downloaded the whole lead table for a
    // screen (the pool) that pages from the server and holds none of it.
    await reloadAllLeads();
    track('update', 'lead', `bulkRedistribute:${assigned}`);
    return assigned;
  };

  const updateOrderStatus = async (id: string, status: OrderItem['status'], reason?: string): Promise<boolean> => {
    lastCRMWriteRef.current = Date.now();
    try {
      await mysqlAdmin.updateOrderStatus(id, status, reason);
      await reloadOrders();
    } catch (error) {
      window.dispatchEvent(new CustomEvent('site-persist-error', { detail: { field: 'order', name: id, reason: error instanceof Error ? error.message : '' } }));
      return false;
    }
    track('update', 'order', `${id} -> ${status}`);
    return true;
  };

  const deleteOrder = async (id: string): Promise<boolean> => {
    lastCRMWriteRef.current = Date.now();
    try {
      await mysqlAdmin.deleteOrder(id);
      await reloadOrders();
    } catch (error) {
      window.dispatchEvent(new CustomEvent('site-persist-error', { detail: { field: 'order', name: id, action: 'delete', reason: errorText(error) } }));
      return false;
    }
    track('delete', 'order', id);
    return true;
  };

  // Nothing refreshed join-us applications after the initial page load — not
  // the 2-minute silent-refresh (it never listed join-us) and no manual
  // control existed on the tab. A submission made after the admin's own
  // session had already bootstrapped just never showed up short of a full
  // page reload, which is what the owner's report of freshly-submitted
  // applications "not appearing" traced back to.
  // The two-minute poll asks the server's one-query fingerprint first and downloads the list only when it changed (it was 13% of the API's
  // traffic). Every tenth quiet poll downloads anyway, in case a change the fingerprint does not look at slipped past; `force` is the explicit reload.
  const joinUsFingerprintRef = useRef<{ value: string; quiet: number } | null>(null);
  const reloadJoinUsApplications = useCallback(async (options?: { force?: boolean }): Promise<void> => {
    try {
      let value: string | null = null;
      if (!options?.force) {
        value = await mysqlAdmin.joinUsFingerprint().then(result => result.fingerprint).catch(() => null);
        const known = joinUsFingerprintRef.current;
        if (value !== null && known && known.value === value && known.quiet < 9) {
          known.quiet += 1;
          return;
        }
      }
      const fresh = await mysqlAdmin.listAllJoinUs();
      const normalized = normalizeApplicants(fresh);
      setJoinUsApplications(normalized);
      joinUsFingerprintRef.current = value === null ? null : { value, quiet: 0 };
    } catch {
      // Best-effort — the last successfully loaded state stays visible.
    }
  }, []);

  const addJoinUsApplication = async (item: JoinUsApplication): Promise<boolean> => {
    try {
      await mysqlForms.submitJoinUs(item as unknown as Record<string, unknown>);
    } catch (error) {
      window.dispatchEvent(new CustomEvent('site-persist-error', { detail: { field: 'joinUs', name: item.name, reason: errorText(error) } }));
      return false;
    }
    track('create', 'joinUs', item.name);
    return true;
  };
  const updateJoinUsApplication = async (item: JoinUsApplication): Promise<boolean> => {
    try {
      await mysqlAdmin.updateJoinUs(item.id, item.status, item.adminNote);
      setJoinUsApplications((prev) => prev.map((x) => (x.id === item.id ? item : x)));
    } catch (error) {
      window.dispatchEvent(new CustomEvent('site-persist-error', { detail: { field: 'joinUs', name: item.name, reason: errorText(error) } }));
      return false;
    }
    track('update', 'joinUs', item.name);
    return true;
  };
  // The API refuses a converted application with 409 APPLICATION_IN_PIPELINE and
  // says to reject it instead. Swallowing that into the generic persist-error
  // event produced "تحقق من الاتصال بالإنترنت" — blaming the network for a
  // deliberate, correct refusal. Rethrow so the caller can show the real reason.
  const deleteJoinUsApplication = async (id: string): Promise<boolean> => {
    try {
      await mysqlAdmin.deleteJoinUs(id);
      setJoinUsApplications((prev) => prev.filter((x) => x.id !== id));
    } catch (error) {
      throw error instanceof Error ? error : new Error('تعذّر حذف الطلب');
    }
    track('delete', 'joinUs', id);
    return true;
  };

  return {
    subscribers, setSubscribers,
    staffScopedSubscribers, setStaffScopedSubscribers,
    staffScopedLeads, setStaffScopedLeads,
    leads, setLeads,
    leadStats, refreshLeadStats,
    consultations, setConsultations,
    orders, setOrders,
    joinUsApplications, setJoinUsApplications,
    addSubscriber, updateSubscriber, deleteSubscriber,
    addLead, addPublicLead, updateLead, markLeadsConverted, deleteLead, bulkAssignClientCodes, bulkRedistributeLeads,
    updateOrderStatus, deleteOrder,
    addJoinUsApplication, updateJoinUsApplication, deleteJoinUsApplication, reloadJoinUsApplications,
    reloadLeads, reloadSubscribers, reloadOrders, recordSubscriberPayment, recordSubscriberReceipt,
  };
}
