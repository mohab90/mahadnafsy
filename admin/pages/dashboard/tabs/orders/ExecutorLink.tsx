import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MessageSquare } from 'lucide-react';
import { useSiteData } from '../../../../context/SiteDataContext';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { roleLabel } from '../../../../constants/permissions';
import StaffMessageDialog from '../hr-sections/StaffMessageDialog';
import { phoneShown } from '../../../../../shared/phoneDisplay';

/**
 * «المنفذ» on the orders and payments screens (18 Nov 2026): the person behind a payment is a link to their page, a hover card with their month against their own target,
 * and a button that writes to them with the order or payment reference already in the text.
 * Only the administration, the accountants and customer service get the link, the card and the button — the server refuses everyone else (api/routes/hr/staffprofile.js),
 * and for them the name is plain text.
 */
const VIEWER_ROLES = ['admin', 'manager', 'accountant', 'support'];

type Card = {
  id: string; name: string; role: string; phone: string | null; branch: string | null; month: string;
  figures: { metric: { label: string; unit: 'egp' | 'count' }; target: number; actual: number; pct: number | null; extras: { revenue: number; bookings: number; leads: number; converted: number } } | null;
};
const cards = new Map<string, { at: number; card: Card }>();
const CARD_TTL_MS = 60_000;
const fmt = (n: number) => Math.round(n).toLocaleString('ar-EG-u-nu-latn');

export default function ExecutorLink({ staffId, name, reference, notify }: {
  staffId?: string | null;
  name?: string | null;
  /** The order or payment this row is, put at the head of the message. */
  reference: string;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const navigate = useNavigate();
  const { isAdmin, currentStaff } = useSiteData();
  const [card, setCard] = useState<Card | null>(null);
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState(false);
  const timer = useRef<number | null>(null);
  const allowed = isAdmin || VIEWER_ROLES.includes(String(currentStaff?.role || '').toLowerCase());
  if (!name) return <>—</>;
  if (!allowed || !staffId) return <>{name}</>;

  const show = () => {
    if (timer.current) window.clearTimeout(timer.current);
    setOpen(true);
    const hit = cards.get(staffId);
    if (hit && Date.now() - hit.at < CARD_TTL_MS) { setCard(hit.card); return; }
    void mysqlAdmin.adminGet<Card>(`/admin/staff/${encodeURIComponent(staffId)}/executor-card`)
      .then(value => { cards.set(staffId, { at: Date.now(), card: value }); setCard(value); })
      .catch(() => setCard(null));
  };
  const hide = () => { timer.current = window.setTimeout(() => setOpen(false), 150); };
  const figures = card?.figures;
  const value = (n: number) => (figures?.metric.unit === 'egp' ? `${fmt(n)} ج` : fmt(n));

  return (
    <span className="relative inline-block" onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      <button type="button" onClick={() => navigate(`/staff/${staffId}`)} className="font-bold text-indigo-600 hover:underline">{name}</button>
      {open && card && (
        <span role="tooltip" dir="rtl" className="absolute right-1/2 top-full z-30 mt-1 block w-60 translate-x-1/2 rounded-xl border border-gray-200 bg-white p-3 text-right text-[11px] normal-case shadow-xl"
          onMouseEnter={show} onMouseLeave={hide}>
          <span className="block text-sm font-extrabold text-gray-900">{card.name}</span>
          <span className="block text-gray-500">{roleLabel(card.role)}{card.branch ? ` · ${card.branch}` : ''}</span>
          {card.phone && <span dir="ltr" className="mt-1 block text-right tabular-nums text-gray-700">{phoneShown(card.phone)}</span>}
          {figures && (
            <span className="mt-2 block rounded-lg bg-gray-50 p-2">
              <span className="block text-gray-500">{figures.metric.label} ({card.month})</span>
              <span className="block font-black tabular-nums text-gray-800">{value(figures.actual)}{figures.target > 0 ? ` من ${value(figures.target)}` : ''}{figures.pct !== null ? ` · ${figures.pct}٪` : ''}</span>
              <span className="block text-gray-500">مبيعات {fmt(figures.extras.revenue)} ج · حجوزات {fmt(figures.extras.bookings)} · ليدات {fmt(figures.extras.leads)}</span>
            </span>
          )}
          <button type="button" onClick={() => { setOpen(false); setWriting(true); }} className="mt-2 flex w-full items-center justify-center gap-1 rounded-lg bg-indigo-50 py-1.5 font-bold text-indigo-700 hover:bg-indigo-100">
            <MessageSquare size={12} /> رسالة بخصوص {reference}
          </button>
        </span>
      )}
      {writing && (
        <StaffMessageDialog name={name} initialText={`بخصوص ${reference}: `} notify={notify} onClose={() => setWriting(false)}
          send={body => mysqlAdmin.adminPost(`/admin/staff/${encodeURIComponent(staffId)}/order-message`, { body })} />
      )}
    </span>
  );
}
