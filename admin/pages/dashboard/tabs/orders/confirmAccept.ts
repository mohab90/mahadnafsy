import { confirmDialog } from '../../../../../shared/ui/confirmDialog';

/**
 * «قبول» books money into a box and the revenue, and the button sits in a row among many: one slip confirmed a payment (9 Dec 2026 report). Every
 * outright accept asks first, saying whose money and how much. Accepting through «ربط» is its own dialog already.
 */
export const confirmAccept = (name: string | undefined, amount: number | string | undefined, currency?: string): Promise<boolean> => confirmDialog({
  title: 'تأكيد قبول الدفعة',
  message: `هتأكد دفعة ${name || 'العميل'} بمبلغ ${Number(amount || 0).toLocaleString('ar-EG-u-nu-latn')} ${currency || 'EGP'}.\nالتأكيد بيدخّل الفلوس الخزنة والإيراد.`,
  confirmLabel: 'أيوه، أكّد الدفعة',
  tone: 'normal',
});
