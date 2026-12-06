// A client's name as a person reads it. Some clients came from the site with their e-mail where the name goes («…@mahad.com»), and the reports listed them by it —
// the late payers among them (6 Dec 2026 report, U17). Such a name is shown as «عميل بدون اسم», the mailbox kept after it so the row can still be told apart;
// api/tools/name-email-clients.cjs gives them their real name from their lead.
export const nameIsEmail = (name: unknown): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(name ?? '').trim());

export function nameShown(name: unknown): string {
  const typed = String(name ?? '').trim();
  if (!nameIsEmail(typed)) return typed;
  return `عميل بدون اسم (${typed.split('@')[0]})`;
}
