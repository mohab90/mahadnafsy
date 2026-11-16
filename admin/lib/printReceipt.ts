// One receipt, printed straight from the button (16 Nov 2026, the owner: «الطباعة بمجرد الزر … نسخة واحدة مش 2 … نقلل حجم الإيصال 1 سم من الشمال لانه مش كل
// الكلام بيظهر»).
//
// The receipts used to open a new window laid out for A4 (40px padding, a wide table): on the desk's 80 mm roll that page was cut on the left and split over two
// slips. The payment dialog printed the whole screen with everything but the receipt hidden — hidden, yet still taking room, so a second, empty slip came out.
// Now every receipt is the same 80 mm slip, its text 70 mm wide (a centimetre less on the left, where the roll's margin cut it), printed from a hidden frame in
// this page: no window or page to go through, and the slip is exactly as long as its text, so it is one copy.
import { escapeHtml } from './safeHtml';

export type ReceiptLine = { label: string; value: string; strong?: boolean };
export type ReceiptSlip = {
  institute: string;
  title?: string;           // «إيصال رقم 57» / «وصل دفعة»
  subtitle?: string;        // the branch
  date?: string;
  sections: ReceiptLine[][]; // each section is separated by a dashed line
  footer?: string[];
};

/** The slip as a printable document: 80 mm paper, the text 70 mm wide against the right edge. */
export function receiptHtml(slip: ReceiptSlip): string {
  const line = (l: ReceiptLine) => `<div class="row${l.strong ? ' strong' : ''}"><span class="k">${escapeHtml(l.label)}</span><span class="v">${escapeHtml(l.value)}</span></div>`;
  const sections = slip.sections.filter(section => section.length).map(section => `<div class="sec">${section.map(line).join('')}</div>`).join('<div class="cut"></div>');
  return `<!DOCTYPE html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${escapeHtml(slip.title || 'إيصال')}</title><style>
@page { size: 80mm auto; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
body { width: 80mm; direction: rtl; color: #000; font-family: Tahoma, Arial, sans-serif; font-size: 11px; line-height: 1.45; }
.slip { width: 70mm; margin: 0 0 0 auto; padding: 2mm 2mm 4mm 0; box-sizing: border-box; }
.head { text-align: center; }
.head .inst { font-size: 13px; font-weight: 800; }
.head .title { font-size: 12px; font-weight: 800; margin-top: 1px; }
.head .muted, .foot { color: #333; font-size: 10px; }
.cut { border-top: 1px dashed #000; margin: 4px 0; }
.row { display: flex; justify-content: space-between; gap: 6px; }
.row .k { white-space: nowrap; }
.row .v { font-weight: 700; text-align: left; word-break: break-word; }
.row.strong { font-weight: 800; font-size: 12px; }
.foot { text-align: center; }
</style></head><body><div class="slip">
<div class="head"><div class="inst">${escapeHtml(slip.institute)}</div>${slip.subtitle ? `<div class="muted">${escapeHtml(slip.subtitle)}</div>` : ''}${slip.title ? `<div class="title">${escapeHtml(slip.title)}</div>` : ''}${slip.date ? `<div class="muted">${escapeHtml(slip.date)}</div>` : ''}</div>
<div class="cut"></div>${sections}${slip.footer?.length ? `<div class="cut"></div><div class="foot">${slip.footer.map(text => `<div>${escapeHtml(text)}</div>`).join('')}</div>` : ''}
</div></body></html>`;
}

/** Prints the slip from a hidden frame in this page — one print, no new window — and removes the frame afterwards. */
export function printReceipt(slip: ReceiptSlip): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) { frame.remove(); return; }
  doc.open();
  doc.write(receiptHtml(slip));
  doc.close();
  let printed = false;
  const go = () => {
    if (printed) return;
    printed = true;
    win.focus();
    win.print();
    // The print dialog blocks until it is closed in most browsers; the frame goes after, never before.
    setTimeout(() => frame.remove(), 1000);
  };
  // Fonts and layout first; a frame with no external resources is ready at once in practice.
  if (doc.readyState === 'complete') setTimeout(go, 50); else frame.onload = go;
  setTimeout(go, 600);
}
