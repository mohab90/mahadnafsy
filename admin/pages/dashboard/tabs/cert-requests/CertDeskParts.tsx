// The parts every certificate row of «الشهادات الخارجية» carries (29 Nov 2026) — a request of the desk and a certificate of the warehouse sheet alike: the five buttons
// that move it (each press kept with who and when), the last move with the whole list on demand, the last contact with the client, and the row's actions
// (تعديل، تواصل، واتساب، دفع).
import { useEffect, useState } from 'react';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { CreditCard, History, MapPin, MessageCircle, MessageSquareText, PackageSearch, Pencil } from 'lucide-react';
import { cairoDateTime } from '../../../../../shared/cairoDate';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { waLink } from '../../../../../shared/links/whatsappLink';
import { MOVE_BUTTONS, STATUS_META, type CertStatus, type LastContact, type StatusChange } from './certRequestModel';

const TONE: Record<string, { on: string; off: string }> = {
  purple: { on: 'border-purple-400 bg-purple-100 text-purple-800', off: 'border-purple-200 text-purple-700 hover:bg-purple-50' },
  slate: { on: 'border-slate-400 bg-slate-200 text-slate-800', off: 'border-slate-300 text-slate-700 hover:bg-slate-100' },
  cyan: { on: 'border-cyan-400 bg-cyan-100 text-cyan-800', off: 'border-cyan-300 text-cyan-700 hover:bg-cyan-50' },
  emerald: { on: 'border-emerald-400 bg-emerald-100 text-emerald-800', off: 'border-emerald-300 text-emerald-700 hover:bg-emerald-50' },
  rose: { on: 'border-rose-400 bg-rose-100 text-rose-700', off: 'border-rose-300 text-rose-700 hover:bg-rose-50' },
};

const labelOf = (status: string) => STATUS_META[status as CertStatus]?.label || status;

/**
 * في الجهة / في المخزن / في الشحن / العميل استلم / مرتجع: the one it is in is lit and not pressable. A press asks first (7 Dec 2026 live test: «أزرار حالة بضغطة»),
 * and for a quarter of a minute after the move «تراجع» takes it back to where it was.
 */
export function MoveButtons({ status, busy, onMove }: { status: string; busy: boolean; onMove: (status: CertStatus) => void }) {
  const [asked, setAsked] = useState<{ from: string; to: string } | null>(null);
  const [undo, setUndo] = useState<{ from: string; to: string } | null>(null);
  useEffect(() => {
    if (!asked || status !== asked.to) return;
    setUndo(asked); setAsked(null);
  }, [asked, status]);
  useEffect(() => {
    if (!undo) return;
    if (status !== undo.to) { setUndo(null); return; }
    const timer = window.setTimeout(() => setUndo(null), 15_000);
    return () => window.clearTimeout(timer);
  }, [undo, status]);
  const press = async (to: CertStatus) => {
    if (!await confirmDialog({ message: `تنقلها من «${labelOf(status)}» لـ«${labelOf(to)}»؟`, confirmLabel: 'انقل' })) return;
    setAsked({ from: status, to });
    onMove(to);
  };
  return (
    <div className="flex flex-wrap gap-1" data-testid="cert-move-buttons">
      {MOVE_BUTTONS.map(button => {
        const on = status === button.status;
        return (
          <button key={button.status} type="button" disabled={busy || on} onClick={() => void press(button.status)} aria-pressed={on} data-testid={`cert-move-${button.status}`}
            className={`rounded-lg border px-2 py-1 text-[11px] font-bold transition disabled:cursor-default ${on ? TONE[button.tone].on : `${TONE[button.tone].off} disabled:opacity-50`}`}>
            {button.label}
          </button>
        );
      })}
      {undo && MOVE_BUTTONS.some(button => button.status === undo.from) && (
        <button type="button" disabled={busy} onClick={() => { setUndo(null); onMove(undo.from as CertStatus); }} data-testid="cert-move-undo"
          className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-[11px] font-bold text-gray-700 hover:bg-gray-100">↩ تراجع لـ«{labelOf(undo.from)}»</button>
      )}
    </div>
  );
}

/** «آخر تغيير: في المخزن — نشوى، 29/11 21:30», and the whole list on a click (GET /admin/certificate-status-history). */
export function StatusChangeLine({ kind, id, last, labelFor = labelOf }: { labelFor?: (status: string) => string; kind: 'request' | 'sheet' | 'extra'; id: string; last?: StatusChange | null }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<StatusChange[] | null>(null);
  if (!last) return <p className="text-[10px] text-gray-400">مفيش تغيير حالة متسجّل لسه</p>;
  const toggle = async () => {
    setOpen(value => !value);
    if (list) return;
    try { setList((await mysqlAdmin.adminGet<{ changes: StatusChange[] }>(`/admin/certificate-status-history?kind=${kind}&id=${encodeURIComponent(id)}`)).changes); }
    catch { setList([]); }
  };
  return (
    <div className="text-[10px] text-gray-500" data-testid="cert-last-change">
      <button type="button" onClick={() => void toggle()} className="flex items-center gap-1 hover:text-gray-800" title="سجل تغييرات الحالة">
        <History size={11} /> <b className="text-gray-700">{labelFor(last.status)}</b> — {last.by || 'غير معروف'}، {cairoDateTime(last.at)}
      </button>
      {open && (
        <ul className="mt-1 space-y-0.5 rounded-lg bg-gray-50 p-1.5">
          {list === null ? <li>جاري التحميل…</li> : list.map((change, index) => (
            <li key={index}>{change.from ? `${labelFor(change.from)} ← ` : ''}<b>{labelFor(change.status)}</b> — {change.by || 'غير معروف'}، {cairoDateTime(change.at)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** «ملاحظات التواصل في صف العميل»: the last contact the team logged with the client. */
export function LastContactLine({ contact }: { contact?: LastContact | null }) {
  if (!contact) return <p className="text-[11px] text-gray-400">مفيش تواصل متسجّل مع العميل</p>;
  return (
    <p className="rounded-lg bg-sky-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-sky-900" data-testid="cert-last-contact">
      <MessageSquareText size={11} className="ml-1 inline" />
      <b>آخر تواصل ({cairoDateTime(contact.at)}{contact.by ? ` — ${contact.by}` : ''}):</b> {[contact.outcome, contact.notes].filter(Boolean).join(' — ')}
    </p>
  );
}

/** «مطلوبة للشحن»: red when marked, on a certificate that is in the warehouse. */
export function WantedButton({ wanted, by, busy, onToggle }: { wanted?: boolean; by?: string | null; busy: boolean; onToggle: () => void }) {
  return (
    <button type="button" disabled={busy} onClick={onToggle} aria-pressed={Boolean(wanted)} data-testid="cert-wanted" title={wanted ? `مطلوبة للشحن${by ? ` — ${by}` : ''}. اضغط لإلغاء الطلب` : 'اطلبها من المخزن للشحن'}
      className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition disabled:opacity-50 ${wanted ? 'border-red-600 bg-red-600 text-white hover:bg-red-700' : 'border-gray-300 text-gray-500 hover:border-red-300 hover:text-red-600'}`}>
      <PackageSearch size={12} /> {wanted ? 'مطلوبة للشحن' : 'اطلبها للشحن'}
    </button>
  );
}

/** تعديل (the managers') · تواصل · واتساب · دفع — «تواصل» and «دفع» open in this page. */
export function RowActions({ phone, onEdit, onContact, onWhatsApp, onPay, payLabel, onAddress, addressKnown }: {
  onAddress?: () => void; addressKnown?: boolean; phone?: string | null; onEdit?: () => void; onContact?: () => void; onWhatsApp?: () => void; onPay?: () => void; payLabel?: string;
}) {
  const button = 'flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold transition';
  const whatsapp = phone ? waLink(phone) : '';
  return (
    <div className="flex flex-wrap items-center gap-1" data-testid="cert-row-actions">
      {onEdit && <button type="button" onClick={onEdit} className={`${button} border-indigo-200 text-indigo-700 hover:bg-indigo-50`}><Pencil size={11} /> تعديل</button>}
      {onContact && <button type="button" onClick={onContact} data-testid="cert-contact" className={`${button} border-sky-200 text-sky-700 hover:bg-sky-50`}><MessageSquareText size={11} /> تواصل</button>}
      {whatsapp && <a href={whatsapp} target="_blank" rel="noreferrer" onClick={onWhatsApp} data-testid="cert-whatsapp" className={`${button} border-green-200 text-green-700 hover:bg-green-50`}><MessageCircle size={11} /> واتساب</a>}
      {onAddress && <button type="button" onClick={onAddress} data-testid="cert-address" className={`${button} ${addressKnown ? 'border-cyan-300 bg-cyan-50 text-cyan-800' : 'border-gray-300 text-gray-600'} hover:bg-cyan-100`}><MapPin size={11} /> {addressKnown ? 'العنوان ✓' : 'العنوان والمحافظة'}</button>}
      {onPay && <button type="button" onClick={onPay} data-testid="cert-pay" className={`${button} border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700`}><CreditCard size={11} /> {payLabel || 'دفع'}</button>}
    </div>
  );
}
