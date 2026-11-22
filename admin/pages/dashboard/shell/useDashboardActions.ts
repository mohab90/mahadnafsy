// What the frame does for its screens on request: «قاعدة العملاء»'s book button (useClientDbBooking.ts), the payment dialog's two saves (useDashboardPayments.ts)
// and the orders export.
import type { OrderItem } from '../../../types';
import { exportOrdersCsv } from '../dashboardExports';
import { useClientDbBooking } from './useClientDbBooking';
import { useDashboardPayments } from './useDashboardPayments';

type Booking = Parameters<typeof useClientDbBooking>[0];
type Payments = Parameters<typeof useDashboardPayments>[0];

export function useDashboardActions({ booking, payments }: { booking: Booking; payments: Payments }) {
  // «الطلبات والمدفوعات» is a page of the server's list, counted by the database (tabs/orders/useOrdersDesk.ts): the institute's for the administration, the person's own clients'
  // (GET /staff/payments) for an employee who keeps the accounts; the online manager has his own desk (usePaymentsDesk).
  const exportFilteredOrdersCsv = (rows: OrderItem[]) => exportOrdersCsv(rows);
  const { handleClientDbBook } = useClientDbBooking(booking);
  const { handleSubPayment, handleLeadPayment } = useDashboardPayments(payments);
  return { handleClientDbBook, handleSubPayment, handleLeadPayment, exportFilteredOrdersCsv };
}
