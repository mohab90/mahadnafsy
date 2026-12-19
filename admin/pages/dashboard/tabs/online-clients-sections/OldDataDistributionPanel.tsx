import { useState } from 'react';
import { Plus } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { StaffMember, SubscriberItem } from '../../../../types';
import type { SubscriberSavePayload } from '../onlineClientsUtils';
import { BLANK_DISTRIBUTION, planDistribution, type DistributionEntry } from './clientsScreenRules';
import { isCollectionJob } from '../../../../constants/permissions';
import { isWorkingStaff } from '../../../../lib/workingStaff';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

interface Props {
  isDaqqiClientsTab: boolean;
  /** «الدقي» or «التجمع». */
  branchLabel: string;
  branchKey: string;
  staffMembers: StaffMember[];
  /** How many of the matching clients nobody holds, and how many match — from the server. */
  unassignedMatching: number;
  matchingCount: number;
  assignedCounts: Record<string, number> | undefined;
  /** The matching clients nobody holds, from the server's pages (the person's filters kept). */
  loadUnassigned: () => Promise<SubscriberItem[]>;
  patchRows: React.Dispatch<React.SetStateAction<SubscriberItem[]>>;
  reloadSubscribers: () => Promise<void>;
  notify: NotifyFn;
}

/**
 * ── Distribution panel for محلي قديم ── : who takes how many of the old clients nobody holds. The plan and the run are the panel's own, nobody else
 * reads them (they lived in the panel's frame and came down as three values with their setters).
 */
export function OldDataDistributionPanel({ isDaqqiClientsTab, branchLabel, branchKey, staffMembers, unassignedMatching, matchingCount, assignedCounts, loadUnassigned, patchRows, reloadSubscribers, notify }: Props) {
  const [plan, setPlan] = useState<DistributionEntry[]>(BLANK_DISTRIBUTION);
  const [distributing, setDistributing] = useState(false);

  const run = async () => {
    let totalDone = 0; let totalFailed = 0;
    setDistributing(true);
    try {
      const unassigned = await loadUnassigned();
      for (const { staffId, clients } of planDistribution(plan, unassigned)) {
        const staffMember = staffMembers.find(s => s.id === staffId);
        for (const sub of clients) {
          try {
            const updatedSub = { ...sub, assignedCsId: staffId, assignedCsName: staffMember?.name || '' };
            await mysqlAdmin.saveSubscriber(updatedSub as SubscriberSavePayload);
            patchRows(prev => prev.map(s => s.id === sub.id ? updatedSub : s));
            totalDone++;
          } catch { totalFailed++; }
        }
      }
      await reloadSubscribers();
      notify(
        totalFailed > 0 ? 'error' : 'success',
        totalFailed > 0
          ? `تم توزيع ${totalDone} عميل وفشل ${totalFailed}. لم تُخفَ العمليات الفاشلة.`
          : `✅ تم توزيع ${totalDone} عميل على ${isDaqqiClientsTab ? `فريق ${branchLabel}` : 'مسئولي التحصيل'}`
      );
      setPlan(BLANK_DISTRIBUTION);
    } finally { setDistributing(false); }
  };

  const csMembers = isDaqqiClientsTab
    ? staffMembers.filter(s => (branchKey === 'TAGAMOA'
      ? s.role === 'tagamoa_manager' || s.role === 'reception_tagamoa'
      : s.role === 'daqqi_manager' || s.role === 'reception_daqqi'))
    : staffMembers.filter(s => isCollectionJob(s.role) && isWorkingStaff(s));

  return (
    <div className="mb-4 bg-gradient-to-l from-indigo-50 to-violet-50 border border-indigo-200 rounded-2xl p-4 space-y-3">
      <div className="flex items-center gap-2">
        <span className="text-base">📊</span>
        <h4 className="font-extrabold text-indigo-800 text-sm">{isDaqqiClientsTab ? `توزيع العملاء على فريق ${branchLabel}` : 'توزيع العملاء على مسئولي التحصيل'}</h4>
        <span className="text-xs text-indigo-500">({unassignedMatching} غير موزع من أصل {matchingCount})</span>
      </div>
      <div className="space-y-2">
        {plan.map((entry, idx) => (
          <div key={idx} className="flex items-center gap-2 flex-wrap">
            <select value={entry.staffId} onChange={e => setPlan(prev => prev.map((p, i) => i === idx ? { ...p, staffId: e.target.value } : p))}
              className="border border-indigo-200 rounded-xl px-3 py-1.5 text-xs bg-white focus:ring-2 focus:ring-indigo-200 focus:outline-none min-w-[160px]">
              <option value="">{isDaqqiClientsTab ? `— اختر من فريق ${branchLabel} —` : '— اختر مسئول تحصيل —'}</option>
              {csMembers.map(s => <option key={s.id} value={s.id}>{s.name} ({assignedCounts?.[s.id] ?? 0} موزع)</option>)}
            </select>
            <input type="number" min="1" max={unassignedMatching} placeholder="عدد العملاء"
              value={entry.count} onChange={e => setPlan(prev => prev.map((p, i) => i === idx ? { ...p, count: e.target.value } : p))}
              className="border border-indigo-200 rounded-xl px-3 py-1.5 text-xs w-28 focus:ring-2 focus:ring-indigo-200 focus:outline-none" />
            {plan.length > 1 && (
              <button onClick={() => setPlan(prev => prev.filter((_, i) => i !== idx))}
                className="text-red-400 hover:text-red-600 p-1 rounded hover:bg-red-50 text-sm">✕</button>
            )}
          </div>
        ))}
        <div className="flex items-center gap-2 pt-1">
          <button onClick={() => setPlan(prev => [...prev, { staffId: '', count: '' }])}
            className="flex items-center gap-1 text-xs font-bold text-indigo-600 border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-xl transition">
            <Plus size={11} /> إضافة مسئول
          </button>
          <button disabled={distributing || plan.every(e => !e.staffId || !e.count)}
            onClick={() => { void run(); }}
            className="flex items-center gap-1.5 px-4 py-1.5 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 disabled:opacity-50 transition">
            {distributing ? <><span className="w-3 h-3 border-2 border-white/40 border-t-white rounded-full animate-spin" /> جاري...</> : '🚀 توزيع'}
          </button>
        </div>
      </div>
    </div>
  );
}

