import { useCallback, useEffect, useState } from 'react';
import { Eye, Loader2, Printer, Search, Send, UserRound } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { EnglishNameSourceBadge } from '../../../../components/EnglishNameSourceBadge';
import { FILTERS, STATE_CLASS, STATE_LABEL, certificatePageUrl, requestNameOf, requestNameProblem, requestable, roundPrintUrl, visibleClients, type RoundCertClient, type RoundCertificates, type StateFilter } from './roundCertificatesModel';
import { phoneShown } from '../../../../../shared/phoneDisplay';

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;

/** One client of the round: who, the state of his certificate and why, and what can be done with it. Everything a button does is the caller's. */
function ClientCertificateRow({ client, picked, canRequest, onToggle, onOpenClient, nameEn, onNameEn }: {
  client: RoundCertClient; picked: boolean; canRequest: boolean; onToggle: () => void; onOpenClient: () => void;
  /** The English name to send with the request, and its setter: asked only for a client picked for a request. */
  nameEn: string; onNameEn: (value: string) => void;
}) {
  const asking = canRequest && picked && client.state === 'ELIGIBLE';
  const problem = asking ? requestNameProblem(nameEn) : '';
  const certificate = client.certificate;
  const button = 'inline-flex min-h-9 items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition';
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2 border-t border-gray-100 px-3 py-3 first:border-t-0">
      {canRequest && (
        <input type="checkbox" className="mt-1 h-4 w-4" checked={picked} disabled={client.state !== 'ELIGIBLE'} onChange={onToggle} aria-label={`اختيار ${client.name} لطلب شهادته`} />
      )}
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex flex-wrap items-center gap-2">
          <span className="break-words text-sm font-bold text-gray-900">{client.name}</span>
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${STATE_CLASS[client.state]}`}>{STATE_LABEL[client.state]}</span>
          {client.requestStatusAr && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-bold text-gray-600">{client.requestStatusAr}</span>}
        </div>
        <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-gray-500">
          {client.clientCode && <span className="font-mono" dir="ltr">{client.clientCode}</span>}
          {client.phone && <span dir="ltr">{phoneShown(client.phone)}</span>}
          <span>حضر {client.attendedLectures.toLocaleString('ar-EG-u-nu-latn')} محاضرة</span>
        </div>
        {client.reason && <p className={`mt-1 text-xs ${client.state === 'ISSUED' ? 'font-bold text-red-600' : 'text-gray-600'}`}>{client.reason}</p>}
        {!asking && client.nameEn && (
          <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-gray-600"><span dir="ltr" className="font-bold">{client.nameEn}</span><EnglishNameSourceBadge source={client.nameEnSource} /></div>
        )}
        {asking && (
          <label className="mt-2 block text-[11px] font-bold text-gray-700">
            الاسم بالإنجليزي (زي ما هيتطبع على الشهادة) *
            <input dir="ltr" value={nameEn} onChange={event => onNameEn(event.target.value)} placeholder="Mohamed Ahmed Ali" data-testid="request-name-en"
              aria-invalid={Boolean(problem)} aria-label={`الاسم بالإنجليزي لـ ${client.name}`}
              className={`mt-1 block w-full max-w-sm rounded-lg border px-2 py-1.5 text-sm font-normal ${problem ? 'border-red-400 bg-red-50' : 'border-gray-300'}`} />
            {problem
              ? <span className="mt-0.5 block text-red-600">{problem}</span>
              : client.nameEnSource === 'auto' && nameEn === client.nameEn && <span className="mt-0.5 block text-violet-700">ده ترجمة تلقائية — راجعه قبل ما تطلب</span>}
          </label>
        )}
      </div>
      <div className="flex basis-full flex-wrap items-center gap-1.5 sm:basis-auto sm:shrink-0">
        {certificate?.ready && (
          <>
            <a href={certificatePageUrl(certificate.code)} target="_blank" rel="noreferrer" className={`${button} border border-gray-200 bg-white text-gray-700 hover:bg-gray-50`}><Eye size={14} /> عرض</a>
            <a href={certificatePageUrl(certificate.code, true)} target="_blank" rel="noreferrer" className={`${button} bg-slate-800 text-white hover:bg-slate-900`}><Printer size={14} /> طباعة</a>
          </>
        )}
        <button type="button" onClick={onOpenClient} className={`${button} border border-gray-200 bg-white text-gray-600 hover:bg-gray-50`}><UserRound size={14} /> ملف العميل</button>
      </div>
    </li>
  );
}

/**
 * The view: the round's certificates as the server counted them, with the filter, the search, the choice for a request and the print of the whole round.
 * No fetching here — the state is the container's, so this is the same on every screen that shows a round.
 */
export function DokkiRoundCertificatesView({ data, filter, onFilter, query, onQuery, picked, onToggle, onTogglePage, onRequest, busy, onOpenClient, names = {}, onName = () => {}, dates = { start: '', end: '' }, onDates = () => {} }: {
  data: RoundCertificates; filter: StateFilter; onFilter: (value: StateFilter) => void; query: string; onQuery: (value: string) => void;
  picked: Set<string>; onToggle: (id: string) => void; onTogglePage: (ids: string[], on: boolean) => void; onRequest: () => void; busy: boolean; onOpenClient: (client: RoundCertClient) => void;
  /** The English names typed for the request (25 Nov 2026), by client. */
  names?: Record<string, string>; onName?: (id: string, value: string) => void;
  /** The days the course ran, printed on the certificates (28 Nov 2026): both are asked before a request goes. */
  dates?: { start: string; end: string }; onDates?: (next: { start: string; end: string }) => void;
}) {
  const lacking = data.clients.filter(client => picked.has(client.subscriberId) && requestNameProblem(requestNameOf(client, names))).length;
  const shown = visibleClients(data.clients, filter, query);
  const shownRequestable = requestable(shown);
  return (
    <div className="space-y-3" dir="rtl">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map(item => (
          <button key={item.key} type="button" onClick={() => onFilter(item.key)} aria-pressed={filter === item.key}
            className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${filter === item.key ? 'border-amber-500 bg-amber-500 text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}>
            {item.label} ({item.count(data.summary).toLocaleString('ar-EG-u-nu-latn')})
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input autoComplete="off" value={query} onChange={event => onQuery(event.target.value)} placeholder="ابحث بالاسم أو التليفون أو كود العميل" aria-label="بحث في عملاء الروند"
            className="w-full rounded-lg border border-gray-200 bg-white py-2 pr-9 pl-3 text-xs outline-none focus:ring-2 focus:ring-amber-200" />
        </div>
        <a href={data.summary.issued ? roundPrintUrl(data.round.id) : undefined} target="_blank" rel="noreferrer" aria-disabled={!data.summary.issued}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold ${data.summary.issued ? 'bg-slate-800 text-white hover:bg-slate-900' : 'pointer-events-none bg-gray-200 text-gray-400'}`}>
          <Printer size={14} /> طباعة شهادات الروند ({data.summary.ready.toLocaleString('ar-EG-u-nu-latn')})
        </a>
      </div>
      {data.summary.issued > data.summary.ready && (
        <p role="status" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">
          {(data.summary.issued - data.summary.ready).toLocaleString('ar-EG-u-nu-latn')} شهادة بياناتها ناقصة (الاسم أو الكورس بالإنجليزي) ومش هتتطبع — كمّلها من ملف العميل ← «بيانات الشهادة».
        </p>
      )}
      {data.canRequest && shownRequestable.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs">
          <label className="flex items-center gap-2 font-bold text-amber-900">
            <input type="checkbox" className="h-4 w-4" checked={shownRequestable.every(client => picked.has(client.subscriberId))} onChange={event => onTogglePage(shownRequestable.map(client => client.subscriberId), event.target.checked)} />
            كل اللي يقدروا يطلبوا ({shownRequestable.length.toLocaleString('ar-EG-u-nu-latn')})
          </label>
          {/* «اكد عليه انه يملي اسماءهم بالانجليزي»: said before anything is sent; the server refuses a request with a name missing, and names them. */}
          <p className="basis-full font-bold text-amber-900" data-testid="english-name-reminder">
            قبل ما تطلب: لازم تكتب اسم كل عميل بالإنجليزي زي ما هيتطبع على الشهادة (اسمين على الأقل) — الخانة بتظهر تحت كل عميل تختاره.
            {lacking > 0 && <span className="mr-1 text-red-700">ناقص اسم {lacking.toLocaleString('ar-EG-u-nu-latn')} عميل.</span>}
          </p>
          <div className="flex basis-full flex-wrap items-end gap-3" data-testid="course-dates">
            <label className="text-[11px] font-bold text-amber-900">بداية الكورس *
              <input type="date" value={dates.start} onChange={event => onDates({ ...dates, start: event.target.value })} className="mt-1 block rounded-lg border border-amber-300 bg-white px-2 py-1.5 text-sm font-normal" />
            </label>
            <label className="text-[11px] font-bold text-amber-900">نهاية الكورس *
              <input type="date" value={dates.end} min={dates.start || undefined} onChange={event => onDates({ ...dates, end: event.target.value })} className="mt-1 block rounded-lg border border-amber-300 bg-white px-2 py-1.5 text-sm font-normal" />
            </label>
            <span className="pb-2 text-[11px] text-amber-800">بتتطبع على الشهادة: «from … to …»</span>
          </div>
          <button type="button" onClick={onRequest} disabled={busy || !picked.size || !dates.start || !dates.end || dates.end < dates.start} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 font-bold text-white disabled:opacity-50">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} طلب الشهادات لخدمة العملاء ({picked.size.toLocaleString('ar-EG-u-nu-latn')})
          </button>
        </div>
      )}
      {shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-gray-200 bg-white py-10 text-center text-sm text-gray-400">{data.clients.length ? 'مفيش عملاء بالفلتر ده.' : 'لسه محدش اتسكّن في الروند ده.'}</p>
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
          {shown.map(client => (
            <ClientCertificateRow key={client.subscriberId} client={client} picked={picked.has(client.subscriberId)} canRequest={data.canRequest}
              onToggle={() => onToggle(client.subscriberId)} onOpenClient={() => onOpenClient(client)}
              nameEn={requestNameOf(client, names)} onNameEn={value => onName(client.subscriberId, value)} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** The round's certificates, read from the server when it is opened (api/routes/dokkiRoundCertificates.js). */
export default function DokkiRoundCertificates({ roundId, notify, onChanged }: { roundId: string; notify: Notify; onChanged?: () => void }) {
  const navigate = useNavigate();
  const [data, setData] = useState<RoundCertificates | null>(null);
  const [failed, setFailed] = useState('');
  const [filter, setFilter] = useState<StateFilter>('all');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  // The course's first and last day: the round's start is offered, the end is the branch's to give.
  const [dates, setDates] = useState({ start: '', end: '' });

  const load = useCallback(async () => {
    try {
      const loaded = await mysqlAdmin.adminGet<RoundCertificates>(`/admin/dokki-rounds/${encodeURIComponent(roundId)}/certificates`);
      setData(loaded);
      setFailed('');
      setDates(current => (current.start ? current : { ...current, start: loaded.round.startDate || '' }));
    } catch (error) { setFailed(error instanceof Error ? error.message : 'تعذر تحميل شهادات الروند'); }
  }, [roundId]);
  useEffect(() => { setData(null); setPicked(new Set()); setFilter('all'); setQuery(''); setNames({}); setDates({ start: '', end: '' }); void load(); }, [load]);

  const toggle = (id: string) => setPicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const togglePage = (ids: string[], on: boolean) => setPicked(prev => { const next = new Set(prev); ids.forEach(id => (on ? next.add(id) : next.delete(id))); return next; });
  const request = async () => {
    if (busy || !picked.size || !data) return;
    const chosen = data.clients.filter(client => picked.has(client.subscriberId));
    const lacking = chosen.filter(client => requestNameProblem(requestNameOf(client, names)));
    if (lacking.length) {
      notify('error', `اكتب الاسم بالإنجليزي لكل عميل قبل الطلب — ناقص: ${lacking.map(client => client.name).join('، ')}`);
      return;
    }
    setBusy(true);
    try {
      await mysqlAdmin.adminPost('/admin/dokki-certificate-requests', {
        roundId, subscriberIds: [...picked], startDate: dates.start, endDate: dates.end, names: Object.fromEntries(chosen.map(client => [client.subscriberId, requestNameOf(client, names).trim()])),
      });
      notify('success', `اتبعت طلب ${picked.size} شهادة لخدمة العملاء`);
      setPicked(new Set());
      setNames({});
      await load();
      onChanged?.();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر إرسال الطلب'); } finally { setBusy(false); }
  };

  if (failed) return <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{failed}</p>;
  if (!data) return <div className="flex justify-center p-8 text-gray-400"><Loader2 className="animate-spin" /></div>;
  return (
    <DokkiRoundCertificatesView data={data} filter={filter} onFilter={setFilter} query={query} onQuery={setQuery} picked={picked}
      onToggle={toggle} onTogglePage={togglePage} onRequest={() => void request()} busy={busy}
      names={names} onName={(id, value) => setNames(prev => ({ ...prev, [id]: value }))} dates={dates} onDates={setDates}
      onOpenClient={client => navigate(`/client/${client.clientCode || client.subscriberId}`)} />
  );
}
