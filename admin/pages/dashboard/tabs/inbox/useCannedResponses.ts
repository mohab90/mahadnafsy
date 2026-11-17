import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { CannedResponse } from './inboxModel';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

/** The saved replies of the support desk: list, add, edit, delete (it was inline in the inbox screen). */
export function useCannedResponses(notify: Notify) {
  const [canned, setCanned] = useState<CannedResponse[]>([]);
  const [showCanned, setShowCanned] = useState(false);
  const [cannedManageOpen, setCannedManageOpen] = useState(false);
  const [cannedDraft, setCannedDraft] = useState<{ id?: string; title: string; body: string }>({ title: '', body: '' });
  const loadCanned = useCallback(() => {
    mysqlAdmin.adminGet<CannedResponse[]>('/admin/support/canned-responses').then(rows => setCanned(Array.isArray(rows) ? rows : [])).catch(() => {});
  }, []);
  useEffect(() => { loadCanned(); }, [loadCanned]);
  const saveCanned = async () => {
    if (!cannedDraft.title.trim() || !cannedDraft.body.trim()) { notify('error', 'العنوان والنص مطلوبين'); return; }
    try {
      if (cannedDraft.id) await mysqlAdmin.adminPut(`/admin/support/canned-responses/${cannedDraft.id}`, { title: cannedDraft.title, body: cannedDraft.body });
      else await mysqlAdmin.adminPost('/admin/support/canned-responses', { title: cannedDraft.title, body: cannedDraft.body });
      setCannedDraft({ title: '', body: '' }); loadCanned(); notify('success', 'اتحفظ');
    } catch { notify('error', 'تعذر الحفظ'); }
  };
  const deleteCanned = async (id: string) => {
    try { await mysqlAdmin.adminDelete(`/admin/support/canned-responses/${id}`); loadCanned(); } catch { notify('error', 'تعذر الحذف'); }
  };
  return { canned, showCanned, setShowCanned, cannedManageOpen, setCannedManageOpen, cannedDraft, setCannedDraft, saveCanned, deleteCanned };
}
