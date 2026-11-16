import { useEffect, useMemo, useState } from 'react';
import type { StaffMember } from '../../../../types';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CRM_CHANGED_EVENT } from '../../../../lib/crmChanged';

interface RepRevenue { staffId: string; month: string; revenue: number }

/**
 * What each sales rep's clients paid per month comes from the server (GET /api/admin/finance/rep-commissions: the database adds up every client the rep holds);
 * the commission is that revenue at the rep's rate. It used to add up the payments of the reps' clients among the first 500 the screen held.
 * `failed` is true when the figures could not be read — the panel then says so instead of showing zeros.
 */
export function useFinancialCommissionsData(
  staffMembers: StaffMember[],
  commissionMonth: string,
  commissionFrom: string,
  commissionTo: string,
) {
  const rangeMonths = useMemo(() => {
    const months: string[] = [];
    const [fromYear, fromMonth] = commissionFrom.split('-').map(Number);
    const [toYear, toMonth] = commissionTo.split('-').map(Number);
    let year = fromYear;
    let month = fromMonth;
    while (year < toYear || (year === toYear && month <= toMonth)) {
      months.push(`${year}-${String(month).padStart(2, '0')}`);
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
      if (months.length > 24) break;
    }
    return months;
  }, [commissionFrom, commissionTo]);

  const [revenue, setRevenue] = useState<RepRevenue[]>([]);
  const [failed, setFailed] = useState(false);
  const [stamp, setStamp] = useState(0);
  const first = [commissionMonth, rangeMonths[0] ?? commissionMonth].sort()[0];
  const last = [commissionMonth, rangeMonths[rangeMonths.length - 1] ?? commissionMonth].sort().reverse()[0];
  useEffect(() => {
    let current = true;
    setFailed(false);
    mysqlAdmin.adminGet<{ rows: RepRevenue[] }>(`/admin/finance/rep-commissions?from=${first}&to=${last}`)
      .then(answer => { if (current) setRevenue(answer.rows); })
      .catch(() => { if (current) { setRevenue([]); setFailed(true); } });
    return () => { current = false; };
  }, [first, last, stamp]);
  useEffect(() => {
    const onChanged = () => setStamp(value => value + 1);
    window.addEventListener(CRM_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(CRM_CHANGED_EVENT, onChanged);
  }, []);

  const reps = useMemo(() => staffMembers.filter((staff) => (staff.commissionRate || 0) > 0 && staff.status === 'active'), [staffMembers]);
  const revenueOf = (staffId: string, month: string) => revenue.filter(row => row.staffId === staffId && row.month === month).reduce((sum, row) => sum + row.revenue, 0);

  const commissionsData = useMemo(() => reps.map((rep) => {
    const repRevenue = revenueOf(rep.id, commissionMonth);
    return { rep, revenue: repRevenue, commission: Math.round(repRevenue * (rep.commissionRate || 0) / 100) };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [reps, revenue, commissionMonth]);

  const rangeCommissionsData = useMemo(() => reps.map((rep) => {
    const byMonth = rangeMonths.map((month) => {
      const monthRevenue = revenueOf(rep.id, month);
      return { month, revenue: monthRevenue, commission: Math.round(monthRevenue * (rep.commissionRate || 0) / 100) };
    });
    const totalRevenue = byMonth.reduce((sum, item) => sum + item.revenue, 0);
    const totalCommission = byMonth.reduce((sum, item) => sum + item.commission, 0);
    return { rep, byMonth, totalRevenue, totalCommission };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [reps, revenue, rangeMonths]);

  return { commissionsData, rangeMonths, rangeCommissionsData, failed };
}
