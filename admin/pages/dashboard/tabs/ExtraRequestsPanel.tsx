import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Camera, Loader2, Package, RefreshCw } from 'lucide-react';

import { Modal } from '../../../../shared/ui/Modal';
import { cairoDateOnly, cairoDay } from '../../../../shared/cairoDate';
import { exportToExcel } from '../../../lib/exportUtils';
import { useExtraItemsCatalog } from '../../../lib/extraItemsCatalog';
import { mysqlAdmin, type ExtraRequestRow } from '../../../lib/mysqlapi';
import { useRememberedState } from '../../../lib/rememberedState';
import { ClientPhotosSection } from '../../unified-client/ClientPhotosSection';
import { branchLabels, normBranchKey } from '../../unified-client/constants';
import { BulkMoveBar } from './cert-requests/BulkMoveBar';
import { StatusChangeLine } from './cert-requests/CertDeskParts';
import { hasAddress, ShippingDialog } from './cert-requests/ShippingDialog';
import { SelectionExportBar, useRowPicker } from './SelectionExportBar';
import { phoneShown, telHref } from '../../../../shared/phoneDisplay';
import { openQuickBooking } from '../../../lib/quickBookingEvent';

type NotifyFn = (type: 'success' | 'error' | 'info', message: string) => void;
type Stage = ExtraRequestRow['stage'];

const KIND_LABEL: Record<ExtraRequestRow['kind'], string> = { carnet: 'كارنيه', book: 'كتاب', attestation: 'توثيق إضافي' };
/**
 * Where a request belongs, as the list says it: a branch for Dokki or Tagamoa, else the online market its money was paid in — a client who paid in riyals is the Saudi
 * online one whatever branch the payment row carries (18 Dec 2026 live test: 200 ر.س under «أونلاين محلي (مصر)»).
 */
export function extraBranchLabel(row: { branch?: string | null; currency: string }): string {
  const key = row.branch ? normBranchKey(row.branch) : '';
  if (key === 'DAQQI' || key === 'TAGAMOA') return branchLabels[key] || row.branch || '';
  if (row.currency === 'SAR') return branchLabels.ONLINE_SAUDI || 'أونلاين سعودي';
  if (row.currency === 'USD') return branchLabels.ONLINE_ABROAD || 'أونلاين دولي';
  return key ? branchLabels[key] || row.branch || 'أونلاين' : 'أونلاين';
}
const currencyMark = (currency: string) => (currency === 'SAR' ? 'ر.س' : currency === 'USD' ? '$' : 'ج');
const STAGES: Record<Stage, { label: string; cls: string }> = {
  new: { label: 'طلب جديد', cls: 'bg-amber-100 text-amber-800' },
  printing: { label: 'في المطبعة', cls: 'bg-purple-100 text-purple-800' },
  office: { label: 'في الإداري', cls: 'bg-slate-200 text-slate-800' },
  at_branch: { label: 'في الدقي', cls: 'bg-indigo-100 text-indigo-800' },
  shipped: { label: 'في الشحن', cls: 'bg-cyan-100 text-cyan-800' },
  delivered: { label: 'العميل استلم', cls: 'bg-emerald-100 text-emerald-800' },
  returned: { label: 'مرتجع', cls: 'bg-rose-100 text-rose-800' },
};
const PLACES = [['all', 'الكل'], ['online', 'أونلاين'], ['dokki', 'الدقي']] as const;
const KINDS = [['all', 'كل الأنواع'], ['carnet', 'كارنيه'], ['book', 'كتاب'], ['attestation', 'توثيق إضافي']] as const;
const tabCls = (on: boolean) => `whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition ${on ? 'bg-white text-amber-700 shadow-sm ring-1 ring-amber-200' : 'text-gray-600 hover:bg-white/70'}`;

/**
 * «طلبات إضافية»: a carnet, a book or an extra attestation a client paid for, for the desk that hands them over. Since 30 Nov 2026 each moves with buttons as the
 * certificates do: online or Dokki, where it is, who moved it; a carnet only with the client's photo on file, and a Dokki book off the branch's count.
 */
export default function ExtraRequestsPanel({ notify }: { notify: NotifyFn }) {
  const navigate = useNavigate();
  const { books } = useExtraItemsCatalog();
  const [rows, setRows] = useState<ExtraRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [place, setPlace] = useRememberedState<'all' | 'online' | 'dokki'>('extras.place', 'all');
  const [kind, setKind] = useRememberedState<'all' | ExtraRequestRow['kind']>('extras.kind', 'all');
  const [stage, setStage] = useRememberedState<'' | Stage>('extras.stage', '');
  const [search, setSearch] = useState('');
  const [shipping, setShipping] = useState<ExtraRequestRow | null>(null);
  const [photoOf, setPhotoOf] = useState<ExtraRequestRow | null>(null);
  const [bookOf, setBookOf] = useState<ExtraRequestRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows(await mysqlAdmin.listExtraRequests()); }
    catch (error) { notify('error', error instanceof Error ? `تعذر تحميل الطلبات الإضافية: ${error.message}` : 'تعذر تحميل الطلبات الإضافية'); }
    finally { setLoading(false); }
  }, [notify]);
  useEffect(() => { void load(); }, [load]);

  const here = useMemo(() => rows.filter(row => place === 'all' || row.dokki === (place === 'dokki')), [rows, place]);
  const inKind = useMemo(() => here.filter(row => kind === 'all' || row.kind === kind), [here, kind]);
  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    return inKind.filter(row => (!stage || row.stage === stage)
      && (!term || [row.subscriberName, row.subscriberPhone, row.clientCode, row.title, row.note].some(value => String(value || '').toLowerCase().includes(term))));
  }, [inKind, stage, search]);
  const picker = useRowPicker(shown);

  type Extra = { shipping?: { address: string; governorate: string; date: string }; itemLabel?: string };
  const knownBook = (row: ExtraRequestRow) => books.some(book => book.label === String(row.title || '').trim());
  const send = (row: ExtraRequestRow, next: Stage, extra: Extra = {}) => mysqlAdmin.adminPatch(`/admin/extra-requests/${encodeURIComponent(row.id)}/stage`, {
    stage: next.toUpperCase(), ...(next === 'shipped' && hasAddress(row) ? { shipping: { address: row.shippingAddress, governorate: row.governorate, date: cairoDateOnly() } } : {}), ...extra,
  });
  const move = async (row: ExtraRequestRow, next: Stage, extra: Extra = {}): Promise<boolean> => {
    if (row.kind === 'carnet' && !row.photo) { notify('error', `العميل «${row.subscriberName}» ناقص الصورة الشخصية — ارفعها الأول`); setPhotoOf(row); return false; }
    if (next === 'shipped' && !extra.shipping && !hasAddress(row)) { setShipping(row); return false; }
    if (next === 'delivered' && row.kind === 'book' && row.dokki && !extra.itemLabel && !knownBook(row)) { setBookOf(row); return false; }
    setBusy(row.id);
    try { await send(row, next, extra); notify('success', `${row.subscriberName}: ${STAGES[next].label}`); await load(); return true; }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر التحريك'); return false; }
    finally { setBusy(''); }
  };
  const blocked = (row: ExtraRequestRow, next: Stage) => {
    if (row.stage === next) return `هو أصلاً «${STAGES[next].label}»`;
    if (!row.stages.includes(next)) return row.dokki && row.kind === 'book' ? 'كتب الدقي في الفرع، مش بتتشحن' : 'الخطوة دي مش لنوع الطلب ده';
    if (row.status !== 'paid') return 'مستني موافقة الحسابات';
    const missing = [...(row.kind === 'carnet' && !row.photo ? ['الصورة الشخصية'] : []), ...(next === 'shipped' && !hasAddress(row) ? ['العنوان والمحافظة'] : []),
      ...(next === 'delivered' && row.kind === 'book' && row.dokki && !knownBook(row) ? ['نوع الكتاب'] : [])];
    return missing.length ? `العميل «${row.subscriberName}» ناقص بيانات: ${missing.join('، ')}` : '';
  };
  const bulkStages = (['printing', 'office', 'shipped', 'at_branch', 'delivered', 'returned'] as Stage[])
    .filter(next => picker.chosen.some(row => row.stages.includes(next))).map(next => ({ stage: next, label: STAGES[next].label }));
  const download = async () => {
    const chosen = picker.chosen.length ? picker.chosen : shown;
    await exportToExcel(chosen.map(row => ({ client: row.subscriberName, code: row.clientCode || '', phone: row.subscriberPhone, kind: KIND_LABEL[row.kind], title: row.title || '',
      branch: row.dokki ? 'الدقي' : 'أونلاين', amount: row.amount, currency: row.currency, stage: STAGES[row.stage].label, governorate: row.governorate || '', address: row.shippingAddress || '', date: cairoDay(row.date) })), [
      { header: 'اسم العميل', key: 'client', width: 28 }, { header: 'كود العميل', key: 'code', width: 12 }, { header: 'التليفون', key: 'phone', width: 16 }, { header: 'النوع', key: 'kind', width: 14 },
      { header: 'الطلب', key: 'title', width: 26 }, { header: 'الفرع', key: 'branch', width: 10 }, { header: 'المبلغ', key: 'amount', width: 10 }, { header: 'العملة', key: 'currency', width: 8 },
      { header: 'الحالة', key: 'stage', width: 14 }, { header: 'المحافظة', key: 'governorate', width: 14 }, { header: 'العنوان', key: 'address', width: 40 }, { header: 'التاريخ', key: 'date', width: 14 },
    ], { filename: `extra-requests-${cairoDateOnly()}`, title: 'طلبات إضافية' });
    notify('success', `تم تنزيل ${chosen.length} طلب في ملف Excel.`);
  };

  return (
    <div className="space-y-4" data-testid="extra-requests">
      <div className="flex flex-wrap gap-1 rounded-2xl bg-gray-50 p-1" role="tablist" aria-label="طلبات إضافية">
        {PLACES.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={place === key} onClick={() => setPlace(key)} className={tabCls(place === key)}>
            {label}<span className="mr-1 rounded-full bg-gray-200 px-1.5 text-[10px] text-gray-700">{rows.filter(row => key === 'all' || row.dokki === (key === 'dokki')).length}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 font-bold text-gray-900"><Package size={18} className="text-amber-500" /> طلبات إضافية</h3>
        <div className="flex items-center gap-2">
          {/* «حجز ودفع»: the dashboard's one booking window, opened on a book or a carnet; the paid request lands here and ships from its row. */}
          <button type="button" onClick={() => openQuickBooking({ paymentType: 'book', title: 'كتاب' })} data-testid="extra-book-and-pay"
            className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-700">+ حجز ودفع كتاب</button>
          <button type="button" onClick={() => openQuickBooking({ paymentType: 'carneh', title: 'كارنيه' })} data-testid="extra-carneh-and-pay"
            className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800 hover:bg-emerald-100">+ حجز ودفع كارنيه</button>
          <span className="text-sm text-gray-500">{shown.length} / {rows.length} طلب</span>
          <button onClick={() => void load()} disabled={loading} className="flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-50">
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} تحديث
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="الحالة">
        {(['', 'new', 'printing', 'office', 'shipped', 'at_branch', 'delivered', 'returned'] as const).map(key => {
          const count = inKind.filter(row => !key || row.stage === key).length;
          return key && !count && stage !== key ? null : (
            <button key={key} type="button" aria-pressed={stage === key} onClick={() => setStage(key)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${stage === key ? 'border-amber-500 bg-amber-500 text-white' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>{key ? STAGES[key].label : 'كل الحالات'} ({count})</button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {KINDS.map(([key, label]) => (
          <button key={key} onClick={() => setKind(key)} aria-pressed={kind === key}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${kind === key ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-gray-200 text-gray-600 hover:bg-gray-50'}`}>
            {label} ({here.filter(row => key === 'all' || row.kind === key).length})
          </button>
        ))}
        <input autoComplete="off" value={search} onChange={event => setSearch(event.target.value)} placeholder="بحث بالاسم أو الرقم أو الكود" className="min-w-[180px] flex-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs" />
      </div>

      <SelectionExportBar picker={picker} shown={shown.length} noun="طلب" onDownload={download} notify={notify} />
      <BulkMoveBar picker={picker} moves={bulkStages} nameOf={row => row.subscriberName} blocked={blocked} move={(row, next) => send(row, next)} onDone={() => void load()} notify={notify} />

      {loading && !rows.length ? <div className="py-16 text-center text-gray-400"><Loader2 size={20} className="mx-auto animate-spin" /></div>
        : shown.length === 0 ? <p className="py-10 text-center text-gray-400">مفيش طلبات</p>
          : (
            <div className="space-y-2">
              {shown.map(row => (
                <div key={row.id} data-testid="extra-row" className={`rounded-2xl border text-xs shadow-sm hover:border-amber-200 ${picker.isSelected(row.id) ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'}`}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-100 px-3 py-2">
                    <input type="checkbox" checked={picker.isSelected(row.id)} onChange={() => picker.toggle(row.id)} aria-label={`تحديد طلب ${row.subscriberName}`} />
                    <div className="min-w-0">
                      <button type="button" onClick={() => navigate(`/client/${row.clientCode || row.subscriberId}`)} disabled={!row.clientCode && !row.subscriberId}
                        className="truncate text-right text-sm font-extrabold text-gray-900 hover:text-primary-700 hover:underline">{row.subscriberName || '—'}</button>
                      <div className="flex flex-wrap items-center gap-1 text-[10px]">
                        {row.subscriberPhone && <a href={telHref(row.subscriberPhone)} dir="ltr" className="font-bold text-blue-600 hover:underline">{phoneShown(row.subscriberPhone)}</a>}
                        {row.clientCode && <span className="rounded bg-gray-100 px-1.5 font-bold text-gray-500" dir="ltr">{row.clientCode}</span>}
                        <span className="rounded bg-teal-50 px-1.5 font-bold text-teal-700">{extraBranchLabel(row)}</span>
                      </div>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${STAGES[row.stage].cls}`} data-testid="extra-stage">{row.kind === 'book' && row.stage === 'at_branch' ? 'في الفرع' : STAGES[row.stage].label}</span>
                    {row.status !== 'paid' && <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-700">مستني موافقة الحسابات</span>}
                    {row.kind === 'carnet' && (
                      <button type="button" onClick={() => setPhotoOf(row)} disabled={!row.subscriberId} data-testid="extra-photo"
                        className={`ms-auto flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-bold ${row.photo ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-red-300 bg-red-50 text-red-700'}`}>
                        <Camera size={12} /> {row.photo ? 'الصورة ✓' : 'ارفع الصورة'}
                      </button>
                    )}
                  </div>
                  <div className="grid gap-3 p-3 md:grid-cols-[1.4fr_0.8fr_1.6fr]">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5"><span className="rounded-lg bg-amber-100 px-2 py-0.5 font-extrabold text-amber-800">{KIND_LABEL[row.kind]}</span><span className="font-bold text-gray-700">{row.title || '—'}</span></div>
                      {row.note && <p className="text-[11px] text-gray-500">{row.note}</p>}
                    </div>
                    <div className="rounded-xl bg-gray-50 p-2 text-[11px] text-gray-600"><b className="text-sm text-emerald-700">{row.amount.toLocaleString('ar-EG-u-nu-latn')} {currencyMark(row.currency)}</b><span className="block">{cairoDay(row.date)}{row.takenBy ? ` — ${row.takenBy}` : ''}</span></div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap gap-1" data-testid="extra-move-buttons">
                        {row.stages.map(next => (
                          <button key={next} type="button" disabled={busy === row.id || row.stage === next || row.status !== 'paid'} aria-pressed={row.stage === next} onClick={() => void move(row, next)} data-testid={`extra-move-${next}`}
                            className={`rounded-lg border px-2 py-1 text-[11px] font-bold disabled:cursor-default ${row.stage === next ? `border-transparent ${STAGES[next].cls}` : 'border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50'}`}>
                            {row.kind === 'book' && next === 'at_branch' ? 'في الفرع' : STAGES[next].label}
                          </button>
                        ))}
                      </div>
                      {row.stage === 'shipped' && row.governorate && <div className="rounded-lg bg-cyan-50 px-2 py-1 text-[11px] text-cyan-900"><b>{row.governorate}</b>{row.shippedAt ? ` — اتبعت ${cairoDay(row.shippedAt)}` : ''}<span className="block">{row.shippingAddress}</span></div>}
                      {row.lastChange && <StatusChangeLine kind="extra" id={row.id} last={row.lastChange} labelFor={value => STAGES[value as Stage]?.label || value} />}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

      {shipping && <ShippingDialog row={shipping} saving={busy === shipping.id} onClose={() => setShipping(null)} onSave={async sent => { if (await move(shipping, 'shipped', { shipping: sent })) setShipping(null); }} />}
      {photoOf?.subscriberId && (
        <Modal open onClose={() => { setPhotoOf(null); void load(); }} size="sm" title="صورة الكارنيه" subtitle={photoOf.subscriberName}>
          <ClientPhotosSection subscriberId={photoOf.subscriberId} notify={notify} />
        </Modal>
      )}
      {bookOf && (
        <Modal open onClose={() => setBookOf(null)} size="sm" title="أنهي كتاب؟" subtitle={`${bookOf.subscriberName} — علشان يتخصم من جرد الدقي`}>
          <div className="space-y-1.5">
            {books.map(book => (
              <button key={book.id} type="button" disabled={busy === bookOf.id} onClick={async () => { if (await move(bookOf, 'delivered', { itemLabel: book.label })) setBookOf(null); }}
                className="block w-full rounded-xl border border-gray-200 px-3 py-2 text-right text-sm font-bold hover:border-amber-300 hover:bg-amber-50">{book.label}</button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
