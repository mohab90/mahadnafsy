import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';

/**
 * «خلي مسار واحد اللى بيظهر تحت الكورسات … او اقدر اختار»: the one path shown under each course, chosen by the Dokki manager for everyone (per branch).
 */
export function useCoursePaths(branchKey: string, notify: (type: 'success' | 'error' | 'info', text: string) => void) {
  const [coursePaths, setCoursePaths] = useState<Record<string, string>>({});
  useEffect(() => {
    mysqlAdmin.adminGet<Record<string, string>>(`/admin/dokki/course-paths?branch=${branchKey}`)
      .then(paths => setCoursePaths(paths || {}))
      .catch(() => setCoursePaths({}));
  }, [branchKey]);
  const chooseCoursePath = async (courseId: string, bundleId: string) => {
    try {
      setCoursePaths(await mysqlAdmin.adminPut<Record<string, string>>('/admin/dokki/course-paths', { courseId, bundleId, branch: branchKey }));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر حفظ المسار');
    }
  };
  return { coursePaths, chooseCoursePath };
}
