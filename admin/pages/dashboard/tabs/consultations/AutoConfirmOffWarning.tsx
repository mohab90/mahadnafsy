// «تأكيد الحجز تلقائياً بعد الدفع» off is a likely cause of urgent consultations left «في الانتظار» (17 Dec 2026 live test): the bookings list and the
// settings say so. The setting itself is the owner's; nothing here changes it.
import { AlertTriangle } from 'lucide-react';

/** «تأكيد الحجز تلقائياً بعد الدفع» off: every paid booking waits for a person, the likely cause of urgent requests left «في الانتظار». Said, not switched. */
export const autoConfirmOff = (content: Record<string, string> | undefined): boolean => String(content?.['consultation.auto_confirm'] || '') !== 'true';

export function AutoConfirmOffWarning() {
  return (
    <div role="status" className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold leading-5 text-amber-800">
      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
      <span>«تأكيد الحجز تلقائياً بعد الدفع» مقفول: كل حجز مدفوع بيفضل «في الانتظار» لحد ما حد يأكده بإيده — والعاجلة اللي الموقع بيوعد فيها بالرد خلال ساعة بتتأخر. الإعداد في «إعدادات الاستشارات».</span>
    </div>
  );
}

