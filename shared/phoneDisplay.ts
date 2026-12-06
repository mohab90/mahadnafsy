// A phone as a person reads it. The system keeps a number in its identity form — an Egyptian mobile without its leading zero (1012345678) — and the tables showed it that way
// («1099161111», 16 Nov 2026 full test). An Egyptian mobile is shown with its 0; a number with a country code, a landline or anything else is shown as it is.
export function phoneShown(phone: unknown): string {
  const typed = String(phone ?? '').trim();
  if (!typed) return '';
  const digits = typed.replace(/[\s-]/g, '');
  return /^1[0125]\d{8}$/.test(digits) ? `0${digits}` : typed;
}

// A number that looks Egyptian but has the wrong count of digits, said while it is typed (6 Dec 2026, U2) — it does not stop the save: a foreign number or a
// landline is anyone's to enter. '' when nothing looks wrong.
export function phoneLengthWarning(phone: unknown): string {
  const digits = String(phone ?? '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  const local = digits.replace(/^\+?20(?=1)/, '0').replace(/^\+?0020(?=1)/, '0');
  if (/^01/.test(local) && local.length !== 11) return `موبايل مصري بيبقى 11 رقم (01XXXXXXXXX) — المكتوب ${local.length}`;
  if (/^1[0125]/.test(local) && local.length !== 10 && !local.startsWith('+')) return `الرقم ناقصه الصفر أو طوله غلط — المكتوب ${local.length} رقم`;
  return '';
}

// A «اتصال» link. The stored number has no leading zero, so tel:1102773611 dialled nothing from a phone (7 Dec 2026 live test): the number a person reads is the
// number the phone calls.
export function telHref(phone: unknown): string {
  return `tel:${phoneShown(phone).replace(/[\s-]/g, '')}`;
}
