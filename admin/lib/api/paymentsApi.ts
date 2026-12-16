// Payments, proofs, orders and refunds. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A, post, patch, del } from './transport';
import { takePaymentAttribution } from '../paymentAttribution';
import { takePendingPhotos } from '../paymentPhotos';
import { noteReceipt } from '../lastReceipt';
import type { RevenueBreakdown, OrdersPage, AR } from '../apiTypes';
import { saveOnce, type SavedAnswer } from './savePaymentOnce';
import { askingAboutSameDayTwins } from './sameDayTwin';

/** What a whole receipt answers (api/routes/subscriber-payments.js recordReceipt): the first item's answer, and each item's. */
export type ReceiptAnswer = SavedAnswer & { items?: Array<SavedAnswer & { housed?: string }>; housed?: string; notSaved?: number; waitingWithRequest?: number };

/** Was the payment with this id saved? (api/routes/subscriber-payments.js) */
const askSaved = (id: string) => apiFetch<{ exists: boolean; subscriberId?: string; status?: string }>(`/admin/payments/${encodeURIComponent(id)}/saved`, {}, A);

export const paymentsApi = {
  // Managers only (api/routes/payment-corrections.js): void a payment with its
  // books, commissions and access, or correct it.
  voidPayment: (id: string, reason: string) =>
    apiFetch<AR>(`/admin/payments/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ reason }) }, A),
  correctPayment: (id: string, body: AR) =>
    apiFetch<AR & { mode?: string; id?: string }>(`/admin/payments/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }, A),
  /** Is this operation number already on a payment of the institute? Asked by the payment dialog before it submits. */
  checkTransactionReference: (ref: string, exclude?: string) =>
    apiFetch<{ inUse: boolean; message?: string }>(`/admin/payments/transaction-reference?ref=${encodeURIComponent(ref)}${exclude ? `&exclude=${encodeURIComponent(exclude)}` : ''}`, {}, A),
  // What the accounts overview draws (api/routes/finance-payments-register.js): revenue by type, course, month and box, summed by the database.
  // The orders desk, a page of it and its counts from the database (api/routes/orders-page.js).
  getOrdersPage:           (query: URLSearchParams): Promise<OrdersPage> => apiFetch(`/admin/orders/page?${query.toString()}`, {}, A),
  getRevenueBreakdown:     (month: string, branch?: string): Promise<RevenueBreakdown> =>
    apiFetch(`/admin/finance/revenue-breakdown?month=${encodeURIComponent(month)}${branch ? `&branch=${encodeURIComponent(branch.toUpperCase())}` : ''}`, {}, A),
  listAllOrders:           (limit = 500)  => apiFetch<AR[]>(`/admin/orders?limit=${limit}`, {}, A),
  runAbandonedCheckout:    (hours = 24, limit = 100) => apiFetch<{ ok: boolean; scanned: number; sent: number; failed: number; skipped: number }>('/admin/automation/abandoned-checkout/run', { method: 'POST', body: JSON.stringify({ hours, limit }) }, A),
  // Staff-created refund. The route has existed since refunds were built but
  // nothing in the admin ever called it, so a refund could only ever start from
  // the customer's side.
  createRefundByAdmin: (payload: {
    subscriber_id: string; payment_id?: string | null; amount: number;
    currency: string; reason: string; refund_method: string;
    /** The course it is for: a course id, or 'bundle:<id>'. */
    course_item?: string | null;
    /** What the money was for: COURSE, CERTIFICATE, CONSULTATION or OTHER. */
    refund_type?: 'COURSE' | 'CERTIFICATE' | 'CONSULTATION' | 'OTHER';
  }) => post('/admin/refund-requests/by-admin', payload as unknown as AR),
  // ── Orders ──
  updateOrderStatus: (id: string, status: string, reason?: string) => patch(`/admin/orders/${id}`, { status, ...(reason ? { reason } : {}) }),
  deleteOrder:       (id: string) => del(`/admin/orders/${id}`),
  // ── Subscriber Payments (payments table) ──
  // The employee the owner named in the payment dialog (lib/paymentAttribution.ts).
  saveSubscriberPayment: (subscriber_id: string, payment: AR) => {
    const staffId = takePaymentAttribution();
    const photos = takePendingPhotos();
    const body = { ...payment, ...(staffId && !payment.staffId ? { staffId } : {}), ...(photos ? { photos } : {}) };
    return askingAboutSameDayTwins(confirmed => saveOnce({ ...body, ...(confirmed.size ? { sameDayTwinConfirmed: true } : {}) },
      sent => post('/admin/subscriber-payments', { subscriber_id, payment: sent }) as Promise<SavedAnswer>, askSaved,
    )).then(answer => { noteReceipt(answer); return answer; });
  },
  /**
   * A receipt of several items saved whole or not at all (13 Dec 2026, the owner: «خلي كل الإيصال مع بعضه»): one refused, none is saved, and the answer
   * says which. Every item carries its own id; when the answer is lost, the first item's id says whether the receipt was saved (it is saved whole or
   * not at all), and it is sent again with the same ids. `target` is the client (subscriber_id), the lead it books, or a new client's details.
   */
  saveReceipt: (target: { subscriber_id?: string; lead_id?: string; subscriber?: AR; daqqiRoundId?: string }, payments: AR[]) => {
    const staffId = takePaymentAttribution();
    const photos = takePendingPhotos();
    const stamp = Date.now();
    const items = payments.map((payment, index) => ({
      ...payment,
      id: String(payment.id || `pay-${stamp}-${index}-${Math.random().toString(36).slice(2, 8)}`),
      ...(staffId && !payment.staffId ? { staffId } : {}),
      // The pictures asked for with a certificate or a carnet ride on the first item, as on a single payment.
      ...(index === 0 && photos ? { photos } : {}),
    }));
    return askingAboutSameDayTwins(confirmed => {
      const sent = items.map((item, index) => (confirmed.has(index + 1) ? { ...item, sameDayTwinConfirmed: true } : item));
      return saveOnce(sent[0], () => post('/admin/subscriber-payments/receipt', { ...target, payments: sent }) as unknown as Promise<ReceiptAnswer>, askSaved);
    }, items.length).then(answer => { noteReceipt(answer); return answer as ReceiptAnswer; });
  },
  saveLeadPayment: (lead_id: string, payment: AR, subscriber?: { email?: string; nationalId?: string }) => {
    const staffId = takePaymentAttribution();
    const photos = takePendingPhotos();
    if (staffId && !payment.staffId) payment = { ...payment, staffId };
    if (photos) payment = { ...payment, photos };
    const toSend = payment;
    return askingAboutSameDayTwins(confirmed => saveOnce({ ...toSend, ...(confirmed.size ? { sameDayTwinConfirmed: true } : {}) }, body => apiFetch<SavedAnswer>(
      '/admin/subscriber-payments',
      { method: 'POST', body: JSON.stringify({ lead_id, payment: body, subscriber }) },
      A,
    ), askSaved)).then(answer => { noteReceipt(answer); return answer; });
  },
  // paymentMethod is only needed when settling a payment that was stored
  // without one — the API refuses to mark money received without saying how it
  // arrived, and nothing else can edit a stored method.
  updatePaymentStatus: (id: string, status: 'paid' | 'failed' | 'pending', reviewNote?: string, paymentMethod?: string, transfer?: { transferId: string } | { transferIds: string[] }) =>
    apiFetch<{ ok: boolean; id: string; status: string }>(
      `/admin/payments/${encodeURIComponent(id)}/status`,
      { method: 'PATCH', body: JSON.stringify({ status, reviewNote, paymentMethod, ...(transfer ? { transfer } : {}) }) },
      A,
    ),
  updateEnrollmentAccess: (subscriber_id: string, course_id: string, access_level: 'full' | 'limited', lecture_limit?: number) =>
    post('/admin/enrollments', { subscriber_id, course_id, bundle_id: null, access_level, lecture_limit }),
  // ── Payment Proofs ──
  /** A page of receipts, the open ones first; or one client's (subscriberId). */
  listPaymentProofs: (opts: { status?: 'PENDING' | 'APPROVED' | 'REJECTED'; branch?: string; subscriberId?: string; limit?: number; offset?: number } = {}) => {
    const params = new URLSearchParams();
    if (opts.status) params.set('status', opts.status);
    if (opts.branch) params.set('branch', opts.branch);
    if (opts.subscriberId) params.set('subscriber_id', opts.subscriberId);
    if (opts.limit) params.set('limit', String(opts.limit));
    if (opts.offset) params.set('offset', String(opts.offset));
    const query = params.toString();
    return apiFetch<AR[]>(`/admin/payment-proofs${query ? `?${query}` : ''}`, {}, A);
  },
  /** How many receipts in each state, over all of them in reach. */
  countPaymentProofs: (branch?: string) =>
    apiFetch<{ count: number; byStatus: Record<string, number> }>(`/admin/payment-proofs?countOnly=1${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`, {}, A),
  getPaymentProofImage: (id: string, branch?: string) =>
    apiFetch<{ image: string | null; url?: string | null }>(`/admin/payment-proofs/${id}/image${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`, {}, A),
  reviewPaymentProof: (id: string, action: 'approve' | 'reject', reviewer_note?: string, branch?: string) =>
    apiFetch<{ ok: boolean; status: string; pendingSecondApproval?: boolean; review_due_at?: string }>(`/admin/payment-proofs/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ action, reviewer_note, branch }),
    }, A),
};
