import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { npsQuery, type NpsAnswer, type NpsPeriod } from './npsRules';

/** The counts of a period (and optionally one course), from the database over every client. A newer pick drops an older answer still on its way. */
export function useNpsSummary(period: NpsPeriod, courseId: string) {
  const [answer, setAnswer] = useState<NpsAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    setFailed(false);
    mysqlAdmin.adminGet<NpsAnswer>(`/admin/nps-summary?${npsQuery(period, courseId)}`)
      .then(result => { if (current) setAnswer(result); })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [period, courseId]);
  return { answer, failed };
}
