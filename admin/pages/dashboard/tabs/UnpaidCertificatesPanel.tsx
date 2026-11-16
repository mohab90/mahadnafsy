import { useEffect, useState } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { phoneShown } from '../../../../shared/phoneDisplay';

type Row = Record<string, string | number | null>;
type Answer = { summary: Record<string, number>; request_nothing_paid: Row[]; request_part_paid: Row[]; request_payment_gone: Row[]; institute_unpaid: Row[] };

const CAUSES: { key: keyof Omit<Answer, 'summary'>; title: string; hint: string }[] = [
  { key: 'request_nothing_paid', title: 'طلبات شهادة اتصدرت وماتدفعش منها حاجة', hint: 'الطلب عدّى مرحلة الدفع من غير أي مبلغ.' },
  { key: 'request_part_paid', title: 'طلبات اتصدرت ومدفوع منها جزء', hint: 'اتصدرت قبل ما تتدفع كاملة — باقي المبلغ ظاهر.' },
  { key: 'request_payment_gone', title: 'طلبات مدفوعة على الورق لكن الدفعات اتلغت', hint: 'الدفعة اتلغت أو اتردت أو لسه مستنية تأكيد.' },
  { key: 'institute_unpaid', title: 'شهادات معهد لعميل مدفعش للكورس', hint: 'مفيش دفعة مؤكدة للكورس ولا «مدفوع قبل السيستم».' },
];

/** «شهادات من غير سداد»: what went out with nothing (or not all) paid, by cause — the audit tool's queries behind a screen (16 Nov 2026, the owner). */
export function UnpaidCertificatesPanel() {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    mysqlAdmin.adminGet<Answer>('/admin/certificates/unpaid')
      .then(data => { if (alive) setAnswer(data); })
      .catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : 'تعذّر تحميل القايمة'); });
    return () => { alive = false; };
  }, []);
  if (error) return <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-bold text-red-700">{error}</p>;
  if (!answer) return <div className="flex justify-center p-10 text-gray-400"><Loader2 className="animate-spin" /></div>;
  const total = Object.values(answer.summary).reduce((sum, count) => sum + count, 0);
  return (
    <div className="space-y-4" dir="rtl">
      <p className="flex items-center gap-2 text-sm font-bold text-gray-700"><ShieldAlert size={16} className="text-amber-600" />{total ? `${total} حالة محتاجة متابعة` : 'مفيش شهادة طلعت من غير سداد.'}</p>
      {CAUSES.map(cause => (answer[cause.key].length ? (
        <section key={cause.key} className="rounded-2xl border border-amber-200 bg-amber-50/40 p-3">
          <h4 className="text-sm font-extrabold text-amber-900">{cause.title} <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[11px]">{answer[cause.key].length}</span></h4>
          <p className="mb-2 text-[11px] text-amber-800">{cause.hint}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-right text-gray-500"><th className="p-1.5">العميل</th><th className="p-1.5">الكود</th><th className="p-1.5">الشهادة</th><th className="p-1.5">السعر</th><th className="p-1.5">المدفوع</th><th className="p-1.5">الحالة</th></tr></thead>
              <tbody>
                {answer[cause.key].map((row, index) => (
                  <tr key={String(row.request_id || row.completion_id || index)} className="border-t border-amber-100">
                    <td className="p-1.5 font-bold">{row.client || '—'}{row.phone ? <span className="mr-1 font-normal text-gray-400" dir="ltr">{phoneShown(row.phone)}</span> : null}</td>
                    <td className="p-1.5 font-mono">{row.client_code || '—'}</td>
                    <td className="p-1.5 font-mono">{String(row.certificate_code || row.type || '—')}</td>
                    <td className="p-1.5">{row.price != null ? `${Number(row.price).toLocaleString('ar-EG-u-nu-latn')} ${row.currency || ''}` : '—'}</td>
                    <td className="p-1.5">{row.paid_amount != null ? Number(row.paid_amount).toLocaleString('ar-EG-u-nu-latn') : '0'}</td>
                    <td className="p-1.5">{String(row.status || row.delivery_status || '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null))}
    </div>
  );
}
