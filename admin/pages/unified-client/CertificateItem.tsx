// The course or track an extra certificate is for, and the money recorded on it that waits for the accounts (1 Dec 2026, the owner: «اسم الكورس اللى محجوز عليه
// الشهاده مش بيظهر في حساب العميل»، «دفعات بتتسجل مش بتظهر في حساب الشهاده»). Both come from the server: api/lib/certificateData.js.
import type { ExtraCertificateRequest } from '../../types';

export function CertificateItem({ request }: { request: ExtraCertificateRequest }) {
  return request.courseTitle
    ? <span className="block text-xs font-semibold text-gray-600">{request.bundleId ? 'مسار: ' : 'كورس: '}{request.courseTitle}</span>
    : <span className="block text-xs font-semibold text-amber-600">مش محدد كورس للشهادة دي</span>;
}

export function CertificatePending({ request }: { request: { pendingAmount?: number; currency?: string } }) {
  if (!request.pendingAmount) return null;
  return (
    <p className="mt-1 inline-block rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
      ⏳ متسجل ومستني تأكيد الحسابات: {request.pendingAmount.toLocaleString('ar-EG-u-nu-latn')} {request.currency || 'EGP'}
    </p>
  );
}
