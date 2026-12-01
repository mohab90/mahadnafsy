// «مدفوع قبل السيستم» of a certificate (1 Dec 2026): what is stored, and the button that sets it for whoever sets a course's (PUT item-money, the same gate on the server).
import { useState } from 'react';
import { useSiteData } from '../../context/SiteDataContext';
import { adminAuthHeaders } from '../../lib/adminAuthHeaders';
import { announceCrmChanged } from '../../lib/crmChanged';
import { hasPermission, type PermissionKey, type RoleKey } from '../../constants/permissions';
import { confirmDialog } from '../../../shared/ui/confirmDialog';
import { promptDialog } from '../../../shared/ui/promptDialog';

type Props = {
  subscriberId: string | null; requestId: string; priorPaid?: number; currency?: string;
  notify: (type: 'success' | 'error' | 'info', text: string) => void; onSaved?: () => void | Promise<void>;
};

export function CertificatePriorPaid({ subscriberId, requestId, priorPaid = 0, currency = 'EGP', notify, onSaved }: Props) {
  const { isAdmin, currentStaff } = useSiteData();
  const [busy, setBusy] = useState(false);
  const can = Boolean(subscriberId) && (isAdmin || String(currentStaff?.role || '').toLowerCase() === 'manager'
    || hasPermission(currentStaff ? { role: currentStaff.role as RoleKey, permissions: currentStaff.permissions as PermissionKey[] | undefined } : null, 'manage_financial'));

  const save = async () => {
    const typed = await promptDialog({ title: 'مدفوع قبل السيستم للشهادة', message: 'فلوس اتدفعت في الشهادة قبل ما دفعاتها تتسجل هنا. بتتحسب في المدفوع والمتبقي، ومش إيراد.', defaultValue: String(priorPaid || '') });
    if (typed === null) return;
    const put = async (confirmNotRecorded: boolean): Promise<void> => {
      const response = await fetch(`/api/admin/subscribers/${encodeURIComponent(subscriberId || '')}/item-money`, {
        method: 'PUT', credentials: 'include', headers: { ...adminAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ item: `cert:${requestId}`, priorPaid: Number(typed) || 0, confirmNotRecorded }),
      });
      if (response.ok) return;
      const data = await response.json().catch(() => ({}));
      if (data.code !== 'PRIOR_PAID_LOOKS_RECORDED') throw new Error(data.error || `HTTP ${response.status}`);
      if (!(await confirmDialog({ title: 'الفلوس دي متسجلة قبل كده؟', message: `${data.error}\n\nمتأكد إن دي فلوس تانية اتدفعت قبل السيستم؟`, confirmLabel: 'أيوه فلوس تانية' }))) throw new Error('محفظتش — «مدفوع قبل السيستم» زي ما هو');
      await put(true);
    };
    setBusy(true);
    try { await put(false); notify('success', 'اتحفظ المدفوع قبل السيستم'); announceCrmChanged(); await onSaved?.(); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر الحفظ'); }
    finally { setBusy(false); }
  };

  if (!can && !(priorPaid > 0)) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-gray-600">
      {priorPaid > 0 && <>منها قبل السيستم: <b>{priorPaid.toLocaleString('ar-EG-u-nu-latn')} {currency}</b></>}
      {can && <button type="button" disabled={busy} onClick={() => { void save(); }} className="rounded-md border border-gray-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-50">مدفوع قبل السيستم</button>}
    </span>
  );
}
