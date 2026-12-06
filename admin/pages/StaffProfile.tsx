import React, { useState, useMemo, useCallback } from 'react';
import { useGoBack } from '../lib/useGoBack';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useSiteData } from '../context/SiteDataContext';
import StaffMessagesPanel from './staff-profile/StaffMessagesPanel';
import StaffTasksPanel from './staff-profile/StaffTasksPanel';
import { useRoundProgress } from './staff-profile/StaffRoundProgress';
import StaffPeriodReport from './staff-profile/StaffPeriodReport';
import StaffBroadcastPanel from './staff-profile/StaffBroadcastPanel';
import StaffAttendancePanel from './staff-profile/StaffAttendancePanel';
import StaffSettingsPanel from './staff-profile/StaffSettingsPanel';
import StaffProfileHero from './staff-profile/StaffProfileHero';
import StaffOverviewTab from './staff-profile/StaffOverviewTab';
import StaffReportsTab from './staff-profile/StaffReportsTab';
import StaffActivityTab from './staff-profile/StaffActivityTab';
import StaffBookingsTab from './staff-profile/StaffBookingsTab';
import { STAFF_TABS, StaffTabBar, buildStaffTabs, type StaffTab } from './staff-profile/staffTabs';
import { useStaffActivity, useStaffProfile } from './staff-profile/useStaffProfileData';
import { confirmDialog } from '../../shared/ui/confirmDialog';
import { useCanDelete } from '../hooks/useCanDelete';

const StaffProfile: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const goBack = useGoBack();
  const { staffMembers, reloadStaffMembers, deleteStaffMember, isAdmin, currentStaff } = useSiteData();
  // Removing an employee is the owner's list's, not every manager's: «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان» (12 Oct 2026).
  const canDelete = useCanDelete();

  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = searchParams.get('tab') as StaffTab | null;
  const [activeTab, setActiveTabState] = useState<StaffTab>(urlTab && STAFF_TABS.includes(urlTab) ? urlTab : 'overview');
  const setActiveTab = (tab: StaffTab) => {
    setActiveTabState(tab);
    setSearchParams(tab === 'overview' ? {} : { tab }, { replace: true });
  };
  const [deleting, setDeleting] = useState(false);

  const { profile, profileLoading, profileError } = useStaffProfile(id);
  const { perf, perfFailed } = useStaffActivity(id);
  const [saveMsg, setSaveMsg] = useState('');
  const notify = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    setSaveMsg(`${type === 'error' ? '❌' : type === 'info' ? 'ℹ️' : '✅'} ${text}`);
    setTimeout(() => setSaveMsg(''), 3500);
  }, []);

  // From the context: staffMembers is empty for the ten roles that cannot read the staff list, and this used to search it alone.
  const staff = useMemo(() => staffMembers.find(s => s.id === id), [staffMembers, id]);
  // A rep on the half-month rounds is paid by the plan (api/lib/roundProgress.js), not by a percentage: the round's card replaces the «عمولة %» lines below.
  const roundProgress = useRoundProgress(id);
  const commissionPct = roundProgress ? 0 : staff?.commissionRate || 0;

  if (!staff) {
    return (
      <div className="min-h-[60vh] flex flex-col items-center justify-center text-center px-4" dir="rtl">
        <p className="text-5xl font-black text-gray-200 mb-4">404</p>
        <h1 className="text-xl font-bold text-gray-700 mb-2">الموظف غير موجود</h1>
        <button onClick={() => navigate('/dashboard/hr')} className="mt-4 bg-primary-600 text-white font-bold px-5 py-2.5 rounded-xl text-sm hover:bg-primary-700 transition">
          العودة للموظفين
        </button>
      </div>
    );
  }

  // Soft-delete (is_active=0) — same superadmin-only endpoint the old EmployeeProfileModal used (api/routes/staff.js DELETE /api/admin/staff/:id).
  const handleDelete = async () => {
    if (currentStaff?.id === staff.id) { setSaveMsg('❌ لا يمكنك حذف حسابك الخاص'); return; }
    if (!await confirmDialog(`حذف ${staff.name} نهائيًا من قائمة الموظفين النشطين؟ سجله وتاريخه المالي يبقى محفوظًا، ويمكن إعادة تفعيله لاحقًا.`)) return;
    setDeleting(true);
    try {
      const ok = await deleteStaffMember(staff.id);
      if (!ok) throw new Error('تعذر حذف الموظف — السبب ظاهر في الإشعار فوق');
      navigate('/dashboard/hr');
    } catch (err: unknown) {
      setDeleting(false);
      setSaveMsg(`❌ ${err instanceof Error ? err.message : 'تعذر حذف الموظف'}`);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50" dir="rtl">
      <StaffProfileHero
        staff={staff} profile={profile} commissionPct={commissionPct}
        canDelete={isAdmin && canDelete && currentStaff?.id !== staff.id} deleting={deleting}
        onBack={() => goBack('/dashboard/hr')} onList={() => navigate('/dashboard/hr')}
        onMessage={() => setActiveTab('messages')} onDelete={() => void handleDelete()}
      />

      <StaffTabBar tabs={buildStaffTabs(profile)} active={activeTab} onChange={setActiveTab} />

      <div className="p-4 md:p-8 max-w-6xl min-w-0 mx-auto space-y-6">
        {activeTab === 'overview' && (
          <StaffOverviewTab staffId={staff.id} staffName={staff.name} profile={profile} loading={profileLoading} error={profileError} notify={notify} />
        )}

        {/* MESSAGES TAB — 1:1 thread + group broadcast composer */}
        {activeTab === 'messages' && (
          <div className="space-y-6">
            <StaffMessagesPanel staffId={staff.id} staffName={staff.name} notify={notify} />
            <StaffBroadcastPanel staffMembers={staffMembers} notify={notify} />
          </div>
        )}

        {activeTab === 'tasks' && <StaffTasksPanel staffId={staff.id} staffName={staff.name} notify={notify} />}

        {activeTab === 'reports' && (
          <div className="mb-6">
            <StaffPeriodReport staffId={staff.id} notify={notify} />
          </div>
        )}
        {['reports', 'activity', 'bookings'].includes(activeTab) && !perf && (
          <p className="text-center text-gray-400 py-10 bg-white rounded-2xl border border-gray-200">
            {perfFailed ? 'تعذّر تحميل أرقام الموظف — حدّث الصفحة' : 'بيحمّل أرقام الموظف…'}
          </p>
        )}
        {activeTab === 'reports' && perf && <StaffReportsTab perf={perf} commissionPct={commissionPct} />}

        {activeTab === 'attendance' && <StaffAttendancePanel staffId={id} />}

        {activeTab === 'activity' && perf && <StaffActivityTab perf={perf} />}

        {activeTab === 'bookings' && perf && <StaffBookingsTab perf={perf} commissionPct={commissionPct} roundProgress={roundProgress} />}

        {activeTab === 'settings' && (
          <StaffSettingsPanel
            staff={staff}
            currentStaff={currentStaff}
            isAdmin={isAdmin}
            reloadStaffMembers={reloadStaffMembers}
            saveMsg={saveMsg}
            setSaveMsg={setSaveMsg}
          />
        )}
      </div>
    </div>
  );
};

export default StaffProfile;
