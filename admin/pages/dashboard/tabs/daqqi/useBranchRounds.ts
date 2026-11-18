import { useMemo, useState } from 'react';
import type { DaqqiRound } from '../../../../types';

/**
 * The rounds of the branch this screen shows (lib/physicalBranch.tsx), with the attendance counts marked in this session laid over the roster
 * (the count answers at once, before the rounds are read again). `roundsOverride` is the rounds a parent passes in.
 */
export function useBranchRounds(roundsOverride: DaqqiRound[] | undefined, contextRounds: DaqqiRound[], branchKey: string) {
  const sourceDaqqiRounds = useMemo(
    () => (roundsOverride ?? contextRounds).filter(round => (round.branch || 'DAQQI') === branchKey),
    [roundsOverride, contextRounds, branchKey],
  );
  const [attendanceCounts, setAttendanceCounts] = useState<Record<string, number>>({});
  const daqqiRounds = useMemo(
    () => sourceDaqqiRounds.map(round => ({
      ...round,
      attendees: round.attendees.map(attendee => {
        const count = attendanceCounts[`${round.id}:${attendee.subscriberId}`];
        return count === undefined ? attendee : { ...attendee, attendedLectures: count };
      }),
    })),
    [sourceDaqqiRounds, attendanceCounts],
  );
  return { daqqiRounds, attendanceCounts, setAttendanceCounts };
}
