// A phone as a person reads it. The system keeps a number in its identity form — an Egyptian mobile without its leading zero (1012345678) — and the tables showed it that way
// («1099161111», 16 Nov 2026 full test). An Egyptian mobile is shown with its 0; a number with a country code, a landline or anything else is shown as it is.
export function phoneShown(phone: unknown): string {
  const typed = String(phone ?? '').trim();
  if (!typed) return '';
  const digits = typed.replace(/[\s-]/g, '');
  return /^1[0125]\d{8}$/.test(digits) ? `0${digits}` : typed;
}
