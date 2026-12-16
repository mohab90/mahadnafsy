import { useCallback, useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { cairoDateOnly } from '../../../../../shared/cairoDate';

// The official holidays (13 Dec 2026, the owner: «الجمعه فقط من كل أسبوع ٣ أيام عيد الفطر ٤ أيام عيد الاضحي يوم شم النسيم أول يوم رمضان فقط كدا»). Friday is the
// policy's weekly day off; the four that move with the calendar are entered here each year, by their first day. Nobody is absent on them (api/lib/officialHolidays.js).
type Notify = (type: 'success' | 'error' | 'info', text: string) => void;
type Kind = { key: string; label: string; days: number };
type Holiday = { id: string; kind: string; label: string; first_day: string; days: string[] };

const thisYear = () => Number(cairoDateOnly().slice(0, 4));

export default function OfficialHolidaysPanel({ notify, canManage }: { notify: Notify; canManage: boolean }) {
  const [year, setYear] = useState(thisYear());
  const [kinds, setKinds] = useState<Kind[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [kind, setKind] = useState('');
  const [firstDay, setFirstDay] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const answer = await mysqlAdmin.adminGet<{ kinds: Kind[]; holidays: Holiday[] }>(`/admin/hr/official-holidays?year=${year}`);
      setKinds(answer.kinds || []);
      setHolidays(answer.holidays || []);
    } catch { notify('error', 'تعذر تحميل الإجازات الرسمية'); }
  }, [year, notify]);
  useEffect(() => { load(); }, [load]);

  const missing = kinds.filter(entry => !holidays.some(holiday => holiday.kind === entry.key));

  const add = async () => {
    if (!kind || !firstDay || saving) return;
    setSaving(true);
    try {
      const answer = await mysqlAdmin.adminPost<{ holiday: Holiday & { absencesCleared?: number } }>('/admin/hr/official-holidays', { kind, firstDay });
      const cleared = answer.holiday?.absencesCleared || 0;
      notify('success', cleared ? `اتسجلت الإجازة واتشال ${cleared} غياب كان متسجل في أيامها` : 'اتسجلت الإجازة');
      setKind(''); setFirstDay('');
      await load();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر حفظ الإجازة');
    } finally { setSaving(false); }
  };

  const remove = async (holiday: Holiday) => {
    if (!await confirmDialog(`مسح ${holiday.label} (${holiday.first_day})؟`)) return;
    try { await mysqlAdmin.adminDelete(`/admin/hr/official-holidays/${encodeURIComponent(holiday.id)}`); await load(); }
    catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر المسح'); }
  };

  return (
    <div className="mb-4 space-y-3 rounded-xl border border-emerald-100 bg-emerald-50/40 p-3" data-testid="official-holidays">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-gray-800">الإجازات الرسمية — محدش بيتحسب غايب فيها</h4>
        <select value={year} onChange={event => setYear(Number(event.target.value))} className="border border-gray-200 rounded-lg px-2 py-1 text-xs">
          {[thisYear() - 1, thisYear(), thisYear() + 1].map(option => <option key={option} value={option}>{option}</option>)}
        </select>
      </div>
      <p className="text-xs text-gray-500">الجمعة إجازة كل أسبوع من سياسة الحضور. هنا بتتسجل كل سنة أول يوم في: عيد الفطر (٣ أيام)، عيد الأضحى (٤ أيام)، شم النسيم، أول يوم رمضان.</p>
      <ul className="space-y-1 text-xs">
        {holidays.map(holiday => (
          <li key={holiday.id} className="flex items-center justify-between rounded-lg bg-white px-2 py-1.5">
            <span><b>{holiday.label}</b> · {holiday.days.join('، ')}</span>
            {canManage && <button onClick={() => remove(holiday)} className="text-red-600 font-bold">مسح</button>}
          </li>
        ))}
        {!holidays.length && <li className="text-gray-400">مفيش إجازات متسجلة لسنة {year}.</li>}
      </ul>
      {missing.length > 0 && <p className="text-[11px] text-amber-700">لسه متسجلش لسنة {year}: {missing.map(entry => entry.label).join('، ')}</p>}
      {canManage && missing.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-gray-600">الإجازة
            <select value={kind} onChange={event => setKind(event.target.value)} className="mt-1 block border border-gray-200 rounded-lg px-2 py-1.5">
              <option value="">اختار</option>
              {missing.map(entry => <option key={entry.key} value={entry.key}>{entry.label} ({entry.days} {entry.days > 1 ? 'أيام' : 'يوم'})</option>)}
            </select>
          </label>
          <label className="text-xs text-gray-600">أول يوم
            <input type="date" value={firstDay} min={`${year}-01-01`} max={`${year}-12-31`} onChange={event => setFirstDay(event.target.value)} className="mt-1 block border border-gray-200 rounded-lg px-2 py-1.5" />
          </label>
          <button onClick={add} disabled={!kind || !firstDay || saving} className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold disabled:opacity-50">
            {saving ? 'جارٍ الحفظ...' : 'سجّل الإجازة'}
          </button>
        </div>
      )}
    </div>
  );
}
