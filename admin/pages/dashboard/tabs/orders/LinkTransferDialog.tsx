import { useEffect, useMemo, useRef, useState } from 'react';
import { Link2 } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import { cairoDateOnly, cairoDay } from '../../../../../shared/cairoDate';
import { isCashBox } from '../../../../../shared/paymentMethods';
import { transferMatch } from '../../../../../shared/transferSheet';
import { useFreeTransfers } from './IncomingTransfers';
import { OperationNumberNote } from '../../../../components/payment-modal/OperationNumberNote';
import { usePaymentBoxes } from '../../../../lib/paymentMethods';
import { useStaticData } from '../../../../context/siteDataSlices';

type NewTransfer = { amount: number; currency: string; method: string; reference: string; receivedOn: string; senderName?: string; senderPhone?: string; note?: string };
/** One transfer on the ledger, several (with one typed in beside them if wanted), or just the one typed in. The server ties them all or none (api/lib/incomingTransfers.js). */
export type TransferLink =
  | { transferId: string }
  | ({ transferIds: string[] } & Partial<NewTransfer>)
  | NewTransfer;

const money = (n: number) => Number(n).toLocaleString('ar-EG-u-nu-latn');

type LedgerTransfer = {
  parentTransferId?: string | null; originalAmount?: number | null;
  id: string; amount: number; currency: string; method: string; reference: string | null;
  senderName: string | null; senderPhone: string | null; note: string | null; receivedOn: string; createdAt: string;
};

/**
 * «ربطه بتحويل» — the transfer that brought this money: one the manager has
 * already put on the ledger, or the one they are looking at in the wallet now
 * (recorded as it is linked). The server refuses a transfer that already
 * confirmed another payment, and an operation number used twice on one box.
 *
 * «التحويل ب 11600» (12 Nov 2026): one payment may need several transfers, so
 * the ledger rows are ticked, not picked. The running line says how much of the
 * payment they cover; «ربط واعتماد» waits until they cover it (the server
 * refuses a payment they do not cover), and what a transfer holds beyond it is
 * split off as a free transfer.
 */
export function LinkTransferDialog({ title, customerName, amount, currency, method, reference, date, busy, onConfirm, onClose }: {
  title: string; customerName?: string | null; amount: number; currency: string; method?: string | null; reference?: string | null; date?: string | null;
  busy: boolean; onConfirm: (link: TransferLink | null) => void; onClose: () => void;
}) {
  const { content } = useStaticData();
  const boxes = usePaymentBoxes(content['finance.payment_methods']);
  const [mode, setMode] = useState<'new' | 'ledger'>('new');
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState({
    amount: String(amount || ''), currency: currency || 'EGP', method: method || '', reference: reference || '',
    receivedOn: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : cairoDateOnly(), senderName: '', senderPhone: '', note: '',
  });

  // The free transfers are the server's, the likeliest for this payment first (useFreeTransfers): it held the newest 3,000 (18 Nov 2026).
  const free = useFreeTransfers({ amount, reference, method, date }, query);
  const ledger = free.rows as LedgerTransfer[];
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (opened || !free.loaded) return;
    setOpened(true);
    if (free.total) setMode('ledger');
    // The payment's own operation number on the ledger is the one.
    const typed = String(reference || '').replace(/\s+/g, '');
    const same = typed ? ledger.find(transfer => transfer.reference === typed) : undefined;
    if (same) setPicked([same.id]);
  }, [opened, free.loaded, free.total, ledger, reference]);

  // The likeliest first — its operation number, the amount, the customer the
  // accounts sheet names, the box, the day — among what the server offers for the search.
  const sorted = useMemo(() => {
    const payment = { amount, currency, method, reference, customerName, date };
    return ledger
      .map(transfer => ({ transfer, ...transferMatch(payment, transfer) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 100);
  }, [ledger, amount, currency, method, reference, customerName, date]);
  const cash = isCashBox(method);
  const draftReady = Number(draft.amount) > 0 && !!draft.method.trim();
  // The typed-in transfer counts only while its tab is open; the ticked ones always do.
  const useDraft = mode === 'new' && draftReady;
  // A ticked transfer stays chosen when a later search no longer lists it.
  const seenRows = useRef(new Map<string, LedgerTransfer>());
  for (const transfer of ledger) seenRows.current.set(transfer.id, transfer);
  const chosenRows = picked.map(id => seenRows.current.get(id)).filter((row): row is LedgerTransfer => Boolean(row));
  const otherCurrency = chosenRows.find(transfer => transfer.currency !== currency) || (useDraft && draft.currency !== currency ? draft : null);
  const cents = (value: number) => Math.round(Number(value) * 100);
  const chosenCents = chosenRows.reduce((sum, transfer) => sum + cents(transfer.amount), 0) + (useDraft ? cents(Number(draft.amount)) : 0);
  const restCents = cents(amount) - chosenCents;
  const covered = !otherCurrency && chosenCents > 0 && restCents <= 1;
  const ready = covered && (mode === 'ledger' || draftReady);
  const toggle = (id: string) => setPicked(list => (list.includes(id) ? list.filter(item => item !== id) : [...list, id]));

  return (
    <Modal open onClose={onClose} size="sm" title="ربط بتحويل واعتماد" icon={<Link2 size={16} />} subtitle={title}>
      <div className="space-y-3 text-sm">
        <div className="flex gap-1 rounded-xl bg-gray-100 p-1 text-xs font-bold">
          {([['ledger', `تحويل متسجل (${free.total.toLocaleString('ar-EG-u-nu-latn')})`], ['new', 'تحويل وصل دلوقتي']] as const).map(([key, label]) => (
            <button key={key} type="button" onClick={() => setMode(key)}
              className={`flex-1 rounded-lg px-3 py-1.5 transition ${mode === key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'}`}>{label}</button>
          ))}
        </div>

        {mode === 'ledger' ? (
          ledger.length === 0 && !query ? (
            <p className="rounded-xl bg-gray-50 py-6 text-center text-xs text-gray-400">مفيش تحويلات متسجلة لسه — سجّل اللي وصل من «تحويل وصل دلوقتي».</p>
          ) : (
            <div className="space-y-1.5">
            <input autoComplete="off" value={query} onChange={e => setQuery(e.target.value)} placeholder="بحث برقم العملية أو المحوِّل أو الاسم أو المبلغ…"
              className="w-full rounded-xl border border-gray-200 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-violet-200" />
            <div className="max-h-64 space-y-1.5 overflow-y-auto">
              {sorted.length === 0 && <p className="py-4 text-center text-xs text-gray-400">مفيش تحويل بالبحث ده</p>}
              {sorted.map(({ transfer, reasons }) => (
                <label key={transfer.id}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 transition ${picked.includes(transfer.id) ? 'border-violet-500 bg-violet-50' : 'border-gray-200 hover:border-violet-300'}`}>
                  <input type="checkbox" checked={picked.includes(transfer.id)} onChange={() => toggle(transfer.id)} className="accent-violet-600" />
                  <div className="min-w-0 flex-1">
                    <div className="font-bold text-gray-800">{Number(transfer.amount).toLocaleString('ar-EG-u-nu-latn')} {transfer.currency} · {transfer.method}
                      {transfer.parentTransferId && Number(transfer.originalAmount) > Number(transfer.amount) && (
                        <span className="mr-1 rounded-full bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold text-orange-700">باقي من تحويل {Number(transfer.originalAmount).toLocaleString('ar-EG-u-nu-latn')}</span>
                      )}
                    </div>
                    <div className="truncate text-[11px] text-gray-500" dir="ltr">#{transfer.reference || '—'} · {cairoDay(transfer.receivedOn)}{transfer.senderName || transfer.senderPhone ? ` · ${transfer.senderName || transfer.senderPhone}` : ''}</div>
                    {transfer.note && <div className="truncate text-[10px] text-gray-400">{transfer.note}</div>}
                  </div>
                  {reasons.length > 0 && (
                    <div className="flex flex-col items-end gap-0.5">
                      {reasons.map(reason => <span key={reason} className="whitespace-nowrap rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">{reason}</span>)}
                    </div>
                  )}
                </label>
              ))}
            </div>
            </div>
          )
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <label className="block"><span className="mb-1 block text-xs font-bold text-gray-600">المبلغ اللي وصل</span>
              <input type="number" dir="ltr" value={draft.amount} onChange={e => setDraft(d => ({ ...d, amount: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" /></label>
            <label className="block"><span className="mb-1 block text-xs font-bold text-gray-600">العملة</span>
              <select value={draft.currency} onChange={e => setDraft(d => ({ ...d, currency: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2">
                {['EGP', 'SAR', 'USD'].map(code => <option key={code} value={code}>{code}</option>)}
              </select></label>
            <label className="col-span-2 block"><span className="mb-1 block text-xs font-bold text-gray-600">وصل على حساب</span>
              <select value={draft.method} onChange={e => setDraft(d => ({ ...d, method: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2">
                <option value="">اختار…</option>
                {[...new Set([...(method ? [method] : []), ...boxes])].map(box => <option key={box} value={box}>{box}</option>)}
              </select></label>
            <label className="col-span-2 block"><span className="mb-1 block text-xs font-bold text-gray-600">رقم العملية</span>
              <input dir="ltr" value={draft.reference} onChange={e => setDraft(d => ({ ...d, reference: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2 font-mono" />
              {!draft.reference.trim() && <OperationNumberNote className="mt-1" />}</label>
            <label className="block"><span className="mb-1 block text-xs font-bold text-gray-600">تاريخ الوصول</span>
              <input type="date" value={draft.receivedOn} onChange={e => setDraft(d => ({ ...d, receivedOn: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" /></label>
            <label className="block"><span className="mb-1 block text-xs font-bold text-gray-600">اسم المحوِّل</span>
              <input value={draft.senderName} onChange={e => setDraft(d => ({ ...d, senderName: e.target.value }))} className="w-full rounded-xl border border-gray-200 px-3 py-2" /></label>
          </div>
        )}

        {/* One line for both tabs, always the same height: no layout shift as the figures change. */}
        <p className={`flex min-h-[2.25rem] items-center rounded-lg px-3 py-2 text-[11px] font-bold ${otherCurrency ? 'bg-red-50 text-red-700' : covered ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
          {otherCurrency
            ? `فيه تحويل بعملة ${otherCurrency.currency} والدفعة بعملة ${currency} — شيله.`
            : `المختار ${money(chosenCents / 100)} من ${money(amount)} ${currency}${restCents > 1 ? ` — باقي ${money(restCents / 100)}` : ''}${restCents < -1 ? ` — الباقي ${money(-restCents / 100)} هيتفصل كتحويل حر` : ''}${picked.length > 1 ? ` (${picked.length} تحويلات)` : ''}`}
        </p>

        <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" disabled={busy || !ready}
            onClick={() => {
              const typed = { ...draft, amount: Number(draft.amount), senderName: draft.senderName || undefined, senderPhone: draft.senderPhone || undefined, note: draft.note || undefined };
              if (mode === 'ledger') onConfirm(picked.length === 1 ? { transferId: picked[0] } : { transferIds: picked });
              else onConfirm(picked.length ? { transferIds: picked, ...typed } : typed);
            }}
            className="flex-1 rounded-xl bg-violet-600 py-2.5 font-bold text-white hover:bg-violet-700 disabled:opacity-50">
            {busy ? 'جارٍ الاعتماد…' : 'ربط واعتماد'}
          </button>
          {cash && (
            <button type="button" disabled={busy} onClick={() => onConfirm(null)}
              className="rounded-xl bg-emerald-50 px-3 py-2.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100">اعتماد نقدي بدون تحويل</button>
          )}
          <button type="button" onClick={onClose} className="rounded-xl bg-gray-100 px-4 py-2.5 font-bold text-gray-600 hover:bg-gray-200">إلغاء</button>
        </div>
      </div>
    </Modal>
  );
}
