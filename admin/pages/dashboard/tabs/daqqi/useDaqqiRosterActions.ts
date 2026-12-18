import type { Dispatch, SetStateAction } from 'react';
import type { DaqqiRound } from '../../../../types';
import { daqqiRuleMessage } from '../../../../context/site-data-hooks/useDaqqiRoundsState';
import { calcCurrentLecture, getCurrentWeekKey } from './daqqiScheduleUtils';
import { adminAuthHeaders } from '../../../../lib/adminAuthHeaders';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { promptDialog } from '../../../../../shared/ui/promptDialog';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

/** What the desk does to the people in a round — takes attendance, takes it back, confirms the week's lecture, removes a client from the roster (it was 90 lines in the 1,016-line schedule screen). */
export function useDaqqiRosterActions({ daqqiRounds, doUpdateRound, bulkSetDaqqiRounds, setAttendanceCounts, branchLabel, notify }: {
  daqqiRounds: DaqqiRound[];
  doUpdateRound: (round: DaqqiRound) => Promise<boolean>;
  bulkSetDaqqiRounds: (rounds: DaqqiRound[]) => void;
  setAttendanceCounts: Dispatch<SetStateAction<Record<string, number>>>;
  branchLabel: string;
  notify: Notify;
}) {
  // One row, through its own route. This used to send the whole round back
  // with the client filtered out, which put a roster change through the
  // round's own validation — so a round saved before start_date was required
  // refused to let anyone be removed from it.
  const handleRemoveAttendeeFromRound = async (roundId: string, subscriberId: string) => {
    const round = daqqiRounds.find(r => r.id === roundId);
    const attendee = round?.attendees.find(a => a.subscriberId === subscriberId);
    // The last button in the row, one tap from «نقل»: asked before it is done.
    if (!await confirmDialog(`مسح ${attendee?.name || 'العميل'} من روند ${round?.code || ''}؟ بيفضل في «عملاء ${branchLabel}» ودفعاته زي ما هي.`)) return;
    // One who sat lectures leaves with a reason (18 Dec 2026, «الفت ربيع»): the round keeps their attendance and a record of their seat.
    const attended = Number(attendee?.attendedLectures || 0);
    let reason = '';
    if (attended > 0) {
      const answer = await promptDialog({ title: 'سبب الشيل', message: `${attendee?.name || 'العميل'} حضر ${attended} محاضرة في الروند ده. حضوره هيفضل متسجل في الروند. ليه بيتشال؟`, placeholder: 'مثلاً: اتسكن غلط، اتنقل لميعاد تاني', confirmLabel: 'شيله من الروند' });
      reason = String(answer || '').trim();
      if (!reason) return;
    }
    try {
      await mysqlAdmin.removeDaqqiAttendee(roundId, subscriberId, reason);
      bulkSetDaqqiRounds(daqqiRounds.map(r => (r.id === roundId
        ? { ...r, attendees: r.attendees.filter(a => a.subscriberId !== subscriberId) }
        : r)));
    } catch (err) {
      notify('error', daqqiRuleMessage(err instanceof Error ? err.message : '') || 'تعذر حذف العميل من الروند.');
    }
  };


  const handleDaqqiMarkAttendance = async (roundId: string, subscriberId: string) => {
    const round = daqqiRounds.find(r => r.id === roundId);
    if (!round) return;
    try {
      const response = await fetch(`/api/admin/daqqi-rounds/${encodeURIComponent(roundId)}/attendance`, {
        method: 'POST',
        credentials: 'include',
        headers: adminAuthHeaders(true),
        body: JSON.stringify({ subscriberId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'تعذر تسجيل الحضور.');
      setAttendanceCounts(previous => ({
        ...previous,
        [`${roundId}:${subscriberId}`]: Number(result.attendedLectures),
      }));
      notify('success', 'تم تسجيل الحضور وحفظه في سجل الجلسة.');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تسجيل الحضور.');
    }
  };

  // A tap on the wrong person used to be permanent. Takes back the mark for the
  // lecture the round is on now (the one the button marks).
  const handleDaqqiUnmarkAttendance = async (roundId: string, subscriberId: string) => {
    const round = daqqiRounds.find(r => r.id === roundId);
    if (!round) return;
    // The lecture the button marked: the round's dates', as the server counts attendance (lib/daqqiAttendanceMark.js lectureToday) —
    // not the schedule's «م» (the weeks marked held).
    const session = calcCurrentLecture(round.startDate, round.postponedWeeks);
    if (!await confirmDialog(`إلغاء تسجيل حضور المحاضرة ${session} لهذا العميل؟`)) return;
    try {
      const response = await fetch(`/api/admin/daqqi-rounds/${encodeURIComponent(roundId)}/attendance/${encodeURIComponent(subscriberId)}/${session}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: adminAuthHeaders(true),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'تعذر إلغاء تسجيل الحضور.');
      setAttendanceCounts(previous => ({
        ...previous,
        [`${roundId}:${subscriberId}`]: Math.max(0, (previous[`${roundId}:${subscriberId}`] ?? (round.attendees.find(a => a.subscriberId === subscriberId)?.attendedLectures || 0)) - 1),
      }));
      notify('success', 'تم إلغاء تسجيل الحضور.');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر إلغاء تسجيل الحضور.');
    }
  };

  // «اشتغلت تمام — مشتغلش نعمل تأجيل»: this week's lecture, confirmed either
  // way. A week confirmed as run leaves the postponed list, and the other way.
  /** Marks a week «اشتغلت» (true), «مشتغلتش» (false) or clears it (null): this week, or any past one from the week strip (3 Dec 2026). */
  const handleDaqqiMarkWeek = async (roundId: string, held: boolean | null, week: string = getCurrentWeekKey()) => {
    const round = daqqiRounds.find(r => r.id === roundId);
    if (!round) return;
    const postponed = (round.postponedWeeks || []).filter(key => key !== week);
    const heldWeeks = (round.heldWeeks || []).filter(key => key !== week);
    const next = held === null ? { ...round, postponedWeeks: postponed, heldWeeks }
      : held ? { ...round, postponedWeeks: postponed, heldWeeks: [...heldWeeks, week] }
        : { ...round, postponedWeeks: [...postponed, week], heldWeeks };
    if (!await doUpdateRound(next)) notify('error', 'تعذر تسجيل محاضرة الأسبوع.');
    else notify('success', held === null ? 'اتشالت علامة الأسبوع.' : held ? 'اتسجل إن المحاضرة اشتغلت.' : 'اتسجل إن المحاضرة اتأجلت.');
  };

  return { handleRemoveAttendeeFromRound, handleDaqqiMarkAttendance, handleDaqqiUnmarkAttendance, handleDaqqiMarkWeek };
}
