import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../lib/mysqlapi';

/** The leaves and salary advances waiting for HR (GET /api/admin/hr/requests-count), on the menu entry of «الطلبات والإجازات». */
export function HrRequestsBadge() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    const read = () => mysqlAdmin.adminGet<{ count: number }>('/admin/hr/requests-count')
      .then(reply => { if (live) setCount(Number(reply.count) || 0); }).catch(() => { if (live) setCount(0); });
    void read();
    const timer = window.setInterval(() => { void read(); }, 2 * 60 * 1000);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  if (!count) return null;
  return (
    <span title="طلبات مستنية" className="bg-amber-500 text-white text-[10px] font-extrabold rounded-full px-1.5 leading-[18px] min-w-[18px] text-center flex-shrink-0">
      {count > 99 ? '99+' : count}
    </span>
  );
}
