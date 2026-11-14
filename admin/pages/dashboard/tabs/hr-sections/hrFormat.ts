// Number formatting for the HR screens.
//
// Latin digits inside Arabic text on purpose — 'ar-EG' alone renders Arabic-Indic
// numerals, which the rest of the admin does not use.

// 14 Nov 2026: the piasters are shown when an amount has them (4,666.67, not 4,667): a payslip is calculated to the piaster, and an owner checking it by hand saw a pound.
export const fmt = (n: number) => n.toLocaleString('ar-EG-u-nu-latn', { maximumFractionDigits: 2 });
export const fmtMoney = (n: number) => `${fmt(n)} ج.م`;
