// Arabic counts its years: «سنة» after 1 and after 11 and up, «سنتين» after 2, «سنين» after 3 to 10.
// The site read «7 سنة خبرة» on every instructor card (SEO review of 10 Dec 2026).
export function yearsWord(count: unknown): string {
  const n = Math.floor(Math.abs(Number(String(count ?? '').replace(/[^\d.]/g, '')) || 0));
  if (n === 2) return 'سنتين';
  if (n >= 3 && n <= 10) return 'سنين';
  return 'سنة';
}

export function experienceLabel(count: unknown): string {
  return `${count} ${yearsWord(count)} خبرة`;
}
