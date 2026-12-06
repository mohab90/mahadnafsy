// A certificate of the warehouse sheet («دولي 26»، «محلي 26») on «الشهادات الخارجية» (29 Nov 2026, the owner: «طبق عليها ما تم تطبيقه علي باقي التاب وخلي العميل علي
// السيستم هو الاسم الاساسي وشيل اي حاجه تانيه اضافيه سيب بس زر ربط بعميل»): the same row as a request's — the client on the system as the name, the same buttons
// that move it (it starts in the warehouse), the last move and the last contact — and «ربط بعميل» for one not yet tied to a client.
import { useEffect, useState } from 'react';
import { Link2, Loader2, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { cairoDay } from '../../../../../shared/cairoDate';
import { Modal } from '../../../../../shared/ui/Modal';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { hasAddress } from './ShippingDialog';
import { LastContactLine, MoveButtons, RowActions, StatusChangeLine, WantedButton } from './CertDeskParts';
import { STATUS_META, type CertStatus, type LastContact, type StatusChange } from './certRequestModel';
import { phoneShown, telHref } from '../../../../../shared/phoneDisplay';

type Person = { id: string; name: string; clientCode: string; phone: string; branch?: string };
export type SheetCert = {
  id: string; sheet: 'INTERNATIONAL' | 'LOCAL'; clientName: string; course: string; certificateType: string; phone: string; address: string;
  status: CertStatus; shippingAddress: string; governorate: string; shippedAt: string | null; deliveredAt: string | null;
  match: 'MATCHED' | 'AMBIGUOUS' | 'LEAD_ONLY' | 'UNMATCHED'; client: Person | null; candidates: Person[];
  lastChange?: StatusChange | null; lastContact?: LastContact | null;
  wanted?: boolean; wantedBy?: string | null;
  /** The line of the sheet; at or under 0 the line is no longer on the sheet (lib/warehouseSheet.js keeps it with what the desk did). */
  sheetRow?: number;
};
type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

export function SheetCertCard({ row, busy, onMove, onLink, onContact, onWhatsApp, onAddress, onWanted, chosen, onToggle, follows }: {
  onWanted: () => void;
  onAddress: () => void; chosen: boolean; onToggle: () => void; /** Not the first of this client's certificates. */ follows: boolean; row: SheetCert; busy: boolean; onMove: (status: CertStatus) => void; onLink: () => void; onContact: () => void; onWhatsApp: () => void;
}) {
  const navigate = useNavigate();
  const client = row.client;
  const meta = STATUS_META[row.status] || STATUS_META.in_warehouse;
  return (
    <div className={`rounded-2xl border text-xs shadow-sm hover:border-amber-200 ${follows ? 'ms-6 ' : ''}${chosen ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'}`} data-testid="sheet-cert-row">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-100 px-3 py-2">
        <input type="checkbox" checked={chosen} onChange={onToggle} aria-label={`تحديد شهادة ${client?.name || row.clientName}`} />
        {follows ? <span className="text-[11px] font-bold text-gray-400">↳ شهادة تانية لنفس العميل</span> : <div className="min-w-0">
          {client ? (
            <button type="button" onClick={() => navigate(`/client/${client.clientCode || client.id}`)} data-testid="cert-client-name"
              className="truncate text-right text-sm font-extrabold text-gray-900 hover:text-primary-700 hover:underline">{client.name}</button>
          ) : (
            <span className="text-sm font-extrabold text-gray-500">{row.clientName}</span>
          )}
          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            {(client?.phone || row.phone) && <a href={telHref(client?.phone || row.phone)} dir="ltr" className="font-bold text-blue-600 hover:underline">{client?.phone || row.phone}</a>}
            {client?.clientCode && <span className="rounded bg-gray-100 px-1.5 font-bold text-gray-500" dir="ltr">{client.clientCode}</span>}
            {!client && <span className="rounded bg-rose-100 px-1.5 font-bold text-rose-700">مش مربوطة بعميل على السيستم</span>}
          </div>
        </div>}
        <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${meta.badge}`}>{meta.label}</span>
        <div className="ms-auto flex items-center gap-1">
          {row.status === 'in_warehouse' && <WantedButton wanted={row.wanted} by={row.wantedBy} busy={busy} onToggle={onWanted} />}
          {!client && (
            <button type="button" onClick={onLink} data-testid="sheet-link-client"
              className="flex items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100"><Link2 size={11} /> ربط بعميل</button>
          )}
          {client && (
            <button type="button" onClick={onLink} data-testid="sheet-relink" title={`الاسم في الشيت: ${row.clientName}`}
              className="flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 text-[11px] font-bold text-gray-500 hover:bg-gray-50"><Link2 size={11} /> تغيير الربط</button>
          )}
          <RowActions phone={client?.phone} onContact={client ? onContact : undefined} onWhatsApp={onWhatsApp} onAddress={onAddress} addressKnown={hasAddress(row)} />
        </div>
      </div>
      <div className="grid gap-3 p-3 md:grid-cols-2 xl:grid-cols-[1.7fr_0.9fr_1.4fr]">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {row.certificateType && <span className="rounded-lg bg-amber-100 px-2 py-0.5 font-extrabold text-amber-800">{row.certificateType}</span>}
            <span className="font-bold text-gray-700">{row.course || '—'}</span>
          </div>
          {row.address && <p className="whitespace-pre-line text-[11px] text-gray-500">{row.address}</p>}
        </div>
        <div className="rounded-xl bg-gray-50 p-2 text-[11px] text-gray-500">من شيت المخزن ({row.sheet === 'INTERNATIONAL' ? 'دولي 26' : 'محلي 26'})</div>
        {row.sheetRow !== undefined && row.sheetRow <= 0 && (
          // A line the warehouse took off its sheet stays here with what the desk did (it may be on its way); it is said, so it is not read as a second copy.
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-2 text-[11px] font-bold text-amber-800">⚠️ الشهادة دي مبقتش في شيت المخزن — راجعوا مع المخزن</div>
        )}
        <div className="space-y-1.5">
          <MoveButtons status={row.status} busy={busy} onMove={onMove} />
          {row.status === 'shipped' && (row.governorate || row.shippingAddress) && (
            <div className="rounded-lg bg-cyan-50 px-2 py-1 text-[11px] text-cyan-900">
              <b>{row.governorate || '—'}</b>{row.shippedAt ? ` — اتبعتت ${cairoDay(row.shippedAt)}` : ''}<span className="block text-cyan-800">{row.shippingAddress}</span>
            </div>
          )}
          <StatusChangeLine kind="sheet" id={row.id} last={row.lastChange} />
        </div>
      </div>
      {client && !follows && <div className="px-3 pb-3"><LastContactLine contact={row.lastContact} /></div>}
    </div>
  );
}

/** «ربط بعميل»: the clients the import thought of first, then a search by name, number or client code. */
export function LinkClientDialog({ row, notify, onClose, onLinked }: { row: SheetCert; notify: NotifyFn; onClose: () => void; onLinked: () => void }) {
  const [q, setQ] = useState(row.phone || row.clientName);
  const [found, setFound] = useState<Person[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState('');
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) { setFound([]); return undefined; }
    const timer = setTimeout(async () => {
      setSearching(true);
      try { setFound((await mysqlAdmin.adminGet<{ clients?: Person[] }>(`/admin/warehouse-certificates/client-search?q=${encodeURIComponent(text)}`)).clients || []); }
      catch { setFound([]); } finally { setSearching(false); }
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);
  const pick = async (person: Person | null) => {
    setSaving(person?.id || 'none');
    try {
      await mysqlAdmin.adminPatch(`/admin/warehouse-certificates/${encodeURIComponent(row.id)}/link`, { subscriberId: person?.id || null });
      notify('success', person ? `اتربطت بـ ${person.name}` : 'اتشال الربط');
      onLinked();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر الربط'); }
    finally { setSaving(''); }
  };
  const list = [...row.candidates.filter(person => person.name), ...found.filter(person => !row.candidates.some(c => c.id === person.id))];
  return (
    <Modal open onClose={onClose} size="md" tone="indigo" icon={<Link2 size={16} />} title="ربط بعميل على السيستم" subtitle={`${row.clientName}${row.phone ? ` — ${row.phone}` : ''}`}>
      <div className="space-y-3">
        {row.client && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <span>مربوطة دلوقتي بـ <b>{row.client.name}</b> <span dir="ltr">{row.client.phone}</span></span>
            <button type="button" disabled={Boolean(saving)} onClick={() => void pick(null)} data-testid="sheet-unlink" className="rounded-lg border border-rose-300 px-2 py-1 font-bold text-rose-700 hover:bg-rose-50">شيل الربط</button>
          </div>
        )}
        <label className="relative block">
          <Search size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={q} onChange={event => setQ(event.target.value)} placeholder="اسم، رقم، كود عميل" autoFocus
            className="w-full rounded-xl border border-gray-200 py-2 pl-2 pr-8 text-sm focus:border-indigo-500 focus:outline-none" />
        </label>
        {searching && <Loader2 size={16} className="mx-auto animate-spin text-gray-400" />}
        <ul className="max-h-72 space-y-1 overflow-y-auto">
          {list.map(person => (
            <li key={person.id}>
              <button type="button" disabled={Boolean(saving)} onClick={() => void pick(person)}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-gray-100 px-3 py-2 text-right text-sm hover:border-indigo-300 hover:bg-indigo-50 disabled:opacity-50">
                <span><b>{person.name}</b>{person.clientCode && <span className="mr-1 text-xs text-gray-400">#{person.clientCode}</span>}</span>
                <span className="text-xs text-gray-500" dir="ltr">{phoneShown(person.phone)}</span>
              </button>
            </li>
          ))}
          {!searching && list.length === 0 && <li className="py-4 text-center text-xs text-gray-400">مفيش عملاء مطابقين — جرّب الرقم أو جزء من الاسم</li>}
        </ul>
      </div>
    </Modal>
  );
}
