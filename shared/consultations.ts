// The consultation helpers the site and the panel share. Each used to carry its own copy (the site's with the express-session
// price, the panel's with the urgent/scheduled label); this is the one both import.
import { cairoDateTime } from './cairoDate';
import type { Currency, MeetingProvider, Therapist, TherapistAvailabilitySlot, WeekDayKey } from './types/core';

export const weekDayLabels: Record<WeekDayKey, string> = {
  saturday: 'السبت',
  sunday: 'الأحد',
  monday: 'الاثنين',
  tuesday: 'الثلاثاء',
  wednesday: 'الأربعاء',
  thursday: 'الخميس',
  friday: 'الجمعة',
};

export const meetingProviderLabels: Record<MeetingProvider, string> = {
  zoom: 'Zoom',
  google_meet: 'Google Meet',
  custom: 'رابط مخصص',
};

export const defaultMeetingBaseUrls: Record<MeetingProvider, string> = {
  zoom: 'https://zoom.us/j',
  google_meet: 'https://meet.google.com/lookup',
  custom: 'https://meet.example.com/session',
};

export const getWeekDayKeyFromDate = (dateValue: string): WeekDayKey | null => {
  if (!dateValue) return null;
  const parsed = new Date(`${dateValue}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  const dayMap: WeekDayKey[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  return dayMap[parsed.getDay()] || null;
};

export const formatAvailabilitySlot = (slot: TherapistAvailabilitySlot) => {
  const base = `${weekDayLabels[slot.day]} • ${slot.startTime} - ${slot.endTime}`;
  return slot.label ? `${slot.label} - ${base}` : base;
};

export const getTherapistSessionPrice = (therapist: Therapist, currency: Currency) => {
  if (therapist.consultationSettings?.enabled) {
    return therapist.consultationSettings.sessionPrice[currency];
  }
  return therapist.price[currency];
};

export const getTherapistActiveSlots = (therapist: Therapist, dateValue?: string) => {
  const slots = therapist.consultationSettings?.availableSlots?.filter((slot) => slot.isActive) || [];
  // A day the lecturer has closed has no hours, though the weekday has.
  if (dateValue && therapist.consultationSettings?.blockedDates?.includes(dateValue)) return [];
  const weekDay = dateValue ? getWeekDayKeyFromDate(dateValue) : null;
  if (!weekDay) return slots;
  return slots.filter((slot) => slot.day === weekDay);
};

export const findTherapistSlot = (therapist: Therapist, slotId?: string) => {
  if (!slotId) return undefined;
  return therapist.consultationSettings?.availableSlots?.find((slot) => slot.id === slotId);
};

export const isConsultationEnabled = (therapist: Therapist) => Boolean(therapist.consultationSettings?.enabled);

/**
 * The express session's price in one currency, 0 when none is set — the same
 * rule the checkout charges by (api/lib/consultationRequests.js). The home page
 * fell back to 500 and the consultations page to 300 when nothing was set, so
 * the two showed different prices for one session and the checkout refused it.
 */
export const expressPrice = (content: Record<string, string>, currency: Currency): number => {
  const direct = Number(content[`express.price.${currency}`]);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const legacy = Number(content['consultation.price_egp']);
  return currency === 'EGP' && Number.isFinite(legacy) && legacy > 0 ? legacy : 0;
};

/**
 * Can the express session be booked now: it has a price in the visitor's currency and somebody to give it — the therapist the settings name, who must himself be
 * active, or any active one. Otherwise the page says «قريباً» and offers nothing (16 Nov 2026 full test: a session at 300 with no therapist, refused at checkout).
 */
export const expressBookable = (content: Record<string, string>, currency: Currency, therapists: Therapist[], expressTherapist: Therapist | null): boolean => {
  if (!(expressPrice(content, currency) > 0)) return false;
  return expressTherapist ? isConsultationEnabled(expressTherapist) : therapists.some(isConsultationEnabled);
};

export const sortConsultationsByDate = <T extends { sessionDate: string }>(rows: T[]): T[] =>
  [...rows].sort((left, right) => {
    const leftTime = new Date(left.sessionDate.replace(' ', 'T')).getTime();
    const rightTime = new Date(right.sessionDate.replace(' ', 'T')).getTime();
    return rightTime - leftTime;
  });

/**
 * «كل استشارة لازم تبان عاجلة خلال 60 دقيقة ولا استشارة بموعد» (25 Oct 2026): an express session
 * (source site_express) is answered within the hour; every other booking has a day and, usually, an hour.
 */
type ConsultationTiming = { urgent: boolean; label: string; when: string };

type ConsultationTimingSource = { source?: string; sessionDate: string; scheduledAt?: string; date?: string; sessionTime?: string; createdAt?: string };

export function consultationTiming(item: ConsultationTimingSource): ConsultationTiming {
  if (item.source === 'site_express') {
    const arrived = item.createdAt ? cairoDateTime(item.createdAt) : '';
    return { urgent: true, label: 'عاجلة خلال 60 دقيقة', when: arrived ? `وصلت ${arrived}` : 'التواصل مع العميل خلال ساعة من الحجز' };
  }
  const raw = String(item.sessionDate || item.scheduledAt || item.date || '').replace('T', ' ');
  const day = raw.slice(0, 10);
  // The hour is the API's `sessionTime` (the Cairo wall clock the customer picked); a stored value is never cut here.
  return { urgent: false, label: 'استشارة بموعد', when: [day, item.sessionTime].filter(Boolean).join(' · ') || 'بدون تاريخ' };
}
