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
export function useRefundRequests({ branch, notify, staffMembers, closeMenu }: { branch?: string; notify: Notify; staffMembers: StaffMember[]; closeMenu: () => void }) {
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const [rows, setRows] = useState<RefundRow[]>([]);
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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const query = branch ? `?branch=${encodeURIComponent(branch)}` : '';
      const res = await fetch(`/api/admin/finance/refunds${query}`, { credentials: 'include', headers: adminAuthHeaders() });
      if (!res.ok) throw new Error(await res.text());
      const data = await res.json();
      setRows(Array.isArray(data) ? data : []);
    } catch {
      notifyRef.current('تعذر تحميل طلبات الاسترداد', 'error');
    } finally { setLoading(false); }
  }, [branch]);

  useEffect(() => { void load(); }, [load]);

  const call = async (path: string, init: RequestInit, okMessage: string, id: string) => {
    closeMenu();
    setBusy(id);
    try {
      const res = await fetch(path, {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...adminAuthHeaders(true) },
        ...init,
      });
      const body = await res.json().catch(() => ({}));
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
    } else {
      const label = status === 'REJECTED' ? 'اكتب سبب الرفض كاملاً:' : 'اكتب ما تم عمله في الطلب:';
      const answer = await promptDialog(label);
      if (answer === null) return;
      decisionNote = answer.trim();
      if (!decisionNote) { notify(status === 'REJECTED' ? 'سبب الرفض مطلوب' : 'اكتب ما تم عمله', 'error'); return; }
    }

    void call(`/api/admin/finance/refunds/${encodeURIComponent(row.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ status, refunded_amount: refundedAmount, decision_note: decisionNote, branch }),
    }, 'تم تسجيل القرار', row.id);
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

  return { rows, loading, busy, history, setHistory, load, openHistory, decide, escalate, blame, markRefunded, remove };
}
