import { Download, ExternalLink, FileText, MapPin, Pencil, Printer, Share2, Truck } from 'lucide-react';
import { waLink } from '../../../../../shared/links/whatsappLink';
import { cairoDay } from '../../../../../shared/cairoDate';
import { branchLabels, normBranchKey } from '../../../unified-client/constants';
import { SITE, certificateUrl, formPrintUrl } from '../../../../lib/certificateForm';
import { EnglishNameSourceBadge } from '../../../../components/EnglishNameSourceBadge';
import { hasAddress } from '../cert-requests/ShippingDialog';
import { STAGES, downloadedLine, isEdited, isReady, mayMove, movesOf, printedLine, shareText, type Row, type Stage } from './instituteCertificateRules';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import { ClientNameLink } from '../../../../components/ClientNameLink';

const iconBtn = 'inline-flex h-7 w-7 items-center justify-center rounded-md transition';

/** One certificate of «شهادات المعهد»: who, what prints, where it stands, and the six things the desk does with it. The state is the caller's. */
export function InstituteCertificateRow({ row, follows, selected, busy, onToggle, onMove, onShip, onAddress, onPrinted, onEdit, onOpenClient }: {
  row: Row; /** Not the first of this client's certificates: the name is above, once. */ follows: boolean; selected: boolean; busy: boolean;
  onToggle: () => void; onMove: (next: Stage) => void; onShip: () => void; onAddress: () => void; onPrinted: (mode: 'full' | 'form') => void; onEdit: () => void; onOpenClient: () => void;
}) {
  const share = waLink(row.phone, shareText(row));
  const ready = isReady(row);
  const edited = isEdited(row);
  const printed = printedLine(row);
  const downloaded = downloadedLine(row);
  return (
        <tr className={`border-t border-gray-100 align-top hover:bg-amber-50/30 ${selected ? 'bg-amber-50' : ''}`}>
          <td className="px-2 py-2 text-center">
            <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`تحديد شهادة ${row.subscriberName}`} />
          </td>
          <td className="px-2 py-2">
            {follows ? <div className="text-[11px] font-bold text-gray-400">↳ شهادة تانية لنفس العميل</div> : <>
            <div><ClientNameLink id={row.subscriberId} name={row.subscriberName} className="break-words font-bold leading-snug text-gray-800" /></div>
            {row.phone && <div className="text-right text-[11px] text-gray-500" dir="ltr">{phoneShown(row.phone)}</div>}
            <div className="text-[10px] text-gray-400">{row.branch ? branchLabels[normBranchKey(row.branch)] || row.branch : ''}</div>
            </>}
          </td>
          <td className="px-2 py-2">
            <div className="break-words text-[11px] font-bold leading-snug text-indigo-700">{row.isTrack ? '🧭 مسار: ' : ''}{row.courseTitle}</div>
            {row.printed?.name ? (
              <div className="flex flex-wrap items-center gap-1">
                <span dir="ltr" className="break-words font-bold text-gray-800">{row.printed.name}</span>
                <EnglishNameSourceBadge source={row.nameEnSource} onCorrect={onEdit} />
              </div>
            ) : null}
            {row.courseTitleEn && (
              <div dir="ltr" className="break-words text-right text-[11px] text-gray-500">{row.courseTitleEn}{row.printed?.duration ? ` · ${row.printed.duration}` : ''}</div>
            )}
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10px] text-gray-400">
              <span className="font-mono" dir="ltr">{row.code}</span>
              <span>اتصدرت {cairoDay(row.issuedAt)}</span>
              {edited && <span className="font-bold text-amber-700">اتعدّلت يدوياً</span>}
            </div>
            {/* English only: a certificate lacking either is not printed, and says what to add. */}
            {!ready && (
              <div className="mt-0.5 text-[11px] font-bold text-red-600">ناقص: {row.missing.join('، ')} — اضغط «تعديل» وكمّله</div>
            )}
          </td>
          <td className="px-2 py-2">
            {/* «في الشحن» needs the address and the governorate: choosing it opens the shipping dialog instead of moving at once. */}
            <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${STAGES[row.status]?.cls || ''}`} data-testid="institute-status">{STAGES[row.status]?.label || row.status}</span>
            <div className="mt-1 flex flex-wrap gap-1" data-testid="institute-move-buttons">
              {movesOf(row).map(next => (
                <button key={next} type="button" disabled={busy || !mayMove(row, next)} aria-pressed={row.status === next} onClick={() => (next === 'SHIPPED' ? onShip() : onMove(next))} data-testid={`institute-move-${next}`}
                  title={mayMove(row, next) || row.status === next ? STAGES[next].label : `بعد «${STAGES[movesOf(row)[0]].label}»`}
                  className={`rounded-lg border px-1.5 py-0.5 text-[10px] font-bold disabled:cursor-default ${row.status === next ? `border-transparent ${STAGES[next].cls}` : 'border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-40'}`}>{STAGES[next].label}</button>
              ))}
            </div>
            {row.statusBy && <div className="mt-0.5 text-[10px] text-gray-400">{row.statusBy}{row.statusAt ? ` · ${cairoDay(row.statusAt)}` : ''}</div>}
            <button type="button" onClick={onAddress} disabled={busy} data-testid="institute-address" className={`mt-0.5 flex items-center gap-1 rounded-lg border px-1.5 py-0.5 text-[10px] font-bold ${hasAddress(row) ? 'border-cyan-300 bg-cyan-50 text-cyan-800' : 'border-gray-300 text-gray-600'} hover:bg-cyan-100`}>
              <MapPin size={10} /> {hasAddress(row) ? 'العنوان ✓' : 'العنوان والمحافظة'}
            </button>
            {row.governorate && row.shippedAt && (
              <div className="mt-0.5 text-[10px] font-bold text-violet-700" title={row.shippingAddress || ''} data-testid="institute-shipping-line">
                <Truck size={10} className="inline" /> شركة الشحن · {row.governorate} · {row.shippedAt}
              </div>
            )}
            <div className="mt-1 space-y-0.5">
              {printed
                ? <span className="block rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700"><Printer size={10} className="inline" /> {printed}</span>
                : <span className="block text-[10px] text-gray-300">لسه ما اتطبعتش من الشركة</span>}
              {downloaded
                ? <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700"><Download size={10} className="inline" /> {downloaded}</span>
                : <span className="text-[10px] text-gray-300">العميل لسه منزّلهاش</span>}
            </div>
          </td>
          <td className="px-1 py-2">
            {/* Icon buttons, close together; each says what it does when hovered. A certificate that is not ready
                opens the edit dialog instead of doing nothing. */}
            <div className="flex flex-nowrap items-center justify-center gap-1">
              {ready ? (
                <a href={formPrintUrl(SITE, row.code, true)} target="_blank" rel="noreferrer" onClick={() => onPrinted('form')}
                  title="طباعة على النموذج الجاهز — اسم العميل والكورس والمدة فقط"
                  className={`${iconBtn} bg-indigo-600 text-white hover:bg-indigo-700`}><Printer size={13} /></a>
              ) : (
                <button onClick={onEdit} title={`ناقص: ${row.missing.join('، ')} — كمّله الأول`} className={`${iconBtn} bg-gray-200 text-gray-500`}><Printer size={13} /></button>
              )}
              {ready ? (
                <a href={certificateUrl(row.code, true)} target="_blank" rel="noreferrer" onClick={() => onPrinted('full')} title="الشهادة بالتصميم الكامل — PDF أو طباعة"
                  className={`${iconBtn} bg-slate-800 text-white hover:bg-slate-900`}><FileText size={13} /></a>
              ) : (
                <button onClick={onEdit} title={`ناقص: ${row.missing.join('، ')} — كمّله الأول`} className={`${iconBtn} bg-gray-200 text-gray-500`}><FileText size={13} /></button>
              )}
              <button onClick={onEdit} title="تعديل الاسم أو الكورس أو المدة أو المحاضر"
                className={`${iconBtn} border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100`}><Pencil size={13} /></button>
              {share && ready && (
                <a href={share} target="_blank" rel="noreferrer" title="ابعتها للعميل على الواتساب"
                  className={`${iconBtn} bg-emerald-600 text-white hover:bg-emerald-700`}><Share2 size={13} /></a>
              )}
              <button onClick={onOpenClient} title="ملف العميل"
                className={`${iconBtn} border border-gray-200 bg-white text-gray-600 hover:bg-gray-100`}><ExternalLink size={13} /></button>
            </div>
          </td>
        </tr>
  );
}
