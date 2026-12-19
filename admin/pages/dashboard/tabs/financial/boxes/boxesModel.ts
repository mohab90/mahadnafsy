// «الخزائن»: the report's shapes, the words, and the figures the table adds up. Pure, so the money on screen is tested with known numbers
// (api/tests/moneyPanelsDrawn.test.js draws the table from them).

export type Window = 1 | 7 | 15 | 30;
export type Box = {
  method: string; currency: string; totals: Record<Window, number>; counts: Record<Window, number>;
  yesterday: { total: number; count: number }; balance?: number; unlisted?: boolean;
  /** Payments with no payment method at all: not a box, a list of payments to place. */
  review?: boolean;
};
export type Balances = {
  /** Payments taken and waiting for the accountant's confirmation: in no box and no revenue until confirmed. */
  waiting?: { currency: string; count: number; total: number }[];
  unplaced?: Record<string, number>; unboxedExpenses?: { currency: string; count: number; total: number }[]; canManage: boolean; canWithdraw?: boolean; canReconcile?: boolean;
  totals: Record<string, number>; general: Record<string, number>; partners?: Array<{ key: string; name: string }>;
};
export type BoxesReport = {
  branch: string | null; today: string; yesterday: string; windows: Record<Window, string>; boxes: Box[]; balances: Balances | null;
  /** The Dokki branch's view: the current balance of the cash box (cash is counted only there), the same figure the institute's screen shows. */
  cashBalances?: { method: string; currency: string; balance: number }[];
};
export type BoxEvent = { id: string; method: string; currency: string; kind: string; before: number; after: number; note: string; actor: string; at: string };

export const WINDOWS: Array<[Window, string]> = [[1, 'اليوم'], [7, 'آخر 7 أيام'], [15, 'آخر 15 يوم'], [30, 'آخر 30 يوم']];
/** The columns after «اليوم» and «امبارح»: the longer windows. */
export const LONG_WINDOWS = WINDOWS.filter(([days]) => days !== 1);
export const KIND: Record<string, string> = {
  reset: 'تصفير خزنة', set_balance: 'تعديل رصيد خزنة', set_total: 'تعديل الرصيد العام', reset_all: 'تصفير كل الخزائن',
  withdraw: 'سحب من خزنة', transfer: 'تحويل بين خزائن', merge: 'دمج خزنتين', void_withdrawal: 'إلغاء سحب', box_deleted: 'حذف خزنة', box_archived: 'أرشفة خزنة',
};
export const num = (value: number) => value.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 2 });
/** The brand box the system keeps itself reads in Arabic beside its name. */
export const boxName = (method: string) => (method === 'Paymob' ? 'Paymob (الدفع الإلكتروني بالكارت)' : method);
const UNITS: Record<string, string> = { EGP: 'ج.م', SAR: 'ر.س', USD: '$' };
export const unit = (currency: string) => UNITS[currency] || currency;

/** The word for a history event; a kind the log does not know is shown as it is (never blank). */
export const kindLabel = (kind: string): string => (Object.prototype.hasOwnProperty.call(KIND, kind) ? KIND[kind] : kind);

/** A typed amount, Arabic-Indic digits and thousands separators allowed; anything else is not a number. */
export function parseAmount(answer: string): number {
  return Number(String(answer).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(/[,،\s]/g, ''));
}

/** The currencies the boxes are kept in, once each, in the order they appear. */
export const currenciesOf = (boxes: Box[]): string[] => [...new Set(boxes.map(box => box.currency))];

/** The footer of one currency: the balance (payments with no box are not a balance), today, yesterday and each longer window — all added over its boxes. */
export function footTotals(boxes: Box[], currency: string) {
  const own = boxes.filter(box => box.currency === currency);
  const sum = (pick: (box: Box) => number) => own.reduce((total, box) => total + pick(box), 0);
  return {
    balance: sum(box => (box.review ? 0 : box.balance ?? 0)),
    today: sum(box => box.totals[1]),
    yesterday: sum(box => box.yesterday.total),
    windows: Object.fromEntries(LONG_WINDOWS.map(([days]) => [days, sum(box => box.totals[days])])) as Record<number, number>,
  };
}

/** The boxes a withdrawal or a merge may go to: the other boxes of the same currency. */
export const boxesOfCurrency = (boxes: Box[] | undefined, currency: string): string[] => (boxes || []).filter(item => item.currency === currency).map(item => item.method);
