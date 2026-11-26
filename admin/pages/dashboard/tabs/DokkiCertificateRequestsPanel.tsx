import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { cairoDateOnly } from '../../../../shared/cairoDate';
import DokkiRoundCertificates from './daqqi/DokkiRoundCertificates';

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;
type RoundOption = { id: string; code: string; status: string; courseTitle: string; clients: number };
type Request = {
  id: string; roundId: string; roundCode: string | null; courseTitle: string; status: 'RECEIVED' | 'PRINTED' | 'SHIPPED' | 'DELIVERED'; statusAr: string; requestedBy: string | null; requestedAt: string;
  printedAt: string | null; printedBy: string | null; shippedAt: string | null; shippedBy: string | null; deliveredAt: string | null; deliveredBy: string | null;
  clients: { subscriberId: string; name: string; clientCode: string | null; paid: number; price: number }[];
};

const NEXT: Record<string, { to: string; label: string } | undefined> = {
  RECEIVED: { to: 'PRINTED', label: 'اتطبعت' }, PRINTED: { to: 'SHIPPED', label: 'اتشحنت للفرع' }, SHIPPED: { to: 'DELIVERED', label: 'اتسلمت في الفرع' },
};
const day = (value: string | null) => (value ? cairoDateOnly(value) : '');

/**
 * «شهادات المعهد للدقي»: pick a round and see EVERY client of it with the state of his certificate (issued, requested, eligible, not yet and why), view and print
 * each one or the whole round (23 Nov 2026, the owner). Under it, the branch's requests to customer service and where each one stands.
 * mode 'branch': the Dokki desk also asks for the certificates of those who paid 80%; mode 'service': customer service moves each request one step.
 * (api/routes/dokkiRoundCertificates.js and dokkiCertificateRequests.js: the server decides who may read, print, ask and move.)
 */
export default function DokkiCertificateRequestsPanel({ notify, mode }: { notify: Notify; mode: 'branch' | 'service' }) {
  const [requests, setRequests] = useState<Request[]>([]);
  const [rounds, setRounds] = useState<RoundOption[]>([]);
  const [roundId, setRoundId] = useState('');
  const [busy, setBusy] = useState(false);

  const loadRequests = useCallback(async () => {
    try { setRequests(await mysqlAdmin.adminGet<Request[]>(`/admin/dokki-certificate-requests${roundId ? `?roundId=${encodeURIComponent(roundId)}` : ''}`)); } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحميل الطلبات'); }
  }, [notify, roundId]);
  useEffect(() => { void loadRequests(); }, [loadRequests]);
  useEffect(() => {
    if (mode !== 'branch') return;
    mysqlAdmin.adminGet<{ rounds: RoundOption[] }>('/admin/dokki-rounds/certificates').then(answer => setRounds(answer.rounds), error => notify('error', error instanceof Error ? error.message : 'تعذر تحميل الرواندات'));
  }, [notify, mode]);

  const move = async (request: Request) => {
    const next = NEXT[request.status];
    if (!next || busy) return;
    setBusy(true);
    try { await mysqlAdmin.adminPatch(`/admin/dokki-certificate-requests/${encodeURIComponent(request.id)}/status`, { status: next.to }); await loadRequests(); } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحديث الطلب'); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4" dir="rtl">
      {/* The branch picks a round to ask for its clients' certificates; the desk sees them in «شهادات المعهد للدقي»'s list above this (25 Nov 2026). */}
      {mode === 'branch' && <section className="space-y-3 rounded-2xl border border-gray-200 p-4">
        <h3 className="font-bold text-gray-900">شهادات عملاء الروند</h3>
        <select value={roundId} onChange={event => setRoundId(event.target.value)} aria-label="الروند" className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm sm:w-auto sm:min-w-[320px]">
          <option value="">— اختار الروند —</option>
          {rounds.map(round => <option key={round.id} value={round.id}>{round.code}{round.courseTitle ? ` — ${round.courseTitle}` : ''} ({round.clients.toLocaleString('ar-EG-u-nu-latn')} عميل)</option>)}
        </select>
        {roundId ? <DokkiRoundCertificates roundId={roundId} notify={notify} onChanged={() => void loadRequests()} /> : <p className="text-xs text-gray-400">اختار روند عشان تشوف شهادة كل عميل فيه وتطبعها.</p>}
      </section>}
      <section className="space-y-3">
        <h3 className="font-bold text-gray-900">{mode === 'service' ? 'طلبات فرع الدقي' : 'حالة طلباتنا'}{roundId ? ' — الروند المختار' : ''}</h3>
        {requests.map(request => (
          <div key={request.id} className="space-y-2 rounded-2xl border border-gray-200 p-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-gray-900">روند {request.roundCode} — {request.courseTitle} — {request.clients.length} شهادة</div>
              <span className="rounded-full bg-amber-50 px-2 py-1 font-bold text-amber-700">{request.statusAr}</span>
            </div>
            <div className="text-gray-500">اتطلبت {day(request.requestedAt)} بواسطة {request.requestedBy || '—'}
              {request.printedAt && <> — اتطبعت {day(request.printedAt)} ({request.printedBy})</>}
              {request.shippedAt && <> — اتشحنت {day(request.shippedAt)} ({request.shippedBy})</>}
              {request.deliveredAt && <> — اتسلمت {day(request.deliveredAt)} ({request.deliveredBy})</>}</div>
            <div className="break-words text-gray-700">{request.clients.map(client => client.name).join('، ')}</div>
            {mode === 'service' && NEXT[request.status] && (
              <button type="button" disabled={busy} onClick={() => void move(request)} className="min-h-9 rounded-lg bg-slate-700 px-3 py-1.5 font-bold text-white disabled:opacity-50">{NEXT[request.status]?.label}</button>
            )}
          </div>
        ))}
        {!requests.length && <p className="text-xs text-gray-400">مفيش طلبات لسه.</p>}
        {requests.length >= 300 && <p className="text-xs text-amber-700">بنعرض أحدث 300 طلب — اختار روند عشان تشوف طلباته كلها.</p>}
      </section>
    </div>
  );
}
