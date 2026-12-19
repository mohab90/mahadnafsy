// Who is on the team for a staff picker or a team table: an active account that is not a test one (staff.is_test, «حساب تجريبي»). A QA account
// («QA-تحصيل-20261210») sat in the collection team's table, its targets, its filters and «انقل إلى» (live test, 17 Dec 2026). The data stays; the
// pickers leave it out. The server's team queries hold the same line (is_active=1 AND is_test=0).
export const isWorkingStaff = (member: { status?: string | null; isTest?: boolean | null }): boolean =>
  (!member.status || String(member.status).toLowerCase() === 'active') && !member.isTest;
