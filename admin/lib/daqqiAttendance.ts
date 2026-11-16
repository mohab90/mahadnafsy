// «حاضر فعلي»: how many came to the latest lecture of a round that has any attendance written (16 Nov 2026, the owner). presentByLecture maps a lecture number to the
// count that attended it; the latest lecture with a count is the figure — it moves on by itself as each lecture's attendance is recorded.
export function latestPresent(presentByLecture: Record<string, number> | null | undefined): { lecture: number; present: number } | null {
  let best: { lecture: number; present: number } | null = null;
  for (const [key, value] of Object.entries(presentByLecture || {})) {
    const lecture = Number(key);
    const present = Number(value);
    if (!Number.isFinite(lecture) || !Number.isFinite(present) || present < 0) continue;
    if (!best || lecture > best.lecture) best = { lecture, present };
  }
  return best;
}
