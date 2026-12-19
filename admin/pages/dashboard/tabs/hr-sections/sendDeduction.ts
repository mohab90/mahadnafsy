import { confirmDialog } from '../../../../../shared/ui/confirmDialog';

/**
 * Send a deduction. When its amount is exactly what payroll takes of the employee's advance by itself, the server asks first (ADVANCE_SAME_AMOUNT,
 * api/lib/hrDeductions.js): the person says it is something else, or nothing is written and the answer is null.
 */
export async function sendDeduction<T>(send: (extra: { notAdvance?: true }) => Promise<T>): Promise<T | null> {
  try { return await send({}); } catch (error) {
    if ((error as { code?: string })?.code !== 'ADVANCE_SAME_AMOUNT') throw error;
    if (!await confirmDialog({ title: 'نفس مبلغ السلفة', message: (error as Error).message, confirmLabel: 'ده خصم تاني — سجّله', tone: 'normal' })) return null;
    return send({ notAdvance: true });
  }
}
