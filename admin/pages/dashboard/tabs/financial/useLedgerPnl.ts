import { useEffect, useState } from 'react';
import { cairoDateOnly } from '../../../../../shared/cairoDate';
import { mysqlAdmin } from '../../../../lib/mysqlapi';

type LedgerPnl = { totalRevenue: number; totalExpenses: number; netProfit: number; margin: number };

/**
 * The official profit and loss, from the ledger: over all time and over the date range picked for the overview and the P&L.
 * Official statements are ledger-only. An unavailable ledger is never replaced with browser-derived order/payment totals that can diverge by role.
 */
export function useLedgerPnl(aggregate: boolean, branchFilter?: string) {
  const [globalDateFrom, setGlobalDateFrom] = useState('');
  const [globalDateTo, setGlobalDateTo] = useState('');
  const [ledgerAllPnl, setLedgerAllPnl] = useState<LedgerPnl | null>(null);
  const [ledgerFilteredPnl, setLedgerFilteredPnl] = useState<LedgerPnl | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(true);
  useEffect(() => {
    if (!aggregate) { setLedgerLoading(false); return undefined; }
    let active = true;
    setLedgerLoading(true);
    const today = cairoDateOnly();
    const filteredFrom = globalDateFrom || '2000-01-01';
    const filteredTo = globalDateTo || today;
    const allTime = mysqlAdmin.getFinancialPnl('2000-01-01', today, branchFilter || undefined);
    // With no range picked the range is all time: one request answers both, not the same one twice on every opening (6 Dec 2026, P9).
    const filtered = filteredFrom === '2000-01-01' && filteredTo === today ? allTime : mysqlAdmin.getFinancialPnl(filteredFrom, filteredTo, branchFilter || undefined);
    Promise.all([allTime, filtered]).then(([allPnl, filteredPnl]) => {
      if (!active) return;
      setLedgerAllPnl(allPnl);
      setLedgerFilteredPnl(filteredPnl);
    }).catch(() => {
      if (!active) return;
      setLedgerAllPnl(null);
      setLedgerFilteredPnl(null);
    }).finally(() => {
      if (active) setLedgerLoading(false);
    });
    return () => { active = false; };
  }, [branchFilter, globalDateFrom, globalDateTo, aggregate]);

  const totalRevenueEGP = ledgerAllPnl?.totalRevenue ?? 0;
  const totalExpensesEGP = ledgerAllPnl?.totalExpenses ?? 0;
  const netProfitEGP = ledgerAllPnl?.netProfit ?? 0;
  const profitMargin = ledgerAllPnl?.margin ?? 0;
  const gRevenue = ledgerFilteredPnl?.totalRevenue ?? 0;
  const gExpenses = ledgerFilteredPnl?.totalExpenses ?? 0;
  const gProfit = ledgerFilteredPnl?.netProfit ?? 0;
  const gMargin = ledgerFilteredPnl?.margin ?? 0;

  return {
    globalDateFrom, setGlobalDateFrom, globalDateTo, setGlobalDateTo, ledgerAllPnl, ledgerFilteredPnl, ledgerLoading,
    isGlobalFiltered: !!(globalDateFrom || globalDateTo),
    totalRevenueEGP, totalExpensesEGP, netProfitEGP, profitMargin, gRevenue, gExpenses, gProfit, gMargin,
  };
}
