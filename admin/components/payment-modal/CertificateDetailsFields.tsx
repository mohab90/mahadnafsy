// «اسم العميل بالإنجليزي إجباري» (17 Nov 2026) and the course's two dates (23 Nov 2026): what a new certificate request asks the desk — for a certificate paid
// as the main item or added as a row (26 Nov 2026: an added certificate was sent without them and refused).
import type { PaymentModalModel } from './usePaymentModalModel';

export function CertificateDetailsFields({ m }: { m: PaymentModalModel }) {
  const { d, set, certificateDetailsProblem } = m;
  return (
    <div className="mt-2 space-y-1.5 rounded-xl border border-amber-200 bg-amber-50/60 p-2.5">
      <label className="block text-[11px] font-bold text-amber-900">اسم العميل بالإنجليزي <span className="text-red-500">*</span>
        <input type="text" dir="ltr" value={d.nameEn || ''} placeholder="Ahmed Mohamed Ali" onChange={e => set({ nameEn: e.target.value })}
          className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm font-normal ${certificateDetailsProblem ? 'border-red-300 bg-red-50' : 'border-gray-200 bg-white'}`} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[11px] font-bold text-amber-900">بداية الكورس <span className="text-red-500">*</span>
          <input type="date" value={d.courseStartDate || ''} onChange={e => set({ courseStartDate: e.target.value })} data-testid="cert-course-start"
            className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-normal" />
        </label>
        <label className="block text-[11px] font-bold text-amber-900">نهاية الكورس <span className="text-red-500">*</span>
          <input type="date" value={d.courseEndDate || ''} onChange={e => set({ courseEndDate: e.target.value })} data-testid="cert-course-end"
            className="mt-1 w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-normal" />
        </label>
      </div>
      {certificateDetailsProblem && <p className="text-[11px] font-bold text-red-600">{certificateDetailsProblem}</p>}
    </div>
  );
}
