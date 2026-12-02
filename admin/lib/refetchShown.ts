// «انا عاوز اي تعديل اعمله افضل مكاني … علي مستوي كل السيستم» (2 Dec 2026, the owner). A list that grows with «حمّل أكتر» was read again from its first 50
// after every save, so whoever had scrolled to the 180th row was sent back to the top. After a save the list is read again as long as it was on screen,
// a page at a time (a route answers at most its own page size), and the rows that moved or went keep their place in the order the server gives.

/** Reads `shown` rows (at least `step`) from the start, `step` at a time, and answers them with the server's total. */
export async function refetchShown<Row>(
  fetchPage: (offset: number, limit: number) => Promise<{ rows: Row[]; total: number }>,
  shown: number,
  step: number,
): Promise<{ rows: Row[]; total: number }> {
  const want = Math.max(step, shown);
  const rows: Row[] = [];
  let total = 0;
  for (let offset = 0; offset < want; offset += step) {
    const page = await fetchPage(offset, Math.min(step, want - offset));
    total = Number(page.total) || 0;
    rows.push(...page.rows);
    if (page.rows.length === 0 || rows.length >= total) break;
  }
  return { rows, total };
}
