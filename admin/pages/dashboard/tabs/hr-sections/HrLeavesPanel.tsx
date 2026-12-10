// Leave requests: filter by status, approve or reject, and file a new one.
//
// Lifted out of HRTab.tsx with its own state — the filter, the list and the
// request form were read by this tab and nothing else.
import { useCallback, useEffect, useState } from 'react';
import { Modal } from '../../../../../shared/ui/Modal';
import { X, Plus, Calendar, CheckCircle, XCircle } from 'lucide-react';
import { adminAuthHeaders } from '../../../../lib/adminAuthHeaders';
import type { StaffMember } from '../../../../types';
import HrLeaveEncashmentModal from './HrLeaveEncashmentModal';
import { getLeaves } from './leavesRequest';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { LEAVE_TYPE_LABELS, leaveTypeLabel, LEAVE_TYPE_COLORS, LEAVE_STATUS_LABELS, LEAVE_STATUS_COLORS } from './hrLabels';

type Notify = (type: 'success' | 'error' | 'info', message: string) => void;
type LeaveRecord = {
  id: string;
  staff_name?: string;
  type: string;
  status: string;
  start_date?: string;
  end_date?: string;
  total_days: number;
  reason?: string;
  approved_by_name?: string;
};

export default function HrLeavesPanel({ notify, staff, version = 0, onChanged }: {
  notify: Notify;
  staff: StaffMember[];
  /** As HrRequestsInbox's: the page's one cue that a leave changed. */
  version?: number; onChanged?: () => void;
}) {
  // ── Leaves state ────────────────────────────────────────────
  const [leavesFilter, setLeavesFilter] = useState<'all' | 'PENDING' | 'APPROVED' | 'REJECTED'>('PENDING');
  const [leaves, setLeaves] = useState<LeaveRecord[]>([]);
  const [loadingLeaves, setLoadingLeaves] = useState(false);
  const [showLeaveForm, setShowLeaveForm] = useState(false);
  const [showEncashment, setShowEncashment] = useState(false);
  // «اضافه اذن او اجازه لموظف محدد» (owner, 2 Dec 2026): HR or the administration records a leave or a permit for the employee they pick; an إذن by the hour
  // names its hours, and «اعتمادها على طول» records it approved in one step (the server's own approval route and its rules).
  const [leaveForm, setLeaveForm] = useState({ staff_id: '', type: 'ANNUAL', start_date: '', end_date: '', start_time: '', end_time: '', reason: '', approve_now: false });
  const isHourPermit = leaveForm.type === 'LATE_PERMIT' || leaveForm.type === 'EARLY_LEAVE';
  const leaveFormReady = !!leaveForm.staff_id && !!leaveForm.start_date && !!leaveForm.end_date && (!isHourPermit || (!!leaveForm.start_time && !!leaveForm.end_time));

  const fetchLeaves = useCallback(async () => {
    setLoadingLeaves(true);
    try {
      const rows = await getLeaves<LeaveRecord[]>(leavesFilter === 'all' ? '' : `?status=${leavesFilter}`);
      setLeaves(Array.isArray(rows) ? rows : []);
    } catch { notify('error', 'تعذر تحميل طلبات الإجازة'); } finally { setLoadingLeaves(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version is the cue to read again
  }, [leavesFilter, notify, version]);
  // After a change: the whole page reads again when it listens, this panel alone when it stands by itself.
  const changed = useCallback(() => { if (onChanged) onChanged(); else void fetchLeaves(); }, [onChanged, fetchLeaves]);

  const changeLeaveType = useCallback(async (leaveId: string, type: string) => {
    try {
      const res = await fetch(`/api/admin/hr/leaves/${leaveId}/type`, { method: 'PUT', credentials: 'include', headers: adminAuthHeaders(true), body: JSON.stringify({ type }) });
      if (res.ok) { notify('success', `اتغيرت لـ${LEAVE_TYPE_LABELS[type]}`); changed(); }
      else { const d = await res.json().catch(() => ({})); notify('error', d.error || 'فشل التعديل'); }
    } catch { notify('error', 'خطأ في الاتصال'); }
  }, [notify, changed]);

  const updateLeaveStatus = useCallback(async (leaveId: string, status: 'APPROVED' | 'REJECTED' | 'CANCELLED') => {
    try {
      const res = await fetch(`/api/admin/hr/leaves/${leaveId}/status`, {
        method: 'PUT', credentials: 'include',
        headers: adminAuthHeaders(true),
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        const answer = await res.json().catch(() => ({})) as { warning?: { message?: string } };
        notify('success', status === 'APPROVED' ? 'تمت الموافقة على الإجازة ✅' : status === 'CANCELLED' ? 'الإجازة اتلغت وأيامها اتشالت من الحضور' : 'تم رفض الإجازة');
        // An annual leave past the year's balance is approved all the same; HR is told.
        if (answer.warning?.message) notify('info', answer.warning.message);
        changed();
      } else { const d = await res.json(); notify('error', d.error || 'فشل التحديث'); }
    } catch { notify('error', 'خطأ في الاتصال'); }
  }, [notify, changed]);

  const submitLeaveRequest = useCallback(async () => {
    if (!leaveFormReady) return;
    const { approve_now: approveNow, start_time: startTime, end_time: endTime, ...rest } = leaveForm;
    try {
      const res = await fetch('/api/admin/hr/leaves', {
        method: 'POST', credentials: 'include',
        headers: adminAuthHeaders(true),
        body: JSON.stringify({ ...rest, ...(isHourPermit ? { start_time: startTime, end_time: endTime } : {}) }),
      });
      const created = await res.json().catch(() => ({})) as { id?: string; error?: string };
      if (!res.ok) { notify('error', created.error || 'فشل الإرسال'); return; }
      setShowLeaveForm(false);
      setLeaveForm({ staff_id: '', type: 'ANNUAL', start_date: '', end_date: '', start_time: '', end_time: '', reason: '', approve_now: false });
      if (approveNow && created.id) {
        await updateLeaveStatus(created.id, 'APPROVED');
        changed(); // a refused approval still leaves the request, waiting
        return;
      }
      notify('success', 'تم تسجيل الطلب ✅');
      changed();
    } catch { notify('error', 'خطأ في الاتصال'); }
  }, [leaveForm, leaveFormReady, isHourPermit, notify, changed, updateLeaveStatus]);

  // The panel only mounts while its tab is open, so mounting is the cue to load.
  useEffect(() => { fetchLeaves(); }, [fetchLeaves]);

  return (
      <div className="space-y-4">
        {/* Filter bar */}
        <div className="flex flex-wrap gap-2 items-center">
          {(['PENDING', 'APPROVED', 'REJECTED', 'all'] as const).map(s => (
            <button key={s} onClick={() => setLeavesFilter(s)} className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${leavesFilter === s ? 'bg-slate-700 text-white border-slate-700' : 'bg-white text-gray-600 border-gray-200 hover:border-slate-400'}`}>
              {s === 'PENDING' ? '⏳ معلق' : s === 'APPROVED' ? '✅ موافق' : s === 'REJECTED' ? '❌ مرفوض' : '📋 الكل'}
            </button>
          ))}
          <button onClick={() => setShowEncashment(true)} className="mr-auto px-4 py-2 bg-amber-600 text-white rounded-xl text-sm font-bold hover:bg-amber-700 transition">بدل رصيد الإجازات</button>
          <button onClick={() => setShowLeaveForm(true)} className=" px-4 py-2 bg-emerald-600 text-white rounded-xl text-sm font-bold hover:bg-emerald-700 transition flex items-center gap-2"><Plus size={14}/> إجازة أو إذن لموظف</button>
        </div>

        {loadingLeaves ? (
          <div className="text-center py-12 text-gray-400">
            <div className="animate-spin w-8 h-8 border-2 border-slate-300 border-t-slate-600 rounded-full mx-auto mb-3"/>
            <p className="text-sm">جاري تحميل طلبات الإجازات...</p>
          </div>
        ) : (
          <div className="space-y-2">
            {leaves.length === 0 ? (
              <div className="text-center py-16 text-gray-400">
                <Calendar size={40} className="mx-auto mb-3 opacity-20"/>
                <p className="text-sm">لا توجد إجازات{leavesFilter !== 'all' ? ` بحالة "${LEAVE_STATUS_LABELS[leavesFilter]}"` : ''}</p>
              </div>
            ) : leaves.map(leave => (
              <div key={leave.id} className="bg-white border border-gray-200 rounded-xl px-4 py-3 flex items-center gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-0.5">
                    <span className="font-bold text-sm text-gray-800">{leave.staff_name || 'موظف'}</span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${LEAVE_TYPE_COLORS[leave.type] || 'bg-gray-100 text-gray-600'}`}>{leaveTypeLabel(leave.type)}</span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${LEAVE_STATUS_COLORS[leave.status] || ''}`}>{LEAVE_STATUS_LABELS[leave.status] || leave.status}</span>
                  </div>
                  <p className="text-xs text-gray-500">{leave.start_date?.slice(0, 10)} — {leave.end_date?.slice(0, 10)} · <strong>{leave.total_days}</strong> {leave.total_days === 1 ? 'يوم' : 'أيام'}</p>
                  {leave.reason && <p className="text-xs text-gray-400 mt-0.5 truncate">{leave.reason}</p>}
                  {leave.approved_by_name && <p className="text-[10px] text-gray-400 mt-0.5">بواسطة: {leave.approved_by_name}</p>}
                </div>
                {/* 10 Dec 2026, the owner: «محتاج اقدر اعدل يوم محسوب انه مرضي او الغيه». */}
                {leave.status === 'APPROVED' && !['PERMISSION', 'LATE_PERMIT', 'EARLY_LEAVE'].includes(leave.type) && (
                  <div className="flex gap-2 shrink-0 items-center">
                    <select value={leave.type} onChange={e => void changeLeaveType(leave.id, e.target.value)} className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs" title="غيّر نوع الإجازة">
                      {['ANNUAL', 'SICK', 'UNPAID', 'MATERNITY', 'EMERGENCY', 'OTHER'].map(type => <option key={type} value={type}>{LEAVE_TYPE_LABELS[type]}</option>)}
                    </select>
                    <button onClick={async () => { if (await confirmDialog('إلغاء الإجازة دي؟ أيامها هتتشال من الحضور.')) void updateLeaveStatus(leave.id, 'CANCELLED'); }} className="px-3 py-1.5 bg-red-100 text-red-700 rounded-lg text-xs font-bold hover:bg-red-200 transition flex items-center gap-1"><XCircle size={12}/> إلغاء</button>
                  </div>
                )}
                {leave.status === 'PENDING' && (
                  <div className="flex gap-2 shrink-0">
                    <button onClick={() => updateLeaveStatus(leave.id, 'APPROVED')} className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 transition flex items-center gap-1"><CheckCircle size={12}/> موافقة</button>
                    <button onClick={() => updateLeaveStatus(leave.id, 'REJECTED')} className="px-3 py-1.5 bg-red-100 text-red-700 rounded-lg text-xs font-bold hover:bg-red-200 transition flex items-center gap-1"><XCircle size={12}/> رفض</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {showEncashment && <HrLeaveEncashmentModal notify={notify} onClose={() => setShowEncashment(false)} />}
        {/* Leave request form modal */}
        {showLeaveForm && (
    <Modal
      open
      onClose={() => setShowLeaveForm(false)}
      title="إجازة أو إذن لموظف"
      icon={<Calendar size={16} />}
      size="sm"
    >
              <div className="space-y-3">
                <select value={leaveForm.staff_id} onChange={e => setLeaveForm(f => ({ ...f, staff_id: e.target.value }))} className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm">
                  <option value="">اختر موظف</option>
                  {staff.filter(s => s.status === 'active').map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <select value={leaveForm.type} onChange={e => setLeaveForm(f => ({ ...f, type: e.target.value }))} className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm">
                  {Object.entries(LEAVE_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className="text-xs text-gray-500 mb-1 block">من تاريخ</label><input type="date" value={leaveForm.start_date} onChange={e => setLeaveForm(f => ({ ...f, start_date: e.target.value }))} className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"/></div>
                  <div><label className="text-xs text-gray-500 mb-1 block">إلى تاريخ</label><input type="date" value={leaveForm.end_date} onChange={e => setLeaveForm(f => ({ ...f, end_date: e.target.value }))} className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"/></div>
                </div>
                {isHourPermit && (
                  <div className="grid grid-cols-2 gap-2">
                    <div><label className="text-xs text-gray-500 mb-1 block">من الساعة</label><input type="time" value={leaveForm.start_time} onChange={e => setLeaveForm(f => ({ ...f, start_time: e.target.value }))} className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"/></div>
                    <div><label className="text-xs text-gray-500 mb-1 block">لحد الساعة</label><input type="time" value={leaveForm.end_time} onChange={e => setLeaveForm(f => ({ ...f, end_time: e.target.value }))} className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"/></div>
                  </div>
                )}
                <textarea placeholder="السبب" value={leaveForm.reason} onChange={e => setLeaveForm(f => ({ ...f, reason: e.target.value }))} rows={3} className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm resize-none"/>
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="checkbox" checked={leaveForm.approve_now} onChange={e => setLeaveForm(f => ({ ...f, approve_now: e.target.checked }))}/>
                  اعتمادها على طول
                </label>
              </div>
              <div className="flex gap-2 mt-4">
                <button onClick={submitLeaveRequest} disabled={!leaveFormReady} className="flex-1 py-2 bg-slate-700 text-white rounded-xl font-bold hover:bg-slate-800 transition disabled:opacity-50">إرسال الطلب</button>
                <button onClick={() => setShowLeaveForm(false)} className="px-4 py-2 bg-gray-100 text-gray-700 rounded-xl hover:bg-gray-200 transition">إلغاء</button>
              </div>
    </Modal>
        )}
      </div>
  );
}
