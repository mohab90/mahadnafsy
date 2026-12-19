// The price «مشترك جديد» books a course at — shown in the form before it is saved and sent by the save, from one rule (18 Dec 2026 live test: the Dokki form showed no
// price until after the save, 3,800). With nothing typed the server takes the catalogue's price in the currency (api/lib/agreedPrice.js → catalogPrice.js), which is
// the course's own price here; a typed price is the client's; a discount comes off the catalogue's price.

type Priced = { price?: { EGP?: number; SAR?: number; USD?: number } | null };

export interface NewSubscriberPrice {
  /** The catalogue's price in the currency (0: none in that currency). */
  list: number;
  /** What the booking will be recorded at (0: nothing to record against). */
  price: number;
  source: 'custom' | 'discount' | 'catalogue' | 'none';
}

export function newSubscriberPrice(item: Priced | undefined, currency: string, line: { customPrice?: string; discount?: string }): NewSubscriberPrice {
  const list = Number((item?.price as Record<string, number | undefined> | null | undefined)?.[currency]) || 0;
  const custom = Number(line.customPrice) || 0;
  if (custom > 0) return { list, price: custom, source: 'custom' };
  const pct = Math.min(100, Number(line.discount) || 0);
  if (pct > 0) return list ? { list, price: Math.round(list * (1 - pct / 100)), source: 'discount' } : { list, price: 0, source: 'none' };
  return list ? { list, price: list, source: 'catalogue' } : { list, price: 0, source: 'none' };
}
