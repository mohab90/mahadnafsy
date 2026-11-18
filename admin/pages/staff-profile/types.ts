/** Shape of GET /api/admin/hr/staff/:id/profile — see api/routes/hr/staffprofile.js */

import { CAIRO_TIME_ZONE } from '../../../shared/cairoDate';

export interface TimelinePoint {
  ym: string;
  revenue: number;
  bookings: number;
  leads: number;
  converted: number;
  calls: number;
  touches: number;
}

interface LeaderboardRow {
  position: number;
  id: string;
  name: string;
  revenue: number;
  bookings: number;
  calls: number;
}

export interface StaffProfileData {
  staff: {
    id: string;
    name: string;
    role: string;
    joinedAt: string | null;
    commissionRate: number;
    monthlyTarget: number;
    monthlyTargetType: 'egp' | 'clients' | 'bookings';
    monthlyBonus: number;
  };
  today: { date: string; calls: number; touches: number; bookings: number; revenue: number; leads: number };
  timeline: TimelinePoint[];
  lifetime: {
    firstSaleAt: string | null;
    biggestSale: number;
    bookings: number;
    revenue: number;
    calls: number;
    leads: number;
    converted: number;
    bestMonth: { ym: string; revenue: number } | null;
  };
  rank: { position: number | null; outOf: number; board: LeaderboardRow[] };
  tasks: { todo: number; inProgress: number; done: number; overdue: number };
}

export interface StaffMessage {
  id: string;
  author_name: string;
  /** peer_broadcast = a colleague's team message that landed in this thread. */
  direction: 'to_staff' | 'from_staff' | 'peer_broadcast';
  broadcast_label?: string | null;
  body: string;
  read_at: string | null;
  created_at: string;
}

export const fmtNum = (n: number) => Number(n || 0).toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 0 });
export const fmtMoney = (n: number) => `${fmtNum(n)} ج.م`;

/** "2026-08" → "أغسطس 2026" */
export const monthLabel = (ym: string) => {
  const [year, month] = String(ym || '').split('-');
  const date = new Date(Number(year), Number(month) - 1, 1);
  if (Number.isNaN(date.getTime())) return ym;
  return date.toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric', timeZone: CAIRO_TIME_ZONE });
};

/** Compact axis label — "8/26" */
export const monthShort = (ym: string) => {
  const [year, month] = String(ym || '').split('-');
  return `${Number(month)}/${String(year).slice(2)}`;
};

/** A number as the performance tabs print it: Latin digits, the locale's grouping, no rounding of its own. */
export const fmtPlain = (n: number) => n.toLocaleString('ar-EG-u-nu-latn');

/** GET /admin/hr/staff/:id/activity (api/routes/hr/staffprofile.js): the figures over every lead and client the employee holds. */
export type StaffActivity = {
  total: number; today: number; yesterday: number; week: number; month: number;
  converted: number; convertedMonth: number; lost: number; pending: number; contacted: number; noAnswer: number; notInterested: number; interested: number;
  revTotal: number; revToday: number; revYest: number; revWeek: number; revMonth: number; commission: number;
  callsTotal: number; callsToday: number; callsYest: number; callsWeek: number; callsMonth: number; bookingsTotal: number;
  comms: Array<{ id: string; type: string; date: string; notes?: string; outcome?: string; leadId: string; leadName: string; leadPhone: string }>;
  bookings: Array<{ id: string; amount: number; currency: string; at: string; note?: string; paymentType?: string; subName: string; subId: string; subCode?: string }>;
  callsByDay: Record<string, number>; conversionsByDay: Record<string, number>;
};
