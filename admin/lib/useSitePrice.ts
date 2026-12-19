import { useEffect, useState } from 'react';
import { mysqlAdmin } from './mysqlapi';

// What the site charges for a course or track, for the staff booking dialogs: the list price, the cash price and the instalment plan's total with its first payment —
// the server's answer (GET /api/admin/site-price, the very function checkout uses), so the desk proposes the price the site shows (16 Nov 2026 full test).
export interface SitePrice {
  list: number | null;
  currency: string;
  /** Whose price it is on the Egypt site's two prices: 'egyptian', 'foreign', or null where the item has one price for all. */
  audience?: 'egyptian' | 'foreign' | null;
  cash: { price: number; discountPercent: number } | null;
  installment: { price: number; firstPayment: number; discountPercent: number } | null;
}

export function useSitePrice(item: string, currency: string, audience: 'egyptian' | 'foreign' = 'egyptian'): SitePrice | null {
  const [state, setState] = useState<{ key: string; price: SitePrice | null } | null>(null);
  const key = `${item}|${currency}|${audience}`;
  useEffect(() => {
    if (!item) return undefined;
    let alive = true;
    const type = item.startsWith('bundle:') ? 'bundle' : 'course';
    const id = item.startsWith('bundle:') ? item.slice(7) : item;
    mysqlAdmin.adminGet<SitePrice>(`/admin/site-price?itemType=${type}&itemId=${encodeURIComponent(id)}&currency=${encodeURIComponent(currency)}&audience=${audience}`)
      .then(price => { if (alive) setState({ key, price }); })
      .catch(() => { if (alive) setState({ key, price: null }); });
    return () => { alive = false; };
  }, [item, currency, audience, key]);
  return item && state?.key === key && state.price?.cash ? state.price : null;
}
