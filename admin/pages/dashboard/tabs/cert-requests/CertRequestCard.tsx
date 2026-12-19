// One request on «الشهادات الخارجية» (redesigned 29 Nov 2026, the owner): the client on top — the name opens their page — with the row's actions (تعديل، تواصل،
// واتساب، دفع), then the certificate, the money (no payment method under the price) and the five buttons that move it, the last move (who and when) and the
// last contact with the client. Stacked on a phone, side by side on a wide screen — nothing behind a sideways scroll.
import { MaskedId } from '../../../../components/MaskedId';
import { Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { cairoDay } from '../../../../../shared/cairoDate';
import { API_BASE } from '../../../../lib/api/base';
import { missingCertData } from '../CertDataModal';
import { EnglishNameSourceBadge } from '../../../../components/EnglishNameSourceBadge';
import { hasAddress } from './ShippingDialog';
import { LastContactLine, MoveButtons, RowActions, StatusChangeLine, WantedButton } from './CertDeskParts';
import { branchName, cardFigures, NATIONALITIES, num, photoViewUrl, statusMetaOf, UNPAID, type CertRow, type CertStatus } from './certRequestModel';
import { phoneShown, telHref } from '../../../../../shared/phoneDisplay';

type Props = {
  row: CertRow;
  /** The label of this request's certificate type (the catalogue's). */
  typeLabel: string;
  chosen: boolean; onToggle: () => void;
  busy: boolean;
  canManage: boolean; canDelete: boolean;
  /** A button: «في الشحن» opens the dialog that takes the address and the governorate, the others move it at once. */
  onMove: (status: CertStatus) => void;
  onComplete: () => void; onEdit: () => void; onRemove: () => void;
  onContact: () => void; onWhatsApp: () => void; onPay: () => void; onAddress: () => void; onWanted: () => void;
  /** Not the first of this client's certificates: the name is above, once. */
  follows: boolean;
};

const IN_WAREHOUSE: CertStatus[] = ['in_warehouse', 'issued', 'at_branch'];
const PHOTOS = [['personal', 'الصورة الشخصية'], ['id', 'صورة الهوية'], ['qualification', 'صورة المؤهل']] as const;

export function CertRequestCard({ row, typeLabel, chosen, onToggle, busy, canManage, canDelete, onMove, onComplete, onEdit, onRemove, onContact, onWhatsApp, onPay, onAddress, onWanted, follows }: Props) {
  const navigate = useNavigate();
  const meta = statusMetaOf(row);
  const missing = missingCertData(row);
  const { price, share, start, end } = cardFigures(row);
  const unpaid = UNPAID.includes(row.status);
  const openClient = () => { if (row.subscriberId) navigate(`/client/${row.clientCode || row.subscriberId}`); };
  const onFile = { personal: row.personalPhotoUrl, id: row.idPhotoUrl, qualification: row.qualificationPhotoUrl };
  return (
    <div className={`rounded-2xl border text-xs shadow-sm ${follows ? 'ms-6 ' : ''}${chosen ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'} hover:border-amber-200`} data-testid="cert-row">
      {/* The client and what can be done with them */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-100 px-3 py-2">
        <input type="checkbox" checked={chosen} onChange={onToggle} aria-label={`تحديد شهادة ${row.subscriberName}`} />
        {follows ? <span className="text-[11px] font-bold text-gray-400">↳ شهادة تانية لنفس العميل</span> : <div className="min-w-0">
          <button type="button" onClick={openClient} disabled={!row.subscriberId} data-testid="cert-client-name"
            className="truncate text-right text-sm font-extrabold text-gray-900 hover:text-primary-700 hover:underline disabled:no-underline">{row.subscriberName || '—'}</button>
          <div className="flex flex-wrap items-center gap-1 text-[10px]">
            {row.subscriberPhone && <a href={telHref(row.subscriberPhone)} dir="ltr" className="font-bold text-blue-600 hover:underline">{phoneShown(row.subscriberPhone)}</a>}
            {row.clientCode && <span className="rounded bg-gray-100 px-1.5 font-bold text-gray-500" dir="ltr">{row.clientCode}</span>}
            <span className="rounded bg-teal-50 px-1.5 font-bold text-teal-700">{branchName(row.branch)}</span>
            {row.ownerName && <span className="rounded bg-indigo-50 px-1.5 font-bold text-indigo-700">{row.ownerName}</span>}
          </div>
        </div>}
        <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${meta.badge}`} data-testid="cert-status">{meta.label}</span>
        <div className="ms-auto flex items-center gap-1">
          {IN_WAREHOUSE.includes(row.status) && <WantedButton wanted={row.wanted} by={row.wantedBy} busy={busy} onToggle={onWanted} />}
          <RowActions phone={row.subscriberPhone} onEdit={canManage ? onEdit : undefined} onContact={row.subscriberId ? onContact : undefined}
            onWhatsApp={onWhatsApp} onPay={row.subscriberId ? onPay : undefined} payLabel={row.remaining ? `دفع ${num(row.remaining)}` : 'دفع'}
            onAddress={onAddress} addressKnown={hasAddress(row)} />
          {canManage && canDelete && (
            <button onClick={onRemove} disabled={busy} title="حذف الشهادة (للمديرين)" aria-label="حذف الشهادة"
              className="rounded-lg p-1.5 text-red-500 transition hover:bg-red-50 hover:text-red-700"><Trash2 size={14} /></button>
          )}
        </div>
      </div>

      <div className="grid gap-3 p-3 md:grid-cols-2 xl:grid-cols-[1.7fr_0.9fr_1.4fr]">
        {/* The certificate */}
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-lg bg-amber-100 px-2 py-0.5 font-extrabold text-amber-800">{typeLabel}</span>
            {row.courseTitle ? <span className="font-bold text-gray-700">{row.courseTitle}</span> : <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-600">من غير كورس</span>}
            <span className="text-[10px] text-gray-500">{row.nationality ? NATIONALITIES[row.nationality] || row.nationality : 'الجنسية غير محددة'}</span>
          </div>
          {!row.nameAr && !row.nameEn && row.nameSuggested ? (
            <div className="text-gray-800">{row.nameSuggested} <span className="text-[10px] text-gray-400">(من اسم العميل)</span></div>
          ) : !row.nameAr && !row.nameEn ? (
            <span className="inline-block rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-600">⚠️ اسم فارغ — محتاج الاسم ثلاثي</span>
          ) : (
            <div className="flex flex-wrap gap-x-3 text-gray-800">
              <span>{row.nameAr || '—'}</span>
              {/* A separator in the text itself: two bare spans read «تجربة كلود الأولTEST QA Claude One» wherever the text is copied or read out (18 Dec 2026). */}
              {row.nameEn && <span className="text-gray-300"> · </span>}
              {row.nameEn && <span className="text-gray-500" dir="ltr">{row.nameEn}</span>}
              {row.nameEn && <EnglishNameSourceBadge source={row.nameEnSource} onCorrect={canManage ? onEdit : undefined} />}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-gray-600">
            {row.idNumber && <MaskedId value={row.idNumber} canReveal={canManage} />}
            {(start || end) && (
              <span className={row.courseStartDate || row.courseEndDate ? '' : 'text-gray-400'} title={row.courseStartDate ? '' : 'من السيستم — اتأكد منه'}>{start || '؟'} ← {end || '؟'}</span>
            )}
            {/* The pictures open through the system (the Drive folder is shared with nobody). */}
            {row.subscriberId && PHOTOS.filter(([kind]) => onFile[kind]).map(([kind, label]) => (
              <a key={kind} href={photoViewUrl(API_BASE, row.subscriberId as string, kind)} target="_blank" rel="noreferrer" className="font-bold text-blue-600 hover:underline">{label}</a>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {missing.length > 0 && <span className="font-bold text-red-600">ناقص: {missing.join('، ')}</span>}
            <button disabled={busy} onClick={onComplete}
              className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 hover:bg-amber-100 disabled:opacity-40">
              {missing.length ? 'تكملة البيانات' : 'تعديل البيانات'}
            </button>
          </div>
        </div>

        {/* The money: the certificate's, then the course's share */}
        <div className="space-y-1 rounded-xl bg-gray-50 p-2">
          <div className="flex items-baseline justify-between gap-2"><span className="text-gray-500">السعر</span><span className="font-extrabold text-primary-700">{num(price)} {price != null ? row.currency : ''}</span></div>
          <div className="flex items-baseline justify-between gap-2"><span className="text-gray-500">المدفوع</span><span className="font-extrabold text-emerald-700">{num(row.paid)}</span></div>
          {!!row.priorPaid && <div className="text-[10px] text-gray-500">منها {num(row.priorPaid)} مدفوع قبل السيستم</div>}
          <div className="h-1.5 overflow-hidden rounded-full bg-gray-200"><div className={`h-full ${row.complete ? 'bg-emerald-500' : 'bg-amber-400'}`} style={{ width: `${share}%` }} /></div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-gray-500">المتبقي</span>
            {row.remaining == null ? <span className="text-[11px] text-amber-700">مفيش سعر في السيستم</span> : !row.complete
              ? <span className="font-extrabold text-red-600">{num(row.remaining)}</span>
              : <span className="text-[11px] font-extrabold text-green-600">مكتمل ✓</span>}
          </div>
          {row.coursePaid && (
            <div className={`text-[10px] font-bold ${row.coursePaid.met ? 'text-emerald-700' : 'text-red-600'}`} data-testid="cert-course-money" title="الشغل بيبدأ لما العميل يدفع 90% من سعر الكورس">
              الكورس: {row.coursePaid.percent === null ? (row.coursePaid.met ? 'اتدفع' : 'مدفوعش') : `${row.coursePaid.percent}%`} ({num(row.coursePaid.paid)} من {num(row.coursePaid.price)})
            </div>
          )}
        </div>

        {/* Where it is, and the buttons that move it — a certificate not yet paid in full does not move */}
        <div className="space-y-1.5">
          {unpaid
            ? <p className="rounded-lg bg-amber-50 px-2 py-1.5 text-[11px] font-bold text-amber-800">الشهادة بتتحرك بعد ما رسومها تتدفع كاملة</p>
            : <MoveButtons status={row.status} busy={busy} onMove={onMove} />}
          {row.status === 'shipped' && (row.governorate || row.shippingAddress) && (
            <div className="rounded-lg bg-cyan-50 px-2 py-1 text-[11px] text-cyan-900" data-testid="cert-shipping-info">
              <b>{row.governorate || '—'}</b>{row.shippedAt ? ` — اتبعتت ${cairoDay(row.shippedAt)}` : ''}<span className="block text-cyan-800">{row.shippingAddress}</span>
            </div>
          )}
          <StatusChangeLine kind="request" id={row.id} last={row.lastChange} />
          {row.requestedAt && <p className="text-[10px] text-gray-400">طُلبت {cairoDay(row.requestedAt)}</p>}
        </div>
      </div>

      <div className="space-y-1.5 px-3 pb-3">
        {!follows && <LastContactLine contact={row.lastContact} />}
        {row.adminNote && <p className="rounded-lg bg-gray-50 px-2.5 py-1.5 text-[11px] leading-relaxed text-gray-600"><b className="text-gray-500">ملاحظات: </b>{row.adminNote}</p>}
      </div>
    </div>
  );
}
