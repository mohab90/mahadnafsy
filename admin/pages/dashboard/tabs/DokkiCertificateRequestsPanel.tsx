import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { cairoDateOnly } from '../../../../shared/cairoDate';

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;
type RoundClient = { subscriberId: string; name: string; phone: string; paid: number; price: number; left: number; share: number; eligible: boolean; requestStatus: string | null };
type Request = {
  id: string; roundCode: string | null; courseTitle: string; status: 'RECEIVED' | 'PRINTED' | 'SHIPPED' | 'DELIVERED'; statusAr: string; requestedBy: string | null; requestedAt: string;
  printedAt: string | null; printedBy: string | null; shippedAt: string | null; shippedBy: string | null; deliveredAt: string | null; deliveredBy: string | null;
  clients: { subscriberId: string; name: string; clientCode: string | null; paid: number; price: number }[];
};
export type DokkiRoundOption = { id: string; code: string; courseTitle?: string };

const NEXT: Record<string, { to: string; label: string } | undefined> = {
  RECEIVED: { to: 'PRINTED', label: 'اتطبعت' }, PRINTED: { to: 'SHIPPED', label: 'اتشحنت للفرع' }, SHIPPED: { to: 'DELIVERED', label: 'اتسلمت في الفرع' },
};
const day = (value: string | null) => (value ? cairoDateOnly(value) : '');
const money = (value: number) => value.toLocaleString('ar-EG-u-nu-latn');

/**
 * «شهادات المعهد للدقي» (15 Nov 2026). mode 'branch': the Dokki desk picks a round and the clients who paid 80% of the course (the others are shown with what is left) and sends
 * one request; it also sees the status of its requests. mode 'service': customer service sees these requests and moves each one step: received, printed, shipped, delivered.
 * (api/routes/dokkiCertificateRequests.js: the server checks the 80% and who may do what.)
 */
export default function DokkiCertificateRequestsPanel({ notify, mode, rounds = [] }: { notify: Notify; mode: 'branch' | 'service'; rounds?: DokkiRoundOption[] }) {
  const [requests, setRequests] = useState<Request[]>([]);
  const [roundId, setRoundId] = useState('');
  const [clients, setClients] = useState<RoundClient[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const loadRequests = useCallback(async () => {
    try { setRequests(await mysqlAdmin.adminGet<Request[]>('/admin/dokki-certificate-requests')); } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحميل الطلبات'); }
  }, [notify]);
  useEffect(() => { void loadRequests(); }, [loadRequests]);

  useEffect(() => {
    if (mode !== 'branch' || !roundId) { setClients([]); return undefined; }
    let alive = true;
    mysqlAdmin.adminGet<{ clients: RoundClient[] }>(`/admin/dokki-certificate-requests/round-clients?roundId=${encodeURIComponent(roundId)}`)
      .then(answer => { if (alive) { setClients(answer.clients); setPicked(new Set()); } }, error => notify('error', error instanceof Error ? error.message : 'تعذر تحميل عملاء الروند'));
    return () => { alive = false; };
  }, [mode, roundId, notify]);

  const toggle = (id: string) => setPicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const submit = async () => {
    if (busy || !picked.size) return;
    setBusy(true);
    try {
      await mysqlAdmin.adminPost('/admin/dokki-certificate-requests', { roundId, subscriberIds: [...picked] });
      notify('success', `اتبعت طلب ${picked.size} شهادة لخدمة العملاء`);
      setPicked(new Set());
      await loadRequests();
      setRoundId('');
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر إرسال الطلب'); } finally { setBusy(false); }
  };
  const move = async (request: Request) => {
    const next = NEXT[request.status];
    if (!next || busy) return;
    setBusy(true);
    try { await mysqlAdmin.adminPatch(`/admin/dokki-certificate-requests/${encodeURIComponent(request.id)}/status`, { status: next.to }); await loadRequests(); } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحديث الطلب'); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4" dir="rtl">
      {mode === 'branch' && (
        <section className="rounded-2xl border border-gray-200 p-4 space-y-3">
          <h3 className="font-bold text-gray-900">طلب شهادات المعهد لعملاء روند</h3>
          <select value={roundId} onChange={event => setRoundId(event.target.value)} className="rounded-xl border border-gray-300 px-3 py-2 text-sm">
            <option value="">— اختار الروند —</option>
            {rounds.map(round => <option key={round.id} value={round.id}>{round.code}{round.courseTitle ? ` — ${round.courseTitle}` : ''}</option>)}
          </select>
          {roundId && (
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead><tr className="text-gray-500 text-right"><th className="p-2 w-8"></th><th className="p-2">العميل</th><th className="p-2">دفع</th><th className="p-2">السعر المتفق</th><th className="p-2">الباقي</th><th className="p-2">حالة الطلب</th></tr></thead>
                <tbody>
                  {clients.map(client => (
                    <tr key={client.subscriberId} className={client.eligible && !client.requestStatus ? '' : 'text-gray-400'}>
                      <td className="p-2"><input type="checkbox" disabled={!client.eligible || Boolean(client.requestStatus)} checked={picked.has(client.subscriberId)} onChange={() => toggle(client.subscriberId)} /></td>
                      <td className="p-2 font-bold">{client.name}</td>
                      <td className="p-2">{money(client.paid)} ({Math.round(client.share * 100)}%)</td>
                      <td className="p-2">{money(client.price)}</td>
                      <td className="p-2">{client.eligible ? '—' : `${money(client.left)} — لازم 80% على الأقل`}</td>
                      <td className="p-2">{client.requestStatus ? 'اتطلبت' : ''}</td>
                    </tr>
                  ))}
                  {!clients.length && <tr><td colSpan={6} className="p-3 text-center text-gray-400">مفيش عملاء في الروند ده</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          <button type="button" onClick={() => void submit()} disabled={busy || !picked.size} className="rounded-xl bg-amber-500 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">إرسال الطلب لخدمة العملاء ({picked.size})</button>
        </section>
      )}
      <section className="space-y-3">
        <h3 className="font-bold text-gray-900">{mode === 'service' ? 'طلبات فرع الدقي' : 'حالة طلباتنا'}</h3>
        {requests.map(request => (
          <div key={request.id} className="rounded-2xl border border-gray-200 p-3 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-gray-900">روند {request.roundCode} — {request.courseTitle} — {request.clients.length} شهادة</div>
              <span className="rounded-full bg-amber-50 px-2 py-1 font-bold text-amber-700">{request.statusAr}</span>
            </div>
            <div className="text-gray-500">اتطلبت {day(request.requestedAt)} بواسطة {request.requestedBy || '—'}
              {request.printedAt && <> — اتطبعت {day(request.printedAt)} ({request.printedBy})</>}
              {request.shippedAt && <> — اتشحنت {day(request.shippedAt)} ({request.shippedBy})</>}
              {request.deliveredAt && <> — اتسلمت {day(request.deliveredAt)} ({request.deliveredBy})</>}</div>
            <div className="text-gray-700">{request.clients.map(client => client.name).join('، ')}</div>
            {mode === 'service' && NEXT[request.status] && (
              <button type="button" disabled={busy} onClick={() => void move(request)} className="rounded-lg bg-slate-700 px-3 py-1.5 font-bold text-white disabled:opacity-50">{NEXT[request.status]?.label}</button>
            )}
          </div>
        ))}
        {!requests.length && <p className="text-xs text-gray-400">مفيش طلبات لسه.</p>}
      </section>
    </div>
  );
}
