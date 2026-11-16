// «تعذر تحميل الدفتر المحاسبي» is for an account that asked for the books and did not get them. An account that sees only the money of its own clients (the collection desk)
// never asks — the server would refuse it (FINANCIAL_SCOPE_UNSUPPORTED) — so it is told nothing: 16 Nov 2026 full test, the red error stood on النظام المحاسبي and
// the two branch accounting screens for the collection role.
export function ledgerLoadFailed({ aggregate, loading, allLoaded, filteredLoaded }: {
  aggregate: boolean; loading: boolean; allLoaded: boolean; filteredLoaded: boolean;
}): boolean {
  return aggregate && !loading && (!allLoaded || !filteredLoaded);
}
