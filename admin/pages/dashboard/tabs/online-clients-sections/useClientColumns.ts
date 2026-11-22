import React, { useRef, useState } from 'react';

// branch: the list holds every branch now, so which one a client belongs to
// has to be readable on the row rather than implied by the tab you opened.
const ALL_COLUMNS_VISIBLE: Record<string, boolean> = {
  branch: true,
  courses: true, value: true, paid: true, remaining: true, installments: true,
  status: true, sales: true, followup: true, contact: true, createdAt: true, certificates: true,
};

/** Which columns of the clients table are shown, and the widths the person dragged them to (kept in the browser, localStorage `collOnlineColWidths`). */
export function useClientColumns() {
  const [visible, setVisible] = useState<Record<string, boolean>>(ALL_COLUMNS_VISIBLE);
  const [widths, setWidths] = useState<Record<string, number>>(() => {
    try { return JSON.parse(localStorage.getItem('collOnlineColWidths') || '{}'); } catch { return {}; }
  });
  const resizing = useRef<{ col: string; startX: number; startW: number } | null>(null);

  const toggleCol = (col: string) => setVisible(prev => ({ ...prev, [col]: !prev[col] }));
  const startColResize = (col: string, e: React.MouseEvent) => {
    e.preventDefault();
    const th = (e.currentTarget as HTMLElement).closest('th') as HTMLTableCellElement;
    resizing.current = { col, startX: e.clientX, startW: th.offsetWidth };
    const onMove = (me: MouseEvent) => {
      const drag = resizing.current;
      if (!drag) return;
      const newW = Math.max(48, drag.startW + (drag.startX - me.clientX)); // the grip is on the cell's left edge: in this right-to-left table, dragging left widens
      // The width is taken from `drag` now: the state updater below runs later,
      // after the mouse may already be up and the ref cleared («reading 'col'»).
      setWidths(prev => {
        const next = { ...prev, [drag.col]: newW };
        try { localStorage.setItem('collOnlineColWidths', JSON.stringify(next)); } catch { /* private window */ }
        return next;
      });
    };
    const onUp = () => { resizing.current = null; document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };
  return { visible, widths, toggleCol, startColResize };
}
