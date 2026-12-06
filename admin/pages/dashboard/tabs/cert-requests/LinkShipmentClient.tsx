// «ربط بالعميل» (3 Dec 2026): a row brought from the old shipping sheet that no client was found for — the desk searches by name, phone or code and ties it.
import { useEffect, useState } from 'react';
import { Link2, Loader2, X } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { phoneShown } from '../../../../../shared/phoneDisplay';

type Client = { id: string; clientCode: string; name: string; phone: string };

export default function LinkShipmentClient({ shipmentId, guess, onLinked, onError }: { shipmentId: string; guess: string; onLinked: () => void; onError: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState(guess);
  const [found, setFound] = useState<Client[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || term.trim().length < 2) { setFound([]); return; }
    const timer = setTimeout(() => {
      mysqlAdmin.adminGet<Client[]>(`/admin/imported-shipments/clients?q=${encodeURIComponent(term.trim())}`).then(setFound).catch(() => setFound([]));
    }, 300);
    return () => clearTimeout(timer);
  }, [open, term]);

  const link = async (client: Client) => {
    setBusy(true);
    try { await mysqlAdmin.adminPatch(`/admin/imported-shipments/${encodeURIComponent(shipmentId)}`, { subscriberId: client.id }); setOpen(false); onLinked(); }
    catch (error) { onError(error instanceof Error ? error.message : 'تعذر الربط'); }
    finally { setBusy(false); }
  };

  if (!open) return (
    <button type="button" onClick={() => setOpen(true)} data-testid="link-shipment-client"
      className="flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100"><Link2 size={12} /> ربط بالعميل</button>
  );
  return (
    <div className="w-64 space-y-1 rounded-lg border border-amber-200 bg-white p-2 shadow-sm">
      <div className="flex items-center gap-1">
        <input autoFocus value={term} onChange={event => setTerm(event.target.value)} placeholder="اسم أو موبايل أو كود"
          className="w-full rounded border border-gray-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-amber-400" />
        <button type="button" onClick={() => setOpen(false)} aria-label="إغلاق" className="text-gray-400 hover:text-gray-700"><X size={14} /></button>
      </div>
      {busy && <Loader2 size={14} className="mx-auto animate-spin text-gray-400" />}
      <ul className="max-h-48 overflow-y-auto text-xs">
        {found.map(client => (
          <li key={client.id}>
            <button type="button" disabled={busy} onClick={() => void link(client)} className="w-full rounded px-1 py-1 text-right hover:bg-amber-50">
              <span className="font-bold">{client.name}</span> <span className="text-gray-500">{client.clientCode}</span> <span dir="ltr" className="text-gray-400">{phoneShown(client.phone)}</span>
            </button>
          </li>
        ))}
        {term.trim().length >= 2 && !found.length && <li className="py-1 text-center text-gray-400">مفيش عميل بالبحث ده</li>}
      </ul>
    </div>
  );
}
