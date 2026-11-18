// «بوت الرد على العملاء»: the keywords box as a list, a working day ticked on or off (kept in week order), and the conversation sent to the test console.
// Pure, so each is tested (api/tests/inboxBotModelPinned.test.js).

/** The hand-over keywords as typed: separated by a comma, an Arabic comma or a new line; blanks dropped, spaces trimmed. */
export const parseKeywords = (text: string): string[] => text.split(/[,،\n]/).map(k => k.trim()).filter(Boolean);

/** A weekday (0 = Sunday) ticked or unticked; the list stays sorted and without repeats. */
export function toggleDay(days: number[], day: number): number[] {
  return (days.includes(day) ? days.filter(d => d !== day) : [...days, day]).sort((a, b) => a - b);
}

export type Turn = { role: 'user' | 'assistant'; content: string; handoff?: boolean };
/** What the test console sends the server: only each turn's role and text. */
export const chatPayload = (history: Turn[]) => history.map(({ role, content }) => ({ role, content }));
