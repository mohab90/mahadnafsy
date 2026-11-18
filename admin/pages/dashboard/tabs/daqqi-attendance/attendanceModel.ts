// «كشف حضور» of a branch: the shapes, the colour of a percentage, the search over rounds, the header's figures and the query of the report and its file.
// Pure, so each is tested (api/tests/daqqiAttendanceModelPinned.test.js).
export interface AttendeeRow {
  subscriberId: string; name: string; phone: string; bookedAt: string; archived?: boolean;
  amountPaid: number; attendedLectures: number; absentLectures: number; attendancePct: number | null;
}
export interface RoundReport {
  id: string; code: string; courseId: string; instructorName: string; receptionName: string; dayOfWeek: string; startDate: string; timeSlot: string; status: string;
  totalSessions: number; attendeeCount: number; archivedAttendeeCount?: number; attendees: AttendeeRow[];
}

export const STATUS_AR: Record<string, string> = { new: 'جديدة', active: 'نشطة', finished: 'منتهية' };
export const STATUS_COLOR: Record<string, string> = {
  new: 'bg-blue-100 text-blue-700', active: 'bg-emerald-100 text-emerald-700', finished: 'bg-gray-100 text-gray-600',
};

/** 80% and over is good, 60% and over is watched, below is red; no figure (no sessions yet) is grey. */
export function pctColor(pct: number | null): string {
  if (pct === null) return 'text-gray-400';
  if (pct >= 80) return 'text-emerald-600 font-bold';
  if (pct >= 60) return 'text-yellow-600 font-semibold';
  return 'text-red-600 font-bold';
}
export const pctBarColor = (pct: number | null): string => { const v = pct ?? 0; return v >= 80 ? 'bg-emerald-500' : v >= 60 ? 'bg-yellow-500' : 'bg-red-500'; };

/** Rounds whose code or instructor, or one of whose attendees' name or phone, holds the text; an empty search keeps all. */
export function searchRounds(rounds: RoundReport[], text: string): RoundReport[] {
  const q = text.trim().toLowerCase();
  if (!q) return rounds;
  return rounds.filter(r => r.code.toLowerCase().includes(q) || r.instructorName.toLowerCase().includes(q) || r.attendees.some(a => a.name.toLowerCase().includes(q) || a.phone.includes(q)));
}

/** The header: how many attendees and the average attendance over those who have a figure (none yet is null, not zero). */
export function summaryOf(rounds: RoundReport[]) {
  const valid = rounds.flatMap(r => r.attendees.map(a => a.attendancePct)).filter((p): p is number => p !== null);
  return { totalAttendees: rounds.reduce((s, r) => s + r.attendeeCount, 0), avgPct: valid.length ? Math.round(valid.reduce((s, v) => s + v, 0) / valid.length) : null };
}

/** This branch's rounds only — Dokki's, or Tagamoa's — and, when set, only the active or only the finished. */
export const reportQuery = (branchKey: string, status: 'active' | 'finished' | ''): string => `?branch=${encodeURIComponent(branchKey)}${status ? `&status=${status}` : ''}`;

export const toggledSet = (set: Set<string>, id: string): Set<string> => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; };
