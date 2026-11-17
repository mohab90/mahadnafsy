import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../lib/mysqlapi';
import type { StaffActivity, StaffProfileData } from './types';

/**
 * The server-computed profile (whole-employment series, today's counters, rank, lifetime records, task rollup).
 * Kept apart from the activity figures below, which are the employee's leads and clients counted by the server.
 */
export function useStaffProfile(id: string | undefined) {
  const [profile, setProfile] = useState<StaffProfileData | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState('');
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setProfileLoading(true);
    setProfileError('');
    mysqlAdmin.getStaffProfile(id)
      .then(data => { if (!cancelled) setProfile(data as unknown as StaffProfileData); })
      .catch(error => { if (!cancelled) setProfileError(error instanceof Error ? error.message : 'تعذر تحميل ملف الأداء'); })
      .finally(() => { if (!cancelled) setProfileLoading(false); });
    return () => { cancelled = true; };
  }, [id]);
  return { profile, profileLoading, profileError };
}

/**
 * The server's figures over every lead and client the employee holds (GET /admin/hr/staff/:id/activity).
 * The page used to count «the 500 newest» leads and clients it downloaded on every open (18 Nov 2026).
 */
export function useStaffActivity(id: string | undefined) {
  const [perf, setPerf] = useState<StaffActivity | null>(null);
  const [perfFailed, setPerfFailed] = useState(false);
  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    setPerfFailed(false);
    mysqlAdmin.adminGet<StaffActivity>(`/admin/hr/staff/${encodeURIComponent(id)}/activity`)
      .then(data => { if (alive) setPerf(data); })
      .catch(() => { if (alive) setPerfFailed(true); });
    return () => { alive = false; };
  }, [id]);
  return { perf, perfFailed };
}
