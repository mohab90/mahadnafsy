import { useMemo, useState } from 'react';
import { useSiteData } from '../../../../../context/SiteDataContext';
import { useCanDeleteMoney } from '../../../../../hooks/useCanDelete';
import { correctsPayment } from '../../../../../lib/paymentCorrectors';
import { PaymentCorrectionModal } from '../../../../../components/PaymentCorrectionModal';
import { RegisterTable, type RegisterCorrector } from './RegisterTable';
import type { Register, RegisterRow } from './registerModel';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * «الإيرادات» with «تعديل» and «مسح» on every operation (6 Dec 2026, the owner: «العمليات في الصفحه دي https://admin.mahadnafsy.com/dashboard/financial/orders اقدر اعملها
 * حذف او تعديل لكل عمليه»). The same correction as everywhere else (components/PaymentCorrectionModal.tsx → api/routes/payment-corrections.js, which keeps the books,
 * commissions and access in step), on the same line as the review desk: a payment is corrected by whoever corrects its branch's payments (lib/paymentCorrectors.ts),
 * wiped by the administration or customer service when they hold the right to wipe money. The server checks both again.
 */
export function CorrectableRegisterTable({ data, error, loading, page, onPage, notify, onChanged }: {
  data: Register | null; error: string; loading: boolean; page: number; onPage: (page: number) => void; notify: Notify; onChanged: () => void;
}) {
  const { isAdmin, currentStaff, courses, bundles } = useSiteData();
  const canDeleteMoney = useCanDeleteMoney();
  const role = String(currentStaff?.role || '').toLowerCase();
  const [open, setOpen] = useState<{ row: RegisterRow; mode: 'edit' | 'void' } | null>(null);

  const corrector = useMemo<RegisterCorrector>(() => ({
    canEdit: row => correctsPayment(isAdmin, currentStaff, row.branch),
    canVoid: () => canDeleteMoney && (isAdmin || role === 'manager' || role === 'support'),
    open: (row, mode) => setOpen({ row, mode }),
  }), [isAdmin, role, currentStaff, canDeleteMoney]);

  const row = open?.row;
  return (
    <>
      <RegisterTable data={data} error={error} loading={loading} page={page} onPage={onPage} corrector={corrector} />
      {open && row && (
        <PaymentCorrectionModal
          mode={open.mode}
          payment={{
            id: row.id, amount: row.amount, currency: row.currency, courseId: row.courseId || undefined, bundleId: row.bundleId || undefined,
            paymentMethod: row.rawMethod || undefined, branch: row.branch, transactionId: row.transactionId || undefined, note: row.note || undefined,
            at: row.date, clientName: row.client.name || undefined,
          }}
          courses={courses} bundles={bundles} notify={notify}
          onClose={() => setOpen(null)}
          onDone={() => { setOpen(null); onChanged(); }}
        />
      )}
    </>
  );
}
