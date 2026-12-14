import { confirmDialog } from '../../../shared/ui/confirmDialog';

/**
 * A second payment for the same thing on the same day (api/routes/subscriber-payments.js, «Ask before a second payment…»): the server answers
 * 409 SAME_DAY_TWIN and names the payment already there. The desk is asked once; «سجّلها» sends the same payment again with sameDayTwinConfirmed,
 * «لأ» leaves it unsaved with the server's words on the screen. Live data, 14 Dec 2026: 49 such pairs, some typed twice, some real second
 * payments — so a question, not a refusal (the owner: «انها ما تتكرررش تاني»).
 */
type Refusal = { code?: string; message?: string; item?: number };

export const isSameDayTwin = (error: unknown): boolean => (error as Refusal | null)?.code === 'SAME_DAY_TWIN';

const askSecondPayment = (error: unknown) => confirmDialog({
  title: 'الدفعة دي شبه دفعة متسجلة النهارده',
  message: String((error as Refusal)?.message || 'فيه دفعة بنفس المبلغ لنفس العميل على نفس البند في نفس اليوم.'),
  confirmLabel: 'سجّلها دفعة تانية',
});

/**
 * Send; when the server asks about a second payment, ask the desk, and send again with the answer. `send(confirmed)` gets the lines of the
 * payment confirmed so far: 0 for a single payment, the 1-based line of a receipt (the server's `item`) for a receipt — each line is asked
 * about on its own, and no more times than there are lines.
 */
export async function askingAboutSameDayTwins<T>(send: (confirmed: ReadonlySet<number>) => Promise<T>, lines = 1): Promise<T> {
  const confirmed = new Set<number>();
  for (let round = 0; ; round += 1) {
    try {
      return await send(confirmed);
    } catch (error) {
      if (!isSameDayTwin(error) || round >= lines) throw error;
      const line = Number((error as Refusal).item) || (lines === 1 ? 1 : 0);
      if (!line || confirmed.has(line) || !await askSecondPayment(error)) throw error;
      confirmed.add(line);
    }
  }
}
