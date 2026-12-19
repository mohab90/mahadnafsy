import { Eye, EyeOff, MessageCircle, Phone, Trash2, UserRound, Wallet } from 'lucide-react';
import { cairoDay, cairoDateOnly } from '../../../../../shared/cairoDate';
import { phoneShown, telHref } from '../../../../../shared/phoneDisplay';
import { leadSourceLabel } from '../../../../../shared/leadSourceLabel';
import { LazySelect } from '../../../../components/LazySelect';
import type { Bundle, LeadItem, LeadStatus } from '../../../../types';
import { STATUS_CFG, communicationsNewestFirst } from '../leadUtils';
import { crmStatusLabels } from '../../dashboardShared';
import { courseBadgeLabel, isRawCourse } from './leadCourseLabel';
import { leadStatusLabel } from '../../../../../shared/leadStatuses';

/**
 * The leads table on a phone: one card per lead, drawn for a thumb (23 Nov 2026, «محلي جديد على الموبايل وحش جدا»).
 *
 * The desk table has ten columns and a 52 px strip of 18 px icons; on 375 px the generic stacking (lib/mobileTables.ts) turned each lead into
 * a screen-high list of «label: value» lines with a squeezed source badge and the actions folded into a corner. Here the lead is a name, a
 * number to call, its status, who holds it, and a row of 44 px actions; the rarely used edits (source, branch, courses) sit behind one «تعديل».
 * Every control does what its table cell does — the screen hands the same callbacks in.
 */
type Props = {
  rows: (LeadItem & { _score?: number })[];
  courses: { id: string; title: string }[];
  bundles: Bundle[];
  selectedIds: string[];
  toggleSelect: (id: string) => void;
  canManageLeads: boolean;
  canDelete: boolean;
  isSalesOnly: boolean;
  salesStaff: { id: string; name: string }[];
  sources: string[];
  branchOptions: { id: string; label: string }[];
  branchIdOf: (row: LeadItem) => string;
  sourceMetaOf: (row: LeadItem) => { label: string; color: string } | null;
  updateLead: (item: LeadItem) => void | Promise<boolean>;
  deleteLead: (id: string) => void;
  onBook: (row: LeadItem) => void;
  onProfile: (row: LeadItem) => void;
  onContact: (row: LeadItem) => void;
  onWhatsapp: (row: LeadItem) => void;
  onHistory: (row: LeadItem) => void;
  onToggleHidden: (row: LeadItem) => void;
  onSalesClick?: (salesId: string) => void;
};

const ACTION = 'flex h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border border-gray-200 bg-gray-50 text-[10px] font-bold text-gray-600 active:bg-gray-100';
const FIELD = 'h-11 w-full rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-700';

export function LeadMobileCards(props: Props) {
  const { rows, courses, bundles, selectedIds, toggleSelect, canManageLeads, canDelete, isSalesOnly, salesStaff, sources, branchOptions, updateLead } = props;
  return (
    <ul className="space-y-3" aria-label="العملاء المحتملون">
      {rows.map(row => {
        const picked = selectedIds.includes(row.id);
        const sourceMeta = props.sourceMetaOf(row);
        const interestedCourseIds = [...new Set([...(row.interestedCourseIds || []), ...(row.enrolledCourseId ? [row.enrolledCourseId] : [])])];
        const lastComm = communicationsNewestFirst(row.communications)[0];
        const note = lastComm ? `${cairoDay(lastComm.date)}: ${lastComm.notes}` : (row.notes || row.lastContactNote || '');
        const commCount = row.communicationCount ?? row.communications?.length ?? 0;
        const today = cairoDateOnly();
        const next = row.nextFollowUpDate || '';
        const branchLabel = branchOptions.find(branch => branch.id === props.branchIdOf(row))?.label || row.branch || '';
        return (
          <li key={row.id} className={`rounded-2xl border bg-white p-3 shadow-sm ${picked ? 'border-primary-400 ring-1 ring-primary-300' : 'border-gray-200'} ${row.hidden ? 'opacity-60' : ''}`}>
            <div className="flex items-start gap-2">
              {canManageLeads && (
                <label className="-mr-1 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center" aria-label={`تحديد ${row.name}`}>
                  <input type="checkbox" checked={picked} onChange={() => toggleSelect(row.id)} className="h-5 w-5" />
                </label>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className="break-words text-base font-extrabold text-gray-900">{row.name}</p>
                  <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${STATUS_CFG[row.status as LeadStatus]?.color || 'bg-gray-100 border-gray-200 text-gray-600'}`}>
                    {crmStatusLabels[row.status] || leadStatusLabel(row.status)}
                  </span>
                </div>
                <a href={telHref(row.phone)} dir="ltr" className="mt-1 inline-flex min-h-11 min-w-11 items-center gap-2 text-right font-mono text-base font-bold text-blue-700">
                  <Phone size={16} />{phoneShown(row.phone)}
                </a>
              </div>
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500">
              {sourceMeta
                ? <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${sourceMeta.color}`}>{sourceMeta.label}</span>
                : row.source ? <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600">{leadSourceLabel(row.source)}</span> : null}
              {row.createdAt && <span>{cairoDay(row.createdAt)}</span>}
              {branchLabel && <span>{branchLabel}</span>}
              {next && (
                <span className={`rounded-full border px-2 py-0.5 font-bold ${next < today ? 'border-red-200 bg-red-50 text-red-600' : next === today ? 'border-orange-200 bg-orange-50 text-orange-600' : 'border-blue-200 bg-blue-50 text-blue-600'}`}>
                  متابعة {next}
                </span>
              )}
            </div>

            {interestedCourseIds.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {interestedCourseIds.map(cid => (
                  <span key={cid} className={`max-w-full break-words rounded-full border px-2 py-0.5 text-[11px] ${isRawCourse(cid) ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-blue-200 bg-blue-50 text-blue-700'}`}>
                    {courseBadgeLabel(cid, courses, bundles)}
                  </span>
                ))}
              </div>
            )}
            {note && <p className="mt-2 line-clamp-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-gray-600">{note}</p>}
            {commCount > 0 && (
              <button type="button" onClick={() => props.onHistory(row)} className="mt-1 inline-flex min-h-11 items-center text-xs font-bold text-blue-600">
                {commCount} تواصل — اعرض السجل
              </button>
            )}

            {!isSalesOnly && (
              <div className="mt-2">
                {row.assignedSalesId && row.assignedSalesName && (
                  props.onSalesClick
                    ? <button type="button" onClick={() => props.onSalesClick?.(row.assignedSalesId!)} className="mb-1 inline-flex min-h-11 items-center gap-1 text-xs font-bold text-primary-700"><UserRound size={14} />{row.assignedSalesName}</button>
                    : <p className="mb-1 flex items-center gap-1 text-xs font-bold text-primary-700"><UserRound size={14} />{row.assignedSalesName}</p>
                )}
                {canManageLeads && (
                  <LazySelect aria-label="السيلز" value={row.assignedSalesId || ''} className={FIELD} onChange={event => {
                    const rep = salesStaff.find(item => item.id === event.target.value);
                    updateLead({ ...row, assignedSalesId: event.target.value || null, assignedSalesName: rep?.name || '' });
                  }}>
                    <option value="">— بلا مندوب —</option>
                    {salesStaff.map(rep => <option key={rep.id} value={rep.id}>{rep.name}</option>)}
                  </LazySelect>
                )}
              </div>
            )}

            {canManageLeads && (
              <details className="mt-2 rounded-xl border border-gray-100 bg-gray-50/60">
                <summary className="flex min-h-11 cursor-pointer items-center px-3 text-xs font-bold text-gray-600">تعديل المصدر والفرع والكورسات</summary>
                <div className="space-y-2 px-3 pb-3">
                  <LazySelect aria-label="المصدر" value={row.source || ''} className={FIELD} onChange={event => updateLead({ ...row, source: event.target.value })}>
                    <option value="">تغيير المصدر...</option>
                    {sources.map(src => <option key={src} value={src}>{leadSourceLabel(src)}</option>)}
                  </LazySelect>
                  <LazySelect aria-label="الفرع" value={props.branchIdOf(row)} className={FIELD}
                    onChange={event => updateLead({ ...row, branch: (event.target.value || undefined) as LeadItem['branch'] })}>
                    <option value="">— الفرع —</option>
                    {branchOptions.map(branch => <option key={branch.id} value={branch.id}>{branch.label}</option>)}
                  </LazySelect>
                  {interestedCourseIds.length < 10 && (
                    <LazySelect aria-label="إضافة كورس أو باقة" value="" className={FIELD} onChange={event => {
                      if (!event.target.value) return;
                      updateLead({ ...row, interestedCourseIds: [...new Set([...interestedCourseIds, event.target.value])] });
                    }}>
                      <option value="">+ إضافة كورس / باقة</option>
                      {bundles.length > 0 && (
                        <optgroup label="الباقات">
                          {bundles.filter(b => !interestedCourseIds.includes(`bundle:${b.id}`) && !interestedCourseIds.includes(b.id)).map(b => <option key={b.id} value={`bundle:${b.id}`}>{b.title}</option>)}
                        </optgroup>
                      )}
                      <optgroup label="الكورسات">
                        {courses.filter(c => !interestedCourseIds.includes(c.id)).map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                      </optgroup>
                    </LazySelect>
                  )}
                  {interestedCourseIds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {interestedCourseIds.map(cid => (
                        <button key={cid} type="button" onClick={() => updateLead({ ...row, interestedCourseIds: interestedCourseIds.filter(x => x !== cid) })}
                          className="min-h-11 rounded-full border border-gray-200 bg-white px-3 text-xs text-gray-600">
                          {courseBadgeLabel(cid, courses, bundles)} ×
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </details>
            )}

            <div className={`mt-3 grid gap-2 ${canManageLeads ? 'grid-cols-3' : 'grid-cols-2'}`}>
              <button type="button" onClick={() => props.onProfile(row)} className={ACTION}><UserRound size={16} />ملف العميل</button>
              {canManageLeads && <button type="button" onClick={() => props.onContact(row)} className={`${ACTION} text-blue-700`}><Phone size={16} />تسجيل تواصل</button>}
              <button type="button" onClick={() => props.onWhatsapp(row)} className={`${ACTION} text-green-700`}><MessageCircle size={16} />واتساب</button>
              {canManageLeads && <button type="button" onClick={() => props.onBook(row)} className={`${ACTION} text-emerald-700`}><Wallet size={16} />حجز ودفع</button>}
              {canManageLeads && <button type="button" onClick={() => props.onToggleHidden(row)} className={ACTION}>{row.hidden ? <Eye size={16} /> : <EyeOff size={16} />}{row.hidden ? 'إظهار' : 'إخفاء'}</button>}
              {canManageLeads && !isSalesOnly && canDelete && <button type="button" onClick={() => props.deleteLead(row.id)} className={`${ACTION} text-red-600`}><Trash2 size={16} />حذف</button>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
