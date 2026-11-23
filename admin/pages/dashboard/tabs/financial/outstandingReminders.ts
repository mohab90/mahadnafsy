// The WhatsApp reminder of the balances owed: the server sends to at most 200 clients a request (routes/crm-tools.js send-reminder),
// so a larger selection is sent 200 at a time, one after another, and the counts are added up. A selection of 450 sent only 200
// and said so as if it were all of them (22 Nov 2026).
export const REMINDER_BATCH = 200;

export type ReminderResult = { sent: number; failed: number };

export async function sendRemindersInBatches(
  ids: string[],
  post: (batch: string[]) => Promise<ReminderResult>,
): Promise<ReminderResult> {
  const total: ReminderResult = { sent: 0, failed: 0 };
  for (let i = 0; i < ids.length; i += REMINDER_BATCH) {
    const answer = await post(ids.slice(i, i + REMINDER_BATCH));
    total.sent += Number(answer?.sent) || 0;
    total.failed += Number(answer?.failed) || 0;
  }
  return total;
}
