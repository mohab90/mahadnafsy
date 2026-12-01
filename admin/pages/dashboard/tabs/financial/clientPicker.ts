// Whom a refund or a payment is for, for an account that records them and does not read the clients' files — the accounts (1 Dec 2026). The server answers the id, the
// code, the name and the branch (GET /api/staff/client-picker); the courses and the payments of the one picked come from what the accounts already read.
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { ClientMoney } from '../../../../lib/clientMoney';
import type { PaymentHistoryEntry, SubscriberItem } from '../../../../types';

type Picked = Pick<SubscriberItem, 'id' | 'name' | 'clientCode' | 'branch'>;
const asClient = (row: Picked): SubscriberItem => ({ phone: '', email: '', enrolledCourseIds: [], enrolledBundleIds: [], paymentHistory: [], ...row } as unknown as SubscriberItem);
const ask = (query: URLSearchParams) => mysqlAdmin.adminGet<Picked[]>(`/staff/client-picker?${query.toString()}`).then(rows => rows.map(asClient));

export const pickClients = (term: string, branch?: string): Promise<SubscriberItem[]> => ask(new URLSearchParams({ q: term, ...(branch ? { branch } : {}) }));
export const pickedClient = (id: string): Promise<SubscriberItem[]> => ask(new URLSearchParams({ id }));

/** The client with the courses they hold and the payments a refund can come out of. */
export async function fillPickedClient(client: SubscriberItem): Promise<SubscriberItem> {
  const id = encodeURIComponent(client.id);
  const [money, payments] = await Promise.all([
    mysqlAdmin.adminGet<ClientMoney>(`/admin/clients/${id}/money`),
    mysqlAdmin.adminGet<PaymentHistoryEntry[]>(`/admin/payments?subscriberId=${id}&status=paid&limit=200`),
  ]);
  const held = money.items.map(line => line.item);
  return {
    ...client,
    enrolledBundleIds: held.filter(item => item.startsWith('bundle:')).map(item => item.slice(7)),
    enrolledCourseIds: held.filter(item => !item.startsWith('bundle:')),
    paymentHistory: payments.filter(payment => Number(payment.amount) > 0),
  } as SubscriberItem;
}
