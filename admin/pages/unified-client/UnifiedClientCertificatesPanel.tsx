import { itemTitle } from '../../lib/itemTitle';
import { useState } from 'react';
import { Award, Ban, Download, Eye, PencilLine, Printer, RotateCcw, Trash2 } from 'lucide-react';
import { CertDataModal, type CertDataRow } from '../dashboard/tabs/CertDataModal';
import { CertificateItem, CertificatePending } from './CertificateItem';
import { CertificatePriorPaid } from './CertificatePriorPaid';
import { clientCertificateCount } from './clientDerived';
import { MaskedId } from '../../components/MaskedId';
import type { Course, ExtraCertificateRequest, SubscriberCertificate, SubscriberItem } from '../../types';
import { useCertificateCatalog } from '../../lib/certificateCatalog';
import { cairoStamp } from '../../../shared/cairoDate';
import { confirmDialog } from '../../../shared/ui/confirmDialog';
import { mysqlAdmin } from '../../lib/mysqlapi';

interface UnifiedClientCertificatesPanelProps {
  subscriber: SubscriberItem;
  courses: Course[];
  certificates: SubscriberCertificate[];
  extraRequests: ExtraCertificateRequest[];
  onViewCertificate: (certificateId: string) => void;
  onRevokeCertificate: (certificateId: string) => void;
  onReissueCertificate: (certificateId: string) => void;
  onDeleteCertificate: (certificateId: string) => void;
  notify?: (type: 'success' | 'error' | 'info', text: string) => void;
  onCertificateDataSaved?: () => void | Promise<void>;
  /** The managers' delete of a request (routes/certificates.js DELETE /admin/certificate-requests/:id, managers only, a paid one refused there). 18 Dec 2026
   *  live test: a request left «بانتظار الدفع» for a course the client no longer held had no way off the client's file. */
  canDeleteRequests?: boolean;
}

function extraStatusClass(status?: string) {
  if (status === 'issued') return 'border-green-200 bg-green-50';
  if (status === 'paid') return 'border-blue-200 bg-blue-50';
  if (status === 'priced') return 'border-amber-200 bg-amber-50';
  return 'border-gray-200 bg-gray-50';
}

function extraStatusBadge(status?: string) {
  if (status === 'issued') return 'bg-green-100 text-green-700';
  if (status === 'paid') return 'bg-blue-100 text-blue-700';
  if (status === 'priced') return 'bg-amber-100 text-amber-700';
  return 'bg-gray-100 text-gray-600';
}

function extraStatusLabel(status?: string) {
  if (status === 'issued') return '✅ صدرت';
  if (status === 'paid') return '💳 مدفوعة';
  if (status === 'priced') return '💰 بانتظار الدفع';
  return '⏳ قيد المراجعة';
}

function nationalityLabel(nationality?: string) {
  if (nationality === 'egyptian') return '🇪🇬 مصري';
  if (nationality === 'non_egyptian_egypt') return '👤 غير مصري مقيم في مصر';
  if (nationality === 'saudi_resident') return '🇸🇦 مقيم في السعودية';
  if (nationality) return '✈️ دولي';
  // Never set: said so, not left blank or taken for one (18 Dec 2026 live test).
  return 'الجنسية: غير محدد';
}

export function UnifiedClientCertificatesPanel({
  subscriber,
  courses,
  certificates,
  extraRequests,
  onViewCertificate,
  onRevokeCertificate,
  onReissueCertificate,
  onDeleteCertificate,
  notify = () => {},
  onCertificateDataSaved = () => {},
  canDeleteRequests = false,
}: UnifiedClientCertificatesPanelProps) {
  const certCatalog = useCertificateCatalog();
  // «زر تعديل لبيانات شهاده العميل» for customer service and collection: the
  // name printed on it, the English name and the national ID (PUT …/client-data).
  const [editing, setEditing] = useState<CertDataRow | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const deleteRequest = async (request: ExtraCertificateRequest) => {
    const paid = Number(request.paidAmount) > 0;
    if (!await confirmDialog({
      title: 'مسح طلب الشهادة',
      message: `مسح «${certCatalog.label(request.type, request.customName)}» من ملف العميل؟${paid ? '\nعليها فلوس — السيستم هيرفض المسح، اعمل استرداد أو انقل الدفعة الأول.' : ''}`,
      confirmLabel: 'امسح الطلب',
    })) return;
    setDeleting(request.id);
    try {
      await mysqlAdmin.deleteCertificateRequest(request.id);
      notify('success', 'اتمسح طلب الشهادة');
      await onCertificateDataSaved();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر مسح الطلب');
    } finally {
      setDeleting(null);
    }
  };
  return (
    <div id="section-certificates" className="space-y-3">
      <div className="flex items-center gap-3 mb-4">
        <div className="w-1 h-5 rounded-full bg-amber-500 flex-shrink-0" />
        <h3 className="font-extrabold text-gray-800 text-sm flex items-center gap-2 flex-1">
          <Award size={14} className="text-amber-500" /> الشهادات
        </h3>
        <span className="text-[11px] font-semibold text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">
          {clientCertificateCount(certificates, extraRequests)}
        </span>
      </div>

      <div className="flex items-center justify-between">
        <p className="font-bold text-gray-700 text-sm">شهادات الكورسات ({certificates.length})</p>
        {/* A certificate is requested from «حجز ودفع» only (the owner, 7 Oct 2026). */}
      </div>

      {certificates.length === 0 ? (
        <div className="text-center py-8 text-gray-400">
          <Award size={36} className="mx-auto mb-2 text-gray-200" />
          <p>لا توجد شهادات</p>
        </div>
      ) : certificates.map((cert) => {
        const certCourse = courses.find((course) => course.id === cert.courseId);
        const isRevoked = cert.status === 'revoked';
        return (
          <div key={cert.id} className={`border rounded-xl p-4 group flex items-start justify-between gap-3 ${isRevoked ? 'border-red-200 bg-red-50' : 'border-emerald-200 bg-emerald-50'}`}>
            <div className="flex gap-3">
              <div className="w-9 h-9 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-base flex-shrink-0">🏆</div>
              <div>
                <p className="font-bold text-emerald-800 text-sm">{cert.isTrack ? '🧭 مسار: ' : ''}{certCourse?.title || itemTitle(cert.courseId, cert.title)}</p>
                <p className="text-xs font-mono bg-emerald-100 inline-block px-2 py-0.5 rounded mt-0.5">{cert.certificateNumber}</p>
                <p className="text-xs text-gray-500 mt-0.5">صدرت في {cairoStamp(cert.issuedAt) || cert.issuedAt}</p>
                <p className={`text-[11px] font-bold mt-1 ${isRevoked ? 'text-red-700' : 'text-emerald-700'}`}>
                  {isRevoked ? `ملغاة${cert.revokeReason ? ` — ${cert.revokeReason}` : ''}` : `سارية — إصدار ${cert.version || 1}`}
                </p>
                {/* «أي شهادة اتطبعت في المعهد لازم يظهر عليها علامة»; and when the client opened theirs from their account. */}
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {cert.printedAt ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                      <Printer size={11} /> اتطبعت في المعهد{cert.printCount && cert.printCount > 1 ? ` (${cert.printCount} مرات)` : ''} — {cert.printedAt.slice(0, 10)}{cert.printedBy ? ` — ${cert.printedBy}` : ''}
                    </span>
                  ) : <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-500">لسه ما اتطبعتش</span>}
                  {cert.downloadedAt ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-bold text-sky-700">
                      <Download size={11} /> العميل شافها ونزّلها من حسابه{cert.downloadCount && cert.downloadCount > 1 ? ` (${cert.downloadCount} مرات)` : ''} — {cert.downloadedAt.slice(0, 10)}
                    </span>
                  ) : <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-500">العميل لسه ما نزّلهاش</span>}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              {!isRevoked && <button
                onClick={() => onViewCertificate(cert.id)}
                className="flex items-center gap-1 px-3 py-1.5 bg-white border border-emerald-300 text-emerald-700 rounded-lg text-xs font-bold hover:bg-emerald-100"
              >
                <Eye size={12} /> عرض
              </button>}
              {isRevoked ? (
                <>
                  <button onClick={() => onReissueCertificate(cert.id)} className="flex items-center gap-1 px-3 py-1.5 bg-white border border-blue-300 text-blue-700 rounded-lg text-xs font-bold hover:bg-blue-50">
                    <RotateCcw size={12} /> إعادة إصدار
                  </button>
                  <button onClick={() => onDeleteCertificate(cert.id)} className="flex items-center gap-1 px-3 py-1.5 bg-white border border-red-300 text-red-700 rounded-lg text-xs font-bold hover:bg-red-50">
                    <Trash2 size={12} /> حذف
                  </button>
                </>
              ) : (
                <button onClick={() => onRevokeCertificate(cert.id)} className="flex items-center gap-1 px-3 py-1.5 bg-white border border-red-300 text-red-700 rounded-lg text-xs font-bold hover:bg-red-50">
                  <Ban size={12} /> إلغاء
                </button>
              )}
            </div>
          </div>
        );
      })}

      {extraRequests.length > 0 && (
        <>
          <p className="font-bold text-gray-700 text-sm mt-4">الشهادات الإضافية ({extraRequests.length})</p>
          {extraRequests.map((request) => {
            // A currency rounding leftover of one unit or less is not owed (api/lib/certificatePayments.js certificateFeeCovered): 579 of 580 reads paid.
            const short = (request.price || 0) - (request.paidAmount || 0);
            const remaining = short <= 1 ? 0 : short;
            return (
              <div key={request.id} className={`border rounded-xl p-4 ${extraStatusClass(request.status)}`}>
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <p className="font-bold text-sm text-gray-900">{certCatalog.label(request.type, request.customName)}</p>
                    <CertificateItem request={request} />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => setEditing({
                      id: request.id, subscriberName: subscriber.name, nameAr: request.nameAr || null, nameEn: request.nameEn || null,
                      idNumber: request.idNumber || null, nationality: request.nationality || null,
                      courseStartDate: request.courseStartDate || null, courseEndDate: request.courseEndDate || null, suggestedStart: null, suggestedEnd: null,
                    })}
                      className="flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-bold text-amber-700 hover:bg-amber-50">
                      <PencilLine size={11} /> تعديل بيانات الشهادة
                    </button>
                    <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${extraStatusBadge(request.status)}`}>
                      {extraStatusLabel(request.status)}
                    </span>
                    {canDeleteRequests && request.status !== 'issued' && (
                      <button type="button" disabled={deleting === request.id} onClick={() => void deleteRequest(request)}
                        className="flex items-center gap-1 rounded-lg border border-red-300 bg-white px-2 py-0.5 text-[11px] font-bold text-red-700 hover:bg-red-50 disabled:opacity-50">
                        <Trash2 size={11} /> مسح الطلب
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-1 text-xs text-gray-700">الاسم على الشهادة: <b>{request.nameAr || '—'}</b>{request.nameEn ? <><span className="text-gray-300"> · </span><span dir="ltr" className="text-gray-500">{request.nameEn}</span></> : <span className="mr-2 text-amber-600">بدون اسم إنجليزي</span>}</p>
                <p className="text-xs text-gray-400 mt-1">طُلبت في {cairoStamp(request.requestedAt) || request.requestedAt}</p>
                <CertificatePending request={request} />
                {request.price && request.price > 0 && (
                  <div className="flex items-center gap-3 mt-1 flex-wrap text-xs">
                    <span className="text-gray-600">السعر: <span className="font-bold">{request.price.toLocaleString('ar-EG-u-nu-latn')} {request.currency || 'ج.م'}</span></span>
                    {request.paidAmount != null && <span className="text-green-700">مدفوع: <span className="font-bold">{request.paidAmount.toLocaleString('ar-EG-u-nu-latn')}</span></span>}
                    {request.paidAmount != null && remaining > 0 && <span className="text-red-600 font-bold">متبقي: {remaining.toLocaleString('ar-EG-u-nu-latn')}</span>}
                    {request.paidAmount != null && remaining <= 0 && <span className="text-emerald-600 font-bold">✅ مكتمل</span>}
                  </div>
                )}
                <CertificatePriorPaid subscriberId={subscriber.id} requestId={request.id} priorPaid={request.priorPaid} currency={request.currency} notify={notify} onSaved={onCertificateDataSaved} />
                <p className="text-xs text-gray-500 mt-0.5">{nationalityLabel(request.nationality)}</p>
                {request.idNumber && <p className="text-xs text-gray-600 mt-0.5">🪪 <MaskedId value={request.idNumber} canReveal={canDeleteRequests} /></p>}
              </div>
            );
          })}
        </>
      )}
      {editing && (
        <CertDataModal row={editing} notify={notify} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void onCertificateDataSaved(); }} />
      )}
    </div>
  );
}
