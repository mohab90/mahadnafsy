// Another screen opens the dashboard's one booking window (DashboardQuickBooking) on a kind of item: a book or a carnet is picked before the client is
// (7 Dec 2026, the owner: «زر دفع وحجز متاح داخل طلبات اضافيه»). One booking path, not a second form.
export const QUICK_BOOKING_EVENT = 'quick-booking:open';
export type QuickBookingPreset = { paymentType: 'book' | 'carneh'; title: string };
export const openQuickBooking = (preset: QuickBookingPreset) => window.dispatchEvent(new CustomEvent(QUICK_BOOKING_EVENT, { detail: preset }));
