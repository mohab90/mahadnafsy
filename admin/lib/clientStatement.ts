// «كشف حساب العميل» (5 Dec 2026, the owner: «اطلع كشف حساب للعميل ومن خلاله اقدر اعمله تصدير pdf بيضم كل حاجه تخص العميل سواء كورسات او شهادات بشكل منظم»).
// One A4 page built from what the client page already holds — the server's money lines (moneyItems), the payment rows with their receipt numbers, the certificates and
// the certificate requests — opened in a window of its own, where «حفظ PDF» is the browser's print to PDF. It reads nothing of its own and writes nothing.
import { escapeHtml } from './safeHtml';
import { moneyItemsOf, moneyLineTitle } from './agreedPrice';
import { DEFAULT_CERT_TYPES } from './certificateCatalog';
import { branchNameAr } from '../constants/branches';
import { cairoDay } from '../../shared/cairoDate';
import type { PaymentHistoryEntry, SubscriberItem } from '../types';

type Named = { id: string; title: string };
const CURRENCY: Record<string, string> = { EGP: 'ج.م', SAR: 'ر.س', USD: '$' };
const TYPE: Record<string, string> = { course: 'كورس', bundle: 'مسار', certificate: 'شهادة', consultation: 'استشارة', carnet: 'كارنيه', book: 'كتاب', other: 'أخرى' };
const STATUS: Record<string, string> = { paid: 'مؤكدة', pending: 'بانتظار الاعتماد', failed: 'مرفوضة', refunded: 'مستردة' };
const CERT: Record<string, string> = { pending: 'مستني', priced: 'متسعرة', paid: 'مدفوعة', in_progress: 'في الجهة المسئولة', not_sent: 'متبعتتش', issued: 'صدرت', shipped: 'اتشحنت', at_branch: 'في الفرع', delivered: 'اتسلمت' };

const money = (value: number, currency = 'EGP') => `${Number(value || 0).toLocaleString('ar-EG-u-nu-latn')} ${CURRENCY[currency] || currency}`;
const day = (value?: string) => (value ? cairoDay(value) || '' : '');

/** The statement as a printable page. `courses` and `bundles` name what a payment row only gives by id. */
export function clientStatementHtml(client: SubscriberItem, { courses, bundles, staffName, today }: { courses: Named[]; bundles: Named[]; staffName?: string; today: string }): string {
  const titleOf = (p: PaymentHistoryEntry) => p.itemTitle || courses.find(c => c.id === p.courseId)?.title || bundles.find(b => b.id === p.bundleId)?.title || '';
  const lines = moneyItemsOf(client);
  const payments = [...(client.paymentHistory || [])].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const confirmed = payments.filter(p => !p.status || p.status === 'paid');
  const totals = confirmed.reduce<Record<string, number>>((sum, p) => ({ ...sum, [p.currency]: (sum[p.currency] || 0) + Number(p.amount || 0) }), {});
  const requests = client.extraCertificateRequests || [];
  const earned = client.certificates || [];
  const row = (cells: string[]) => `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`;
  const table = (head: string[], body: string[]) => (body.length
    ? `<table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody></table>`
    : '<p class="none">لا يوجد</p>');

  return `<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>كشف حساب — ${escapeHtml(client.name || '')}</title><style>
@page { size: A4; margin: 14mm; }
body { font-family: Tahoma, Arial, sans-serif; color: #111; font-size: 12px; margin: 0; }
.bar { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #1e3a8a; padding-bottom: 8px; margin-bottom: 12px; }
.bar h1 { margin: 0; font-size: 18px; color: #1e3a8a; } .bar .muted { color: #555; font-size: 11px; }
.who { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 16px; margin-bottom: 12px; font-size: 12px; }
.who b { color: #333; }
h2 { font-size: 14px; color: #1e3a8a; margin: 16px 0 6px; border-right: 4px solid #1e3a8a; padding-right: 6px; }
table { width: 100%; border-collapse: collapse; margin-bottom: 4px; }
th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: right; vertical-align: top; }
th { background: #eef2ff; font-weight: 700; }
.none { color: #777; margin: 0 0 6px; }
.sum { display: flex; gap: 16px; flex-wrap: wrap; background: #f8fafc; border: 1px solid #e2e8f0; padding: 8px; border-radius: 6px; }
.sum div b { display: block; font-size: 15px; }
.foot { margin-top: 18px; color: #666; font-size: 10px; text-align: center; }
.print { position: fixed; left: 12px; top: 12px; padding: 8px 14px; background: #1e3a8a; color: #fff; border: 0; border-radius: 8px; font-weight: 700; cursor: pointer; }
@media print { .print { display: none; } }
</style></head><body>
<button class="print" onclick="window.print()">حفظ PDF / طباعة</button>
<div class="bar"><div><h1>كشف حساب عميل</h1><div class="muted">معهد الدراسات النفسية</div></div><div class="muted">التاريخ: ${escapeHtml(today)}${staffName ? `<br>بواسطة: ${escapeHtml(staffName)}` : ''}</div></div>
<div class="who">
<div><b>الاسم:</b> ${escapeHtml(client.name || '')}</div><div><b>الكود:</b> ${escapeHtml(client.clientCode || '')}</div><div><b>الفرع:</b> ${escapeHtml(branchNameAr(String(client.branch || '')))}</div>
<div><b>التليفون:</b> <span dir="ltr">${escapeHtml(client.phone || '')}</span></div><div><b>الإيميل:</b> ${escapeHtml(client.email || '')}</div><div><b>الرقم القومي:</b> ${escapeHtml(client.nationalId || '')}</div>
</div>

<h2>الملخص</h2>
<div class="sum">
${Object.entries(totals).map(([currency, total]) => `<div>إجمالي المدفوع المؤكد<b>${money(total, currency)}</b></div>`).join('') || '<div>إجمالي المدفوع المؤكد<b>0</b></div>'}
${lines.length ? `<div>إجمالي المتبقي على الكورسات<b>${lines.map(line => money(line.remaining, line.currency)).join(' + ')}</b></div>` : ''}
<div>عدد الدفعات<b>${payments.length}</b></div><div>عدد الشهادات<b>${earned.length + requests.length}</b></div>
</div>

<h2>الكورسات والمسارات</h2>
${table(['الكورس / المسار', 'السعر المتفق عليه', 'المدفوع', 'منه قبل السيستم', 'بانتظار الاعتماد', 'المتبقي'], lines.map(line => row([
  escapeHtml(moneyLineTitle(line)), line.expected > 0 ? money(line.expected, line.currency) : '—', money(line.paid, line.currency),
  line.priorPaid > 0 ? money(line.priorPaid, line.currency) : '—', line.pending > 0 ? money(line.pending, line.currency) : '—', line.expected > 0 ? money(line.remaining, line.currency) : '—',
])))}

<h2>الدفعات</h2>
${table(['التاريخ', 'رقم الإيصال', 'النوع', 'البند', 'المبلغ', 'طريقة الدفع', 'رقم التحويل', 'الحالة', 'بواسطة'], payments.map(p => row([
  day(p.at), p.disbursementNo ? `صرف ${p.disbursementNo}` : p.incomeNo ? String(p.incomeNo) : '—', TYPE[p.paymentType || ''] || escapeHtml(String(p.paymentType || '')),
  escapeHtml(titleOf(p)), money(p.amount, p.currency), escapeHtml(p.paymentMethod || ''), escapeHtml(p.transactionId || ''), STATUS[p.status || 'paid'] || escapeHtml(String(p.status)), escapeHtml(p.staffName || ''),
])))}

<h2>الشهادات</h2>
${table(['الشهادة', 'الكورس / المسار', 'الحالة', 'السعر', 'المدفوع', 'المتبقي', 'تاريخ الطلب'], [
  ...earned.map(cert => row(['شهادة إتمام', escapeHtml(cert.title || ''), cert.status === 'revoked' ? 'ملغية' : `صدرت ${day(cert.issuedAt)}`, '—', '—', '—', '—'])),
  ...requests.map(req => row([escapeHtml(req.customName || DEFAULT_CERT_TYPES.find(type => type.key === String(req.type || '').toLowerCase())?.label || String(req.type || '')), escapeHtml(req.courseTitle || ''), CERT[req.status] || escapeHtml(String(req.status)),
    req.price ? money(req.price, req.currency) : '—', money(req.paidAmount || 0, req.currency), req.price ? money(Math.max(0, req.price - (req.paidAmount || 0)), req.currency) : '—', day(req.requestedAt)])),
])}

<div class="foot">الكشف ده من بيانات السيستم وقت طباعته · mahadnafsy.com</div>
</body></html>`;
}

/** Opens the statement in a window of its own; the page's button saves it as PDF. */
export function openClientStatement(html: string): boolean {
  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}
