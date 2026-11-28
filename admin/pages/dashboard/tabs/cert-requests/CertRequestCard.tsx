// One request on the certificates desk: the client, the certificate, the money and the stage, side by side on a wide screen and stacked on a phone —
// nothing hidden behind a sideways scroll.
import { CreditCard, ExternalLink, Pencil, Trash2, Truck, Warehouse } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { cairoDay } from '../../../../../shared/cairoDate';
import { paymentMethodLabel } from '../../../../../shared/paymentMethods';
import { webLink } from '../../../../lib/webLink';
import { missingCertData } from '../CertDataModal';
import { EnglishNameSourceBadge } from '../../../../components/EnglishNameSourceBadge';
import {
  branchName, cardFigures, NATIONALITIES, num, PAID_STAGES, STATUS_META, statusMetaOf, stepBack, UNPAID,
  type CertRow, type CertStatus,
} from './certRequestModel';

type Props = {
  row: CertRow;
  /** The label of this request's certificate type (the catalogue's). */
  typeLabel: string;
  chosen: boolean; onToggle: () => void;
  busy: boolean;
  canManage: boolean; canDelete: boolean;
  onStatus: (status: CertStatus) => void;
  onComplete: () => void; onEdit: () => void; onRemove: () => void;
  /** «في المخزن» sets the state at once; «في الشحن» opens the dialog that takes the address and the governorate. */
  onWarehouse: () => void; onShip: () => void;
};

export function CertRequestCard({ row, typeLabel, chosen, onToggle, busy, canManage, canDelete, onStatus, onComplete, onEdit, onRemove, onWarehouse, onShip }: Props) {
  const navigate = useNavigate();
  const meta = statusMetaOf(row);
  const missing = missingCertData(row);
  const { price, share, start, end } = cardFigures(row);
  const back = stepBack(row.status);
  return (
    <div className={`rounded-2xl border p-3 text-xs ${chosen ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'} hover:border-amber-200`}>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[1.1fr_1.7fr_1.1fr_1.3fr]">
        {/* Client */}
        <div className="flex min-w-0 items-start gap-2">
          <input type="checkbox" className="mt-1" checked={chosen} onChange={onToggle} aria-label={`تحديد شهادة ${row.subscriberName}`} />
          <div className="min-w-0">
            <div className="truncate text-sm font-extrabold text-gray-900">{row.subscriberName || '—'}</div>
            {row.subscriberPhone && <a href={`tel:${row.subscriberPhone}`} dir="ltr" className="block text-right font-bold text-blue-600 hover:underline">{row.subscriberPhone}</a>}
            <div className="mt-0.5 flex flex-wrap gap-1 text-[10px]">
              {row.clientCode && <span className="rounded bg-gray-100 px-1.5 font-bold text-gray-500" dir="ltr">{row.clientCode}</span>}
              <span className="rounded bg-teal-50 px-1.5 font-bold text-teal-700">{branchName(row.branch)}</span>
              {row.ownerName && <span className="rounded bg-indigo-50 px-1.5 font-bold text-indigo-700">{row.ownerName}</span>}
            </div>
          </div>
        </div>

        {/* The certificate */}
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-lg bg-amber-100 px-2 py-0.5 font-extrabold text-amber-800">{typeLabel}</span>
            {row.nationality && <span className="text-[10px] text-gray-500">{NATIONALITIES[row.nationality] || row.nationality}</span>}
            {row.courseTitle ? <span className="truncate font-bold text-gray-600">{row.courseTitle}</span> : <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-600">من غير كورس</span>}
          </div>
          {/* The two things the work waits for, apart: the course (90% of its price) and the certificate's own fee. */}
          <div className="flex flex-wrap gap-1.5 text-[10px] font-extrabold" data-testid="cert-indicators">
            {row.coursePaid
              ? <span className={`rounded-full px-2 py-0.5 ${row.coursePaid.met ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`} title="الشغل بيبدأ لما العميل يدفع 90% من سعر الكورس">{row.coursePaid.met ? '✓' : '✗'} الكورس {row.coursePaid.percent === null ? (row.coursePaid.met ? 'اتدفع منه' : 'مدفوعش') : `${row.coursePaid.percent}%`}</span>
              : <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-500">الكورس —</span>}
            <span className={`rounded-full px-2 py-0.5 ${row.feePaid ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`}>{row.feePaid ? '✓' : '✗'} رسوم الشهادة</span>
          </div>
          {/* The price of the course this certificate is for, and what the client has paid towards it (the server's: course money only, never the certificate's). */}
          {row.coursePaid && (
            <div className="text-[11px] font-bold text-gray-600" data-testid="cert-course-money">
              سعر الكورس {num(row.coursePaid.price)} — دفع {num(row.coursePaid.paid)} {row.currency}
            </div>
          )}
          {row.status === 'shipped' && (row.governorate || row.shippingAddress) && (
            <div className="rounded-lg bg-cyan-50 px-2 py-1 text-[11px] text-cyan-900" data-testid="cert-shipping-info">
              <b>{row.governorate || '—'}</b>{row.shippedAt ? ` — اتبعتت ${cairoDay(row.shippedAt)}` : ''}<span className="block text-cyan-800">{row.shippingAddress}</span>
            </div>
          )}
          {!row.nameAr && !row.nameEn && row.nameSuggested ? (
            <div className="text-gray-800">{row.nameSuggested} <span className="text-[10px] text-gray-400">(من اسم العميل)</span></div>
          ) : !row.nameAr && !row.nameEn ? (
            <span className="inline-block rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-600">⚠️ اسم فارغ — محتاج الاسم ثلاثي</span>
          ) : (
            <div className="flex flex-wrap gap-x-3 text-gray-800">
              <span>{row.nameAr || '—'}</span>
              {row.nameEn && <span className="text-gray-500" dir="ltr">{row.nameEn}</span>}
              {row.nameEn && <EnglishNameSourceBadge source={row.nameEnSource} onCorrect={canManage ? onEdit : undefined} />}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
            {row.idNumber && <span className="font-mono text-gray-600" dir="ltr">{row.idNumber}</span>}
            {(start || end) && (
              <span className={row.courseStartDate || row.courseEndDate ? 'text-gray-600' : 'text-gray-400'} title={row.courseStartDate ? '' : 'من السيستم — اتأكد منه'}>
                {start || '؟'} ← {end || '؟'}
              </span>
            )}
            {row.personalPhotoUrl && <a href={webLink(row.personalPhotoUrl)} target="_blank" rel="noreferrer" className="font-bold text-blue-600 hover:underline">الصورة الشخصية</a>}
            {row.idPhotoUrl && <a href={webLink(row.idPhotoUrl)} target="_blank" rel="noreferrer" className="font-bold text-blue-600 hover:underline">صورة الهوية</a>}
            {row.qualificationPhotoUrl && <a href={webLink(row.qualificationPhotoUrl)} target="_blank" rel="noreferrer" className="font-bold text-blue-600 hover:underline">صورة المؤهل</a>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {missing.length > 0 && <span className="font-bold text-red-600">ناقص: {missing.join('، ')}</span>}
            <button disabled={busy} onClick={onComplete}
              className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 hover:bg-amber-100 disabled:opacity-40">
              {missing.length ? 'تكملة البيانات' : 'تعديل البيانات'}
            </button>
          </div>
        </div>

        {/* The money */}
        <div className="space-y-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-gray-500">السعر</span>
            <span className="font-extrabold text-primary-700">{num(price)} {price != null ? row.currency : ''}</span>
          </div>
          {price != null && row.price != null && Number(row.price) !== Number(price) && (
            <div className="text-[10px] text-amber-700">مكتوب على الطلب {num(row.price)}</div>
          )}
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-gray-500">المدفوع</span>
            <span className="font-extrabold text-emerald-700">{num(row.paid)}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-gray-100"><div className={`h-full ${row.complete ? 'bg-emerald-500' : 'bg-amber-400'}`} style={{ width: `${share}%` }} /></div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-gray-500">المتبقي</span>
            {row.remaining == null ? <span className="text-[11px] text-amber-700">مفيش سعر في السيستم</span> : !row.complete
              ? <span className="font-extrabold text-red-600">{num(row.remaining)}</span>
              : <span className="text-[11px] font-extrabold text-green-600">مكتمل ✓</span>}
          </div>
          {row.collectionParty && <div className="line-clamp-2 text-[10px] text-gray-500" title={row.collectionParty}>التحصيل: {row.collectionParty.split('، ').map(paymentMethodLabel).join('، ')}</div>}
        </div>

        {/* Where it is, and what can be done */}
        <div className="space-y-1.5">
          {UNPAID.includes(row.status) ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${meta.badge}`}>{meta.label}</span>
              {/* A certificate is not taken forward on money not paid. */}
              {row.subscriberId && (
                <button disabled={busy} onClick={() => navigate(`/client/${row.clientCode || row.subscriberId}?pay=cert:${row.id}`)}
                  className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-emerald-700 disabled:opacity-40">
                  <CreditCard size={10} /> دفع{row.remaining ? ` ${num(row.remaining)}` : ''}
                </button>
              )}
            </div>
          ) : (
            <select value={row.status === 'not_sent' ? 'paid' : row.status} disabled={busy}
              onChange={event => onStatus(event.target.value as CertStatus)}
              className={`max-w-full rounded-lg border-0 px-2 py-1 text-[11px] font-bold ${meta.badge} disabled:opacity-50`} aria-label="حالة الشهادة">
              {PAID_STAGES.map(stage => <option key={stage} value={stage}>{STATUS_META[stage].label}</option>)}
            </select>
          )}
          {!UNPAID.includes(row.status) && (
            <div className="flex flex-wrap gap-1.5">
              <button type="button" disabled={busy || row.status === 'in_warehouse'} onClick={onWarehouse} data-testid="cert-warehouse"
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold disabled:opacity-60 ${row.status === 'in_warehouse' ? 'border-slate-400 bg-slate-200 text-slate-800' : 'border-slate-300 text-slate-700 hover:bg-slate-100'}`}><Warehouse size={11} /> في المخزن</button>
              <button type="button" disabled={busy} onClick={onShip} data-testid="cert-ship"
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold disabled:opacity-60 ${row.status === 'shipped' ? 'border-cyan-400 bg-cyan-100 text-cyan-800' : 'border-cyan-300 text-cyan-700 hover:bg-cyan-50'}`}><Truck size={11} /> في الشحن</button>
            </div>
          )}
          {!UNPAID.includes(row.status) && back && (
            <button type="button" disabled={busy} onClick={() => onStatus(back)}
              title={`رجّع الطلب خطوة لـ «${STATUS_META[back].label}»`} data-testid="cert-step-back"
              className="rounded-lg border border-gray-200 px-2 py-1 text-[10px] font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-50">رجوع خطوة</button>
          )}
          <div className="flex items-center gap-1">
            {canManage && (
              <button onClick={onEdit} disabled={busy} title="تعديل الشهادة (للمديرين)" aria-label="تعديل الشهادة"
                className="rounded-lg p-1.5 text-indigo-600 transition hover:bg-indigo-50"><Pencil size={14} /></button>
            )}
            {row.subscriberId && (
              <button onClick={() => navigate(`/client/${row.clientCode || row.subscriberId}`)} title="ملف العميل" aria-label="ملف العميل"
                className="rounded-lg p-1.5 text-gray-500 transition hover:bg-gray-100"><ExternalLink size={14} /></button>
            )}
            {canManage && canDelete && (
              <button onClick={onRemove} disabled={busy} title="حذف الشهادة (للمديرين)" aria-label="حذف الشهادة"
                className="rounded-lg p-1.5 text-red-500 transition hover:bg-red-50 hover:text-red-700"><Trash2 size={14} /></button>
            )}
            <span className="ms-auto text-[10px] text-gray-400">{row.requestedAt ? `طُلبت ${cairoDay(row.requestedAt)}` : ''}</span>
          </div>
        </div>
      </div>
      {row.adminNote && (
        <p className="mt-2 rounded-lg bg-gray-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-gray-600"><b className="text-gray-500">ملاحظات: </b>{row.adminNote}</p>
      )}
    </div>
  );
}
