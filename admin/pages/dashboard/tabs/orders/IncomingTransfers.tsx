import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Link2, Pencil, Search, Trash2 } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import { cairoDateOnly, cairoDay } from '../../../../../shared/cairoDate';
import { isCashBox } from '../../../../../shared/paymentMethods';
import { foldText } from '../../../../../shared/sheetImport';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useRememberedPage, useRememberedState } from '../../../../lib/rememberedState';
import { toEgp } from '../../../../lib/money';
import { OperationNumberNote } from '../../../../components/payment-modal/OperationNumberNote';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

/** One row of the ledger, GET /api/admin/incoming-transfers (api/routes/core/financepay.js). */
export type IncomingTransfer = {
  id: string; amount: number; currency: string; method: string; reference: string | null;
  senderName: string | null; senderPhone: string | null; receivedOn: string; note: string | null;
  recordedByName: string | null; paymentId: string | null; customerName: string | null; createdAt: string;
  /** Set on what is left of a bigger transfer after part of it confirmed a payment (migration 266). */
  parentTransferId?: string | null;
  /** The whole transfer this row is part of, when it was split. */
  originalAmount?: number | null;
};

const money = (n: number) => Number(n).toLocaleString('ar-EG-u-nu-latn');

/** «باقي ربط من تحويل 3,000» on a remainder; «جزء من تحويل 3,000» on the part that was linked. */
function TransferSplitBadge({ transfer }: { transfer: IncomingTransfer }) {
  const whole = Number(transfer.originalAmount) || 0;
  if (!whole || whole <= Number(transfer.amount)) return null;
  return transfer.parentTransferId && !transfer.paymentId
    ? <span className="mt-0.5 block rounded-full bg-orange-100 px-1.5 py-0.5 text-[9px] font-bold text-orange-700">باقي ربط من تحويل {money(whole)}</span>
    : <span className="mt-0.5 block text-[9px] text-gray-500">جزء من تحويل {money(whole)}</span>;
}

/** The ledger's counts over every transfer (the server's), whatever page is shown. */
export type TransferFigures = { count: number; linked: number; free: number; byCurrency: Record<string, number> };
const PAGE = 50;

/**
 * «التحويلات» in الحسابات reads the ledger of money that arrived, a page at a time from the server with its search and filters, and the
 * counts over the whole ledger (GET /api/admin/incoming-transfers). It held the newest 3,000 and counted those (18 Nov 2026).
 */
export function useIncomingTransfers(enabled: boolean) {
  const [transfers, setTransfers] = useState<IncomingTransfer[]>([]);
  const [total, setTotal] = useState(0);
  const [figures, setFigures] = useState<TransferFigures>({ count: 0, linked: 0, free: 0, byCurrency: {} });
  const [boxes, setBoxes] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  // The search, the filters and the page outlive a save or a return to the screen (lib/rememberedState.ts); a new filter starts at the first page.
  const [query, setQuery] = useRememberedState('transfers.search', '');
  const [box, setBox] = useRememberedState('transfers.box', '');
  // A linked transfer leaves the list: it is shown on its payment (19 Nov 2026). The linked ones stay reachable as their own view.
  const [state, setState] = useRememberedState<'free' | 'linked' | 'all'>('transfers.view', 'free');
  // 25 Nov 2026 (one search, one filter bar): the day it arrived — a quick period (the server's Cairo days) or a from–to range.
  const [period, setPeriod] = useRememberedState('transfers.period', '');
  const [from, setFrom] = useRememberedState('transfers.from', '');
  const [to, setTo] = useRememberedState('transfers.to', '');
  const [debounced, setDebounced] = useState(() => query.trim());
  useEffect(() => { const timer = setTimeout(() => setDebounced(query.trim()), 300); return () => clearTimeout(timer); }, [query]);
  const [page, setPage] = useRememberedPage('transfers.page', `${debounced}|${box}|${state}|${period}|${from}|${to}`);
  const reload = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
      if (debounced) params.set('q', debounced);
      if (box) params.set('box', box);
      if (state !== 'all') params.set('state', state);
      if (period) params.set('period', period);
      else {
        if (from) params.set('from', from);
        if (to) params.set('to', to);
      }
      const answer = await mysqlAdmin.adminGet<{ rows: IncomingTransfer[]; total: number; figures: TransferFigures; boxes: string[]; range?: { from: string; to: string } }>(`/admin/incoming-transfers?${params}`);
      setTransfers(answer.rows || []); setTotal(answer.total || 0); setFigures(answer.figures); setBoxes(answer.boxes || []);
      setShownRange(answer.range || { from: '', to: '' });
    } catch { /* what is on screen stays */ } finally { setLoading(false); }
  }, [enabled, page, debounced, box, state, period, from, to]);
  useEffect(() => { void reload(); }, [reload]);
  // A quick period is the server's days; typing a date leaves the period.
  const [shownRange, setShownRange] = useState({ from: '', to: '' });
  const pickPeriod = (key: string) => { setPeriod(key); setFrom(''); setTo(''); };
  const pickDay = (which: 'from' | 'to', value: string) => {
    if (period) { setFrom(shownRange.from); setTo(shownRange.to); setPeriod(''); }
    (which === 'from' ? setFrom : setTo)(value);
  };
  const clear = () => { setQuery(''); setBox(''); setState('free'); setPeriod(''); setFrom(''); setTo(''); };
  return {
    transfers, total, figures, boxes, loading, reload, query, setQuery, box, setBox, state, setState, page, setPage, pageSize: PAGE,
    period, pickPeriod, from: period ? shownRange.from : from, to: period ? shownRange.to : to, pickDay, clear,
  };
}
export type TransferLedger = ReturnType<typeof useIncomingTransfers>;

/** The free transfers for one payment, the likeliest first (the server ranks them by its number, amount, account and day). */
export function useFreeTransfers(payment: { amount: number; reference?: string | null; method?: string | null; date?: string | null } | null, query: string) {
  const [rows, setRows] = useState<IncomingTransfer[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const key = payment ? JSON.stringify([payment.amount, payment.reference, payment.method, payment.date]) : '';
  useEffect(() => {
    if (!key) return undefined;
    const [amount, reference, method, date] = JSON.parse(key) as [number, string | null, string | null, string | null];
    let alive = true;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ unlinked: '1', amount: String(amount || 0), reference: reference || '', method: method || '', date: date || '' });
      if (query.trim()) params.set('q', query.trim());
      mysqlAdmin.adminGet<{ rows: IncomingTransfer[]; total: number }>(`/admin/incoming-transfers?${params}`)
        .then(answer => { if (alive) { setRows(answer.rows || []); setTotal(answer.total || 0); setLoaded(true); } })
        .catch(() => { if (alive) setLoaded(true); });
    }, query ? 300 : 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [key, query]);
  return { rows, total, loaded };
}

const PERIODS: [string, string][] = [['today', 'اليوم'], ['yesterday', 'أمس'], ['week', 'الأسبوع'], ['d15', 'آخر 15 يوم'], ['month', 'الشهر']];

export function IncomingTransfersTable({ ledger, canLink, onLink, onUnlink, onAdd, canManage = false, canEdit = canManage, onEdit, onDelete }: {
  ledger: TransferLedger; canLink: boolean;
  onLink: (transfer: IncomingTransfer) => void; onAdd: () => void;
  /** «فك الربط»: a transfer tied to the wrong payment is untied, and the payment waits for review again (23 Nov 2026). */
  onUnlink?: (transfer: IncomingTransfer) => void;
  /** «عند المديرين صلاحيه تعديل او حذف لتحويل معين موظف رفعه غلط». */
  canManage?: boolean;
  /** Correcting one is customer service's too (the server's correctsTransfers); deleting and merging accounts are the managers' (canManage). */
  canEdit?: boolean;
  onEdit?: (transfer: IncomingTransfer) => void;
  onDelete?: (transfer: IncomingTransfer) => void;
}) {
  const { transfers: shown, loading, figures, boxes, query, setQuery, box, setBox, state, setState, page, setPage, pageSize, total, period, pickPeriod, from, to, pickDay, clear } = ledger;
  const totalEgp = Object.entries(figures.byCurrency).reduce((sum, [currency, amount]) => sum + toEgp(amount, currency), 0);
  const cell = 'px-3 py-2.5 border-l border-gray-100';
  const filtered = Boolean(query.trim() || box || state !== 'free' || period || from || to);
  const field = 'rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-blue-200';
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'إجمالي التحويلات', value: figures.count.toLocaleString('ar-EG-u-nu-latn'), cls: 'bg-blue-50 border-blue-200 text-blue-700' },
          { label: 'مربوطة بدفعة', value: figures.linked.toLocaleString('ar-EG-u-nu-latn'), cls: 'bg-emerald-50 border-emerald-200 text-emerald-700' },
          { label: 'متاحة للربط', value: figures.free.toLocaleString('ar-EG-u-nu-latn'), cls: 'bg-amber-50 border-amber-200 text-amber-700' },
          { label: 'إجمالي الوارد', value: `${Math.round(totalEgp).toLocaleString('ar-EG-u-nu-latn')} ج`, cls: 'bg-violet-50 border-violet-200 text-violet-700' },
        ].map(card => (
          <div key={card.label} className={`rounded-xl border px-3 py-3 ${card.cls}`}>
            <div className="mb-1 text-[10px] font-semibold">{card.label}</div>
            <div className="text-xl font-extrabold">{card.value}</div>
          </div>
        ))}
      </div>
      {(figures.count > 0 || filtered) && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={query} onChange={event => setQuery(event.target.value)} placeholder="رقم العملية، المحوِّل، اسم العميل، المبلغ…"
              className={`${field} w-full pr-7`} />
          </div>
          <select value={box} onChange={event => setBox(event.target.value)} className={field}>
            <option value="">كل الحسابات</option>
            {boxes.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
          <select value={state} onChange={event => setState(event.target.value as typeof state)} className={field} aria-label="الحالة">
            <option value="free">لسه مش مربوطة</option><option value="linked">المربوطة (أرشيف)</option><option value="all">كل الحالات</option>
          </select>
          {PERIODS.map(([key, label]) => (
            <button key={key} type="button" onClick={() => pickPeriod(period === key ? '' : key)} aria-pressed={period === key}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${period === key ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>{label}</button>
          ))}
          <input type="date" value={from} onChange={event => pickDay('from', event.target.value)} className={field} title="من تاريخ" aria-label="من تاريخ" />
          <span className="text-xs text-gray-400">—</span>
          <input type="date" value={to} onChange={event => pickDay('to', event.target.value)} className={field} title="إلى تاريخ" aria-label="إلى تاريخ" />
          {filtered && (
            <button type="button" onClick={clear} className="rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-500 hover:bg-red-100">✕ مسح الفلاتر</button>
          )}
          <span className="text-[11px] text-gray-500">{total.toLocaleString('ar-EG-u-nu-latn')} تحويل</span>
          {total > pageSize && (
            <span className="flex items-center gap-1 text-[11px] text-gray-600">
              <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} className="rounded-lg border border-gray-200 px-2 py-1 disabled:opacity-40">السابق</button>
              {page + 1} من {Math.ceil(total / pageSize)}
              <button type="button" disabled={(page + 1) * pageSize >= total} onClick={() => setPage(page + 1)} className="rounded-lg border border-gray-200 px-2 py-1 disabled:opacity-40">التالي</button>
            </span>
          )}
        </div>
      )}
      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-gray-200 bg-gradient-to-l from-blue-50 to-white text-gray-700">
                {['رقم العملية', 'المُحوِّل', 'المبلغ', 'وصل على', 'ملاحظة', 'المُسجِّل', 'تاريخ الوصول', 'الحالة', 'إجراءات'].map(title => (
                  <th key={title} className="border-l border-gray-100 px-3 py-3 text-right font-bold">{title}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map(transfer => (
                <tr key={transfer.id} className={`border-b border-gray-100 transition-colors ${transfer.paymentId ? 'hover:bg-emerald-50/30' : 'bg-amber-50/30 hover:bg-amber-50/60'}`}>
                  <td className={`${cell} font-mono text-[10px] text-blue-600`} dir="ltr">#{transfer.reference || '—'}</td>
                  <td className={cell}>
                    <div className="text-[11px] font-semibold text-gray-800">{transfer.senderName || '—'}</div>
                    {transfer.senderPhone && <div className="font-mono text-[9px] text-gray-400" dir="ltr">{transfer.senderPhone}</div>}
                  </td>
                  <td className={`${cell} text-center`}>
                    <span className="text-[12px] font-extrabold text-blue-700">{Number(transfer.amount).toLocaleString('ar-EG-u-nu-latn')}</span>
                    <span className="mr-0.5 text-[9px] text-gray-400">{transfer.currency}</span>
                    <TransferSplitBadge transfer={transfer} />
                  </td>
                  <td className={`${cell} text-[11px] text-gray-700`}>{transfer.method}</td>
                  <td className={`${cell} max-w-[180px]`}><span className="line-clamp-2 text-[10px] text-gray-600">{transfer.note || '—'}</span></td>
                  <td className={`${cell} text-center text-[10px] text-gray-500`}>{transfer.recordedByName || '—'}</td>
                  <td className={`${cell} whitespace-nowrap text-center text-[10px] text-gray-500`}>{cairoDay(transfer.receivedOn)}</td>
                  <td className={`${cell} text-center`}>
                    {transfer.paymentId
                      ? <span className="rounded-full border border-emerald-200 bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">✓ مربوط{transfer.customerName ? ` · ${transfer.customerName}` : ''}</span>
                      : <span className="rounded-full border border-amber-200 bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">متاح للربط</span>}
                  </td>
                  <td className="px-3 py-2.5 text-center">
                    <div className="flex flex-wrap md:flex-nowrap items-center justify-center gap-1">
                      {canLink && !transfer.paymentId && (
                        <button type="button" onClick={() => onLink(transfer)} title="ربط بدفعة عميل"
                          className="rounded-lg bg-violet-600 px-2 py-1 text-[10px] font-bold text-white transition hover:bg-violet-700">🔗 ربط</button>
                      )}
                      {canLink && onUnlink && transfer.paymentId && (
                        <button type="button" onClick={() => onUnlink(transfer)} title="فك ربط التحويل من الدفعة — الدفعة ترجع بانتظار المراجعة"
                          className="rounded-lg border border-orange-200 bg-orange-50 px-2 py-1 text-[10px] font-bold text-orange-700 hover:bg-orange-100">فك الربط</button>
                      )}
                      {canEdit && onEdit && (
                        <button type="button" onClick={() => onEdit(transfer)} title={transfer.paymentId ? 'تعديل المحوِّل والملاحظة — المبلغ ورقم العملية اتأكدت بيهم دفعة' : 'تعديل التحويل'}
                          className="inline-flex items-center gap-0.5 rounded-lg border border-gray-200 bg-white px-1.5 py-1 text-[10px] font-bold text-gray-600 hover:bg-gray-100"><Pencil size={10} /> تعديل</button>
                      )}
                      {canManage && onDelete && !transfer.paymentId && (
                        <button type="button" onClick={() => onDelete(transfer)} title="حذف التحويل"
                          className="inline-flex items-center gap-0.5 rounded-lg border border-red-200 bg-red-50 px-1.5 py-1 text-[10px] font-bold text-red-700 hover:bg-red-100"><Trash2 size={10} /> حذف</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {filtered && shown.length === 0 && !loading && (
                <tr><td colSpan={9} className="py-8 text-center text-xs text-gray-400">مفيش تحويل بالبحث ده</td></tr>
              )}
              {!filtered && shown.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-gray-400">
                    <div className="flex flex-col items-center gap-2">
                      <ArrowUpRight size={28} className="text-gray-200" />
                      <span className="text-sm">{loading ? 'جاري التحميل…' : figures.count > 0 ? 'كل التحويلات اتربطت بدفعاتها — هتلاقيها في المدفوعات' : 'لا توجد تحويلات مسجّلة بعد'}</span>
                      {!loading && figures.count === 0 && (
                        <button type="button" onClick={onAdd} className="mt-2 rounded-full bg-blue-600 px-4 py-1.5 text-xs font-bold text-white transition hover:bg-blue-700">+ إضافة أول تحويل</button>
                      )}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/**
 * «إضافة تحويل» — money that arrived, before (or without) the payment it
 * confirms. The operation number is optional (owner, 17 Nov 2026) but asked for
 * beside the field: it is what stops the same transfer being counted twice.
 */
export function AddTransferModal({ boxes: allBoxes, notify, onClose, onSaved, transfer }: {
  boxes: string[]; notify: Notify; onClose: () => void; onSaved: () => void | Promise<void>;
  /** A transfer to correct (the managers'); without it, a new one. */
  transfer?: IncomingTransfer | null;
}) {
  // Cash is counted in a box, not transferred: it has no operation number.
  const boxes = [...new Set([...allBoxes.filter(box => !isCashBox(box)), ...(transfer?.method ? [transfer.method] : [])])];
  // One that already confirmed a payment keeps the amount, box, number and date it was approved on.
  const locked = Boolean(transfer?.paymentId);
  const [form, setForm] = useState(transfer ? {
    amount: String(transfer.amount), currency: transfer.currency || 'EGP', method: transfer.method, reference: transfer.reference || '',
    senderName: transfer.senderName || '', senderPhone: transfer.senderPhone || '', note: transfer.note || '', receivedOn: cairoDay(transfer.receivedOn),
  } : {
    amount: '', currency: 'EGP', method: boxes[0] || '', reference: '', senderName: '', senderPhone: '', note: '', receivedOn: cairoDateOnly(),
  });
  const [saving, setSaving] = useState(false);
  // The refusal (a repeated number, or one with extra zeros) stays in front of the person until the form changes; a toast alone is gone in seconds.
  const [refusal, setRefusal] = useState('');
  const set = (patch: Partial<typeof form>) => { setRefusal(''); setForm(current => ({ ...current, ...patch })); };
  const field = 'w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-200';
  const label = 'mb-1 block text-xs font-semibold text-gray-700';
  const ready = Number(form.amount) > 0 && !!form.method;

  const save = async () => {
    if (!ready) return;
    setSaving(true);
    setRefusal('');
    try {
      if (transfer) {
        await mysqlAdmin.adminPut(`/admin/incoming-transfers/${encodeURIComponent(transfer.id)}`, { ...form, amount: Number(form.amount) });
        notify('success', 'اتعدّل التحويل ✓');
      } else {
        await mysqlAdmin.adminPost('/admin/incoming-transfers', { ...form, amount: Number(form.amount) });
        notify('success', `تم تسجيل التحويل (${Number(form.amount).toLocaleString('ar-EG-u-nu-latn')} ${form.currency}) ✓`);
      }
      await onSaved();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'تعذر حفظ التحويل';
      setRefusal(message);
      notify('error', message);
    } finally { setSaving(false); }
  };

  return (
    <Modal open onClose={onClose} size="sm" title={transfer ? 'تعديل تحويل' : 'إضافة تحويل وارد'} icon={<ArrowUpRight size={16} />}
      subtitle={transfer ? 'التعديل بيتسجل في سجل المراجعة بالقيم القديمة' : 'اللي وصل على حساب من حسابات المعهد — تربطه بدفعة العميل بعدين'}>
      <div className="space-y-3 text-sm" dir="rtl">
        {locked && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            التحويل ده أكّد دفعة{transfer?.customerName ? ` لـ${transfer.customerName}` : ''} — المبلغ والحساب ورقم العملية والتاريخ ثابتين. لو غلط، صحّح الدفعة نفسها.
          </p>
        )}
        <div className="flex gap-2">
          <div className="flex-1"><label className={label}>المبلغ *</label>
            <input type="number" min="0" step="0.01" value={form.amount} disabled={locked} onChange={e => set({ amount: e.target.value })} placeholder="0.00" className={field} /></div>
          <div className="w-24"><label className={label}>العملة</label>
            <select value={form.currency} disabled={locked} onChange={e => set({ currency: e.target.value })} className={field}>
              <option value="EGP">ج.م</option><option value="SAR">ر.س</option><option value="USD">$</option>
            </select></div>
        </div>
        <div><label className={label}>وصل على * <span className="text-[10px] font-normal text-blue-500">(من إعدادات الحسابات)</span></label>
          <select value={form.method} disabled={locked} onChange={e => set({ method: e.target.value })} className={field}>
            {boxes.map(box => <option key={box} value={box}>{box}</option>)}
          </select></div>
        <div><label className={label}>رقم العملية <span className="font-normal text-gray-400">(اختياري)</span></label>
          <input value={form.reference} disabled={locked} onChange={e => set({ reference: e.target.value })} dir="ltr" placeholder="مثال: 123456789" className={`${field} font-mono`} />
          {!form.reference.trim() && <OperationNumberNote className="mt-1" />}</div>
        <div className="grid grid-cols-2 gap-2">
          <div><label className={label}>اسم المُحوِّل</label><input value={form.senderName} onChange={e => set({ senderName: e.target.value })} className={field} /></div>
          <div><label className={label}>رقم المُحوِّل</label><input type="tel" value={form.senderPhone} onChange={e => set({ senderPhone: e.target.value })} dir="ltr" className={`${field} font-mono`} /></div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div><label className={label}>تاريخ الوصول</label><input type="date" value={form.receivedOn} disabled={locked} onChange={e => set({ receivedOn: e.target.value })} className={field} /></div>
          <div><label className={label}>ملاحظة</label><input value={form.note} onChange={e => set({ note: e.target.value })} className={field} /></div>
        </div>
        {refusal && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold leading-relaxed text-red-700">{refusal}</p>}
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-gray-200 py-2.5 text-sm font-semibold text-gray-600 transition hover:bg-gray-50">إلغاء</button>
          <button type="button" disabled={!ready || saving} onClick={() => { void save(); }}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2.5 text-sm font-bold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-400">
            <Link2 size={14} /> {saving ? 'جارٍ الحفظ…' : transfer ? 'حفظ التعديل' : 'حفظ التحويل'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Who sent a transfer, as the desk can tell: the name, else the phone, else that nobody wrote it down (a bank message often carries neither). */
export const transferSenderLabel = (transfer: { senderName?: string | null; senderPhone?: string | null }): string =>
  String(transfer.senderName || '').trim() || String(transfer.senderPhone || '').trim() || 'اسم المحوّل مش مسجّل';
