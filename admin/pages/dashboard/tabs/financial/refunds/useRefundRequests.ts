import { useCallback, useEffect, useRef, useState } from 'react';
import { adminAuthHeaders } from '../../../../../lib/adminAuthHeaders';
import { confirmDialog } from '../../../../../../shared/ui/confirmDialog';
import { promptDialog } from '../../../../../../shared/ui/promptDialog';
import type { StaffMember } from '../../../../../types';
import { money, num, type RefundRow } from './refundModel';

type Notify = (message: string, tone?: 'success' | 'error') => void;

/**
 * The refund requests of the books (or of one branch) and everything done to one: the list is read from GET /api/admin/finance/refunds, and each action
 * (decide, escalate, blame, mark refunded, delete, read the problem's history) asks its question, calls the server and reads the list again.
 * The callers pass notify inline, so it is a new function every render; read through a ref, it no longer reloads the list each time the page renders.
 */
/** The filters the server applies (GET /api/admin/finance/refunds pages them: limit/offset, status, q, course, branch_key, owner, sales). */
export interface RefundFilters { statusFilter: string; courseFilter: string; branchFilter: string; ownerFilter: string; salesFilter: string; search: string }
export type RefundFacets = { course: string[]; branch: string[]; owner: string[]; sales: string[] };

export function useRefundRequests({ branch, notify, staffMembers, closeMenu, filters }: {
  branch?: string; notify: Notify; staffMembers: StaffMember[]; closeMenu: () => void; filters: RefundFilters;
}) {
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const [rows, setRows] = useState<RefundRow[]>([]);
  // The server's page: the rows under the filters, how many there are, every request counted by status and what the dropdowns offer.
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({ ALL: 0 });
  const [facets, setFacets] = useState<RefundFacets>({ course: [], branch: [], owner: [], sales: [] });
  // The registered boxes a refund may be paid out of (GET /api/admin/finance/refunds boxes), each with its currency.
  const boxesRef = useRef<{ name: string; currency: string }[]>([]);
  const [typed, setTyped] = useState('');
  useEffect(() => { const timer = setTimeout(() => setTyped(filters.search.trim()), 300); return () => clearTimeout(timer); }, [filters.search]);
  const { statusFilter, courseFilter, branchFilter, ownerFilter, salesFilter } = filters;
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [history, setHistory] = useState<{ code: string; text: string; loading: boolean } | null>(null);

  const openHistory = async (row: RefundRow) => {
    setHistory({ code: row.ticket_code || '', text: '', loading: true });
    try {
      const res = await fetch(`/api/admin/refund-requests/${encodeURIComponent(row.id)}/ticket-history`, { credentials: 'include', headers: adminAuthHeaders() });
      if (!res.ok) throw new Error('history');
      const body = await res.json();
      setHistory({ code: body.ticketCode || row.ticket_code || '', text: String(body.history || ''), loading: false });
    } catch {
      setHistory(null);
      notifyRef.current('تعذر تحميل تفاصيل المشكلة', 'error');
    }
  };

  const queryOf = useCallback((offset: number, limit = 50) => {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (branch) params.set('branch', branch);
    if (statusFilter !== 'ALL') params.set('status', statusFilter);
    if (typed) params.set('q', typed);
    if (courseFilter) params.set('course', courseFilter);
    if (branchFilter) params.set('branch_key', branchFilter);
    if (ownerFilter) params.set('owner', ownerFilter);
    if (salesFilter) params.set('sales', salesFilter);
    return params.toString();
  }, [branch, statusFilter, typed, courseFilter, branchFilter, ownerFilter, salesFilter]);

  // After an action the list is read again with as many rows as were on screen (up to the route's 200), so «عرض تانيين» is not undone by a save.
  const shownRef = useRef(50);
  shownRef.current = Math.min(200, Math.max(50, rows.length));
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/finance/refunds?${queryOf(0, shownRef.current)}`, { credentials: 'include', headers: adminAuthHeaders() });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setRows(Array.isArray(data.rows) ? data.rows : []);
      setTotal(Number(data.total) || 0);
      if (data.counts) setCounts(data.counts);
      if (data.facets) setFacets(data.facets);
      if (Array.isArray(data.boxes)) boxesRef.current = data.boxes;
    } catch {
      notifyRef.current('تعذر تحميل طلبات الاسترداد', 'error');
    } finally { setLoading(false); }
  }, [queryOf]);

  // The next 50 under the same filters, below the ones on screen.
  const loadMore = async () => {
    try {
      const res = await fetch(`/api/admin/finance/refunds?${queryOf(rows.length)}`, { credentials: 'include', headers: adminAuthHeaders() });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setRows(current => [...current, ...(Array.isArray(data.rows) ? data.rows : [])]);
      setTotal(Number(data.total) || 0);
    } catch { notifyRef.current('تعذر تحميل طلبات الاسترداد', 'error'); }
  };

  useEffect(() => { void load(); }, [load]);

  // onRefusal answers a refusal the screen can act on (the box short of a refund); true means it took it from there.
  const call = async (path: string, init: RequestInit, okMessage: string, id: string, onRefusal?: (code: string, message: string) => Promise<boolean>) => {
    closeMenu();
    setBusy(id);
    try {
      const res = await fetch(path, {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...adminAuthHeaders(true) },
        ...init,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok && onRefusal && body.code && await onRefusal(String(body.code), String(body.error || ''))) return;
      if (!res.ok || body.error) throw new Error(body.error || 'تعذر تنفيذ الإجراء');
      notify(body.message || okMessage, 'success');
      await load();
    } catch (error) {
      notify(error instanceof Error ? error.message : 'تعذر تنفيذ الإجراء', 'error');
    } finally { setBusy(''); }
  };

  const decide = async (row: RefundRow, status: 'APPROVED' | 'REJECTED' | 'HANDLING') => {
    const requested = num(row.amount);
    let refundedAmount: number | undefined;
    let decisionNote = '';
    let box = '';

    if (status === 'APPROVED') {
      // Typed, because it can now be less than the whole thing.
      //
      // This dialog asked for a figure once before and it was taken away on
      // purpose: partial refunds were refused everywhere, so every number other
      // than the full one came back a 409 after the desk had already filled the
      // form in. Asking for a figure that can only have one value was the bug
      // then; the reversal handles a part of it now, so the question is real
      // again — and the full amount is still one Enter away, because it is
      // still what most refunds are.
      const answer = await promptDialog({
        title: 'اعتماد الاسترداد',
        message: `المطلوب ${requested} ${row.currency || ''} لـ ${row.subscriber_name || 'العميل'}.`
          + '\nاكتب المبلغ اللي هيترد فعلاً — أقل من ده يبقى استرداد جزئي، والعميل يفضل مشترك في الكورس.',
        defaultValue: String(requested),
        placeholder: 'المبلغ المسترد',
        confirmLabel: 'اعتماد',
      });
      if (answer === null) return;
      const typed = Number(String(answer).trim());
      if (!Number.isFinite(typed) || typed <= 0 || typed > requested) {
        notify(`المبلغ لازم يكون بين 1 و ${requested}`, 'error');
        return;
      }
      refundedAmount = typed;
      if (typed < requested) {
        const note = await promptDialog({
          title: 'سبب الاسترداد الجزئي',
          message: `هيترد ${typed} من ${requested} ${row.currency || ''}. السبب بيتسجل على حركة الفلوس نفسها.`,
          placeholder: 'السبب',
          confirmLabel: 'تأكيد',
        });
        if (note === null) return;
        decisionNote = note.trim();
        if (!decisionNote) { notify('اكتب سبب الاسترداد الجزئي', 'error'); return; }
      }
      // 24 Nov 2026, the owner: the box the money leaves from — a registered box in the refund's currency, required (the server refuses without it).
      const currency = String(row.currency || 'EGP').toUpperCase();
      const choices = boxesRef.current.filter(entry => String(entry.currency || 'EGP').toUpperCase() === currency).map(entry => entry.name);
      const picked = await promptDialog({
        title: 'الخزنة اللي الفلوس هتطلع منها',
        message: `هيترد ${typed} ${row.currency || ''} — اختار الخزنة. رصيدها هينزل بالمبلغ ويتسجل إيصال صرف.`,
        ...(choices.length ? { choices, placeholder: '— اختار الخزنة —' } : { placeholder: 'اسم الخزنة زي ما هو في الإعدادات ← وسائل الدفع' }),
        confirmLabel: 'اعتماد',
      });
      if (picked === null) return;
      box = picked.trim();
      if (!box) { notify('اختار الخزنة اللي الفلوس هتطلع منها', 'error'); return; }
    } else {
      const label = status === 'REJECTED' ? 'اكتب سبب الرفض كاملاً:' : 'اكتب ما تم عمله في الطلب:';
      const answer = await promptDialog(label);
      if (answer === null) return;
      decisionNote = answer.trim();
      if (!decisionNote) { notify(status === 'REJECTED' ? 'سبب الرفض مطلوب' : 'اكتب ما تم عمله', 'error'); return; }
    }

    const path = `/api/admin/finance/refunds/${encodeURIComponent(row.id)}`;
    const payload = { status, refunded_amount: refundedAmount, decision_note: decisionNote, branch, ...(box ? { box } : {}) };
    // The box has to hold the refund (api/routes/finance/refunds.js, 7 Dec 2026): past its balance only on purpose, with a reason kept on the refund.
    const send = (extra: { force?: true; forceReason?: string }): Promise<void> => call(path, { method: 'PUT', body: JSON.stringify({ ...payload, ...extra }) }, 'تم تسجيل القرار', row.id,
      async (code, message) => {
        if (code !== 'BOX_INSUFFICIENT' || extra.force) return false;
        const reason = await promptDialog({
          title: 'الاسترداد أكبر من رصيد الخزنة', message: `${message}

اكتب سبب صرفه رغم كده — هيتسجل مع الاسترداد.`,
          placeholder: 'السبب', confirmLabel: 'أكّد الصرف', multiline: true,
        });
        if (!reason || !reason.trim()) return false;
        await send({ force: true, forceReason: reason.trim() });
        return true;
      });
    void send({});
  };

  const escalate = async (row: RefundRow) => {
    const note = await promptDialog('رفع الطلب للإدارة العليا — اكتب سبب الرفع:');
    if (note === null) return;
    void call(`/api/admin/finance/refunds/${encodeURIComponent(row.id)}/escalate`, {
      method: 'POST', body: JSON.stringify({ note }),
    }, 'تم رفع الطلب', row.id);
  };

  const blame = async (row: RefundRow) => {
    const names = staffMembers.filter(s => s.status === 'active');
    const list = names.map((s, i) => `${i + 1}. ${s.name}`).join('\n');
    const answer = await promptDialog(`تحديد الموظف المسؤول عن سبب الاسترداد.\nاكتب رقم الموظف، أو 0 لإلغاء التحديد:\n\n${list}`);
    if (answer === null) return;
    const index = Number(answer);
    if (index === 0) {
      void call(`/api/admin/finance/refunds/${encodeURIComponent(row.id)}/blame`, {
        method: 'POST', body: JSON.stringify({ staff_id: '' }),
      }, 'تم إلغاء التحديد', row.id);
      return;
    }
    const picked = names[index - 1];
    if (!picked) { notify('رقم غير صحيح', 'error'); return; }
    const note = await promptDialog(`ما الخطأ الذي حدث من ${picked.name}؟`) || '';
    void call(`/api/admin/finance/refunds/${encodeURIComponent(row.id)}/blame`, {
      method: 'POST', body: JSON.stringify({ staff_id: picked.id, note }),
    }, 'تم تسجيل المسؤولية', row.id);
  };

  const markRefunded = async (row: RefundRow) => {
    if (!await confirmDialog(`تأكيد أن المبلغ ${money(row.refunded_amount ?? row.amount, row.currency)} وصل للعميل فعلاً؟`)) return;
    void call(`/api/admin/finance/refunds/${encodeURIComponent(row.id)}/mark-refunded`, { method: 'POST' },
      'تم تأكيد رد المبلغ', row.id);
  };

  const remove = async (row: RefundRow) => {
    if (!await confirmDialog(`حذف طلب استرداد ${row.subscriber_name || ''}؟\nالحذف أرشفة — الطلب يفضل في السجل.`)) return;
    void call(`/api/admin/finance/refunds/${encodeURIComponent(row.id)}`, { method: 'DELETE' },
      'تم حذف الطلب', row.id);
  };

  return { rows, total, counts, facets, loadMore, loading, busy, history, setHistory, load, openHistory, decide, escalate, blame, markRefunded, remove };
}
