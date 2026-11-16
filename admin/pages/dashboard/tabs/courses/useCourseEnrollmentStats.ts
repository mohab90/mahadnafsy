import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';

export interface AccessCounts { full: number; preview: number; limited: number }
export interface CourseEnrollmentStats { byCourse: Record<string, AccessCounts>; totals: AccessCounts }

const NONE: CourseEnrollmentStats = { byCourse: {}, totals: { full: 0, preview: 0, limited: 0 } };

/** How many clients hold each course, by access, counted by the database over every client (GET /api/admin/course-enrollment-stats) — not over the first 500 the list held. */
export function useCourseEnrollmentStats(active: boolean) {
  const [state, setState] = useState<{ stats: CourseEnrollmentStats; failed: boolean }>({ stats: NONE, failed: false });
  useEffect(() => {
    if (!active) return undefined;
    let current = true;
    mysqlAdmin.adminGet<CourseEnrollmentStats>('/admin/course-enrollment-stats')
      .then(stats => { if (current) setState({ stats, failed: false }); })
      .catch(() => { if (current) setState(held => ({ ...held, failed: true })); });
    return () => { current = false; };
  }, [active]);
  return state;
}
