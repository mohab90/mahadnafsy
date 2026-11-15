import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { usePhysicalBranch } from '../../lib/physicalBranch';

/** The count of Dokki clients who attended three lectures without paying an instalment (api/lib/dokkiLateAlert.js), on the menu entry of «تقارير الدقي». */
export function DokkiLateBadge() {
  const branch = usePhysicalBranch().key;
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    const read = () => mysqlAdmin.adminGet<{ count: number }>(`/admin/dokki/late-count${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`)
      .then(reply => { if (live) setCount(Number(reply.count) || 0); }).catch(() => { if (live) setCount(0); });
    void read();
    const timer = window.setInterval(() => { void read(); }, 5 * 60 * 1000);
    return () => { live = false; window.clearInterval(timer); };
  }, [branch]);
  if (!count) return null;
  return (
    <span title="عملاء متأخرين" className="bg-rose-600 text-white text-[10px] font-extrabold rounded-full px-1.5 leading-[18px] min-w-[18px] text-center flex-shrink-0">
      {count > 99 ? '99+' : count}
    </span>
  );
}
