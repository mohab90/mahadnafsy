import React, { useMemo, useState, useCallback, useEffect } from 'react';
import { cairoMonthOnly } from '../../../../shared/cairoDate';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Users, Briefcase, Search, UserPlus,
  CalendarCheck, Wallet, UserCheck, UserX, Layers, GraduationCap, Settings2, ClipboardList,
} from 'lucide-react';
import { useSiteData } from '../../../context/SiteDataContext';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { useRememberedState } from '../../../lib/rememberedState';
import type { StaffMember } from '../../../types';
import { hasPermission, type PermissionKey, type RoleKey } from '../../../constants/permissions';
import StaffOnboardModal, { type OnboardResult } from './hr-sections/StaffOnboardModal';
import HrAppraisalsPanel from './hr-sections/HrAppraisalsPanel';
import HrDisciplinaryPanel from './hr-sections/HrDisciplinaryPanel';
import HrResignationsPanel from './hr-sections/HrResignationsPanel';
import HrPayrollPanel from './hr-sections/HrPayrollPanel';
import HrPolicyPanel from './hr-sections/HrPolicyPanel';
import HrStaffBasicsPanel from './hr-sections/HrStaffBasicsPanel';
import HrMonthSheet from './hr-sections/HrMonthSheet';
import HrInstructorPayPanel from './hr-sections/HrInstructorPayPanel';
import HrStaffCard, { type StaffBasics, type StaffMonth, type StaffBoardRow } from './hr-sections/HrStaffCard';
import StaffMessageDialog from './hr-sections/StaffMessageDialog';
import { canPreviewAccounts, previewUrl } from '../../../lib/previewMode';
import { SalaryPayoutDialog } from './financial/SalaryPayoutDialog';
import { departmentOfRole, departmentRank, isLecturerRole } from '../../../../shared/staffDepartment';
import { roleLabel } from '../../../constants/permissions';

// «خلي الاساسي لما افتح هو دليل الموظفين … الحضور مع كشف المرتبات في تاب واحدة». The tabs: the directory, attendance and payroll, the HR settings (the bonus plan, the salary,
// fingerprint and target of each employee, the attendance policy), the lecturers' pay, and the appraisals and notices. «الطلبات والإجازات» is a page of its own
// (hr_requests), the performance table is «أداء الموظفين» (staff_performance), the applicants and the interviews have their own entries — and every old address still opens
// the place that holds it now.
const HR_SECTIONS = ['directory', 'attendance', 'settings', 'lecturers', 'records'] as const;
type HrSection = typeof HR_SECTIONS[number];
const SECTION_ALIASES: Record<string, HrSection> = { payroll: 'attendance', basics: 'settings', bonuses: 'settings', performance: 'records', recruitment: 'records' };
/** Sections that moved out of this screen: their old addresses go to the menu entry that has them. */
const MOVED_SECTIONS: Record<string, string> = { requests: '/dashboard/hr_requests', leaves: '/dashboard/hr_requests' };
/** The sections that show pay or the HR settings. */
const PAY_SECTIONS = new Set<HrSection>(['attendance', 'settings', 'lecturers']);
const sectionFor = (param?: string): HrSection =>
  (HR_SECTIONS as readonly string[]).includes(param || '') ? param as HrSection : SECTION_ALIASES[param || ''] || 'directory';

const JobPostingsPanel = React.lazy(() => import('./JobPostingsPanel'));
const OnboardingPanel = React.lazy(() => import('./hr-sections/OnboardingPanel'));
const HrBonusPlanPanel = React.lazy(() => import('./hr-sections/HrBonusPlanPanel'));

const STAFF_PAGE = 50;

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
interface Props { notify: NotifyFn; }


const HrTab: React.FC<Props> = ({ notify }) => {
  const navigate = useNavigate();
  const { staffMembers, reloadStaffMembers, isAdmin, currentStaff } = useSiteData();
  // From the context: staffMembers is empty for the ten roles that cannot read
  // the staff list, and this used to search it alone.
  // Writing to an employee is manage_hr on the server (the same gate as the thread on their file).
  const canManageHr = isAdmin || Boolean(currentStaff && hasPermission({
    role: currentStaff.role as RoleKey,
    permissions: currentStaff.permissions as PermissionKey[] | undefined,
  }, 'manage_hr'));
  const canManageFinance = isAdmin || Boolean(currentStaff && hasPermission({
    role: currentStaff.role as RoleKey,
    permissions: currentStaff.permissions as PermissionKey[] | undefined,
  }, 'manage_financial'));

  // The two staff actions have different gates on the server, so they get
  // different gates here rather than one shared "can I manage HR".
  //
  // Someone holding only view_hr could see both buttons. The routes refuse
  // them, so nothing was exposed — but a button that always errors is its own
  // bug, and it invites people to keep trying.
  //
  // POST /api/admin/staff requires manage_staff.
  const canAddStaff = isAdmin || Boolean(currentStaff && hasPermission({
    role: currentStaff.role as RoleKey,
    permissions: currentStaff.permissions as PermissionKey[] | undefined,
  }, 'manage_staff'));

  // PUT /api/admin/hr/payroll/:runId/status accepts either permission.
  const canManagePayroll = canManageFinance || Boolean(currentStaff && hasPermission({
    role: currentStaff.role as RoleKey,
    permissions: currentStaff.permissions as PermissionKey[] | undefined,
  }, 'manage_hr'));

  // No gate for deletion, because there is no delete button to gate. The audit
  // report claimed one was visible to anyone holding view_hr; there is none in
  // this screen at all.
  const [showAddStaff, setShowAddStaff] = useState(false);
  // «صرف»: the employee whose approved salary is being paid out of a box.
  const [paying, setPaying] = useState<{ id: string; name: string } | null>(null);
  // The directory first; /dashboard/hr/<section> opens that section — the
  // settings hub links «سياسة الحضور والخصومات» straight to attendance.
  const { param: sectionParam } = useParams<{ param?: string }>();
  // The pay — the attendance-and-salaries sheet, the HR settings, the lecturers' pay — is the administration's and the HR manager's (manage_hr) only (7 Dec 2026,
  // the owner: «المرتبات واعدادات الموارد دي خاصه بالادارة فقط ومدير الموارد البشرية»); the server refuses it to anyone else (api/lib/branchHr.js seesHrPay).
  const seesPay = canManageHr;
  const [subTab, setSubTab] = useState<HrSection>(() => { const wanted = sectionFor(sectionParam); return !seesPay && PAY_SECTIONS.has(wanted) ? 'directory' : wanted; });
  // The old addresses of a section that moved out.
  useEffect(() => { if (MOVED_SECTIONS[sectionParam || '']) navigate(MOVED_SECTIONS[sectionParam || ''], { replace: true }); }, [sectionParam, navigate]);
  const [search, setSearch] = useRememberedState('hr.search', '');
  // The directory draws STAFF_PAGE cards and the rest on request — a long staff list was drawn whole.
  const [staffShown, setStaffShown] = useState(STAFF_PAGE);
  const [roleFilter, setRoleFilter] = useRememberedState('hr.role', 'all');
  const [statusFilter, setStatusFilter] = useRememberedState('hr.status', 'all');
  const perfMonth = cairoMonthOnly();
  const [boardById, setBoardById] = useState<Map<string, StaffBoardRow>>(new Map());
  const [messaging, setMessaging] = useState<{ id: string; name: string } | null>(null);


  // ── Fetch functions ─────────────────────────────────────────


  // Each employee against their own target, and today's attendance (GET /api/admin/hr/performance-board, from the database over every row).
  const fetchPerformance = useCallback(async () => {
    try {
      const payload = await mysqlAdmin.adminGet<{ rows: (StaffBoardRow & { id: string })[] }>(`/admin/hr/performance-board?month=${encodeURIComponent(perfMonth)}`);
      setBoardById(new Map((payload?.rows || []).map(row => [row.id, row])));
    } catch { setBoardById(new Map()); }
  }, [perfMonth]);

  // The card's details: the fingerprint number, branch and pay (staff-basics)
  // and this month's attendance — read once when the directory opens.
  const [basicsById, setBasicsById] = useState<Map<string, StaffBasics>>(new Map());
  const [monthById, setMonthById] = useState<Map<string, StaffMonth>>(new Map());
  useEffect(() => {
    if (subTab !== 'directory') return;
    let cancelled = false;
    const [y, m] = cairoMonthOnly().split('-');
    void Promise.allSettled([
      seesPay ? mysqlAdmin.adminGet<StaffBasics[]>('/admin/hr/staff-basics') : Promise.resolve([] as StaffBasics[]),
      mysqlAdmin.adminGet<StaffMonth[]>(`/admin/hr/attendance/summary?month=${parseInt(m, 10)}&year=${y}`),
    ]).then(([basics, month]) => {
      if (cancelled) return;
      if (basics.status === 'fulfilled' && Array.isArray(basics.value)) setBasicsById(new Map(basics.value.map(row => [row.id, row])));
      if (month.status === 'fulfilled' && Array.isArray(month.value)) setMonthById(new Map(month.value.map(row => [row.id, row])));
    });
    return () => { cancelled = true; };
  }, [subTab, seesPay]);

  // ── Side effects ─────────────────────────────────────────────
  useEffect(() => {
    if (subTab === 'directory') fetchPerformance();
  }, [subTab, fetchPerformance]);

  // ── Actions ──────────────────────────────────────────────────


  // Memoized because `|| []` mints a fresh array on every render whenever
  // staffMembers is nullish, which defeated the three memos below entirely —
  // they listed safeStaff as a dependency and so recomputed every render.
  const allStaff = useMemo<StaffMember[]>(() => staffMembers || [], [staffMembers]);
  // 3 Nov 2026: the lecturers (paid by the lecture) are not employees of the directory; they have their own tab, «المحاضرين».
  const safeStaff = useMemo(() => allStaff.filter(s => !isLecturerRole(s.role)), [allStaff]);

  // By department — sales, collection, Dokki, the administrative departments, customer service, the rest — and by name inside each.
  const filtered = useMemo(() => safeStaff.filter(s => {
    if (statusFilter !== 'all' && s.status !== statusFilter) return false;
    if (roleFilter !== 'all' && s.role !== roleFilter) return false;
    if (search) { const q = search.toLowerCase(); return s.name.toLowerCase().includes(q) || (s.email || '').toLowerCase().includes(q) || (s.phone || '').includes(q); }
    return true;
  }).sort((a, b) => departmentRank(departmentOfRole(a.role)) - departmentRank(departmentOfRole(b.role)) || a.name.localeCompare(b.name, 'ar')),
  [safeStaff, search, roleFilter, statusFilter]);

  const departmentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const member of filtered) counts.set(departmentOfRole(member.role), (counts.get(departmentOfRole(member.role)) || 0) + 1);
    return counts;
  }, [filtered]);
  useEffect(() => { setStaffShown(STAFF_PAGE); }, [search, roleFilter, statusFilter]);
  const shownStaff = useMemo(() => filtered.slice(0, staffShown), [filtered, staffShown]);

  const stats = useMemo(() => {
    const active = safeStaff.filter(s => s.status === 'active');
    const byRole: Record<string, number> = {};
    active.forEach(s => { byRole[s.role] = (byRole[s.role] || 0) + 1; });
    return { total: safeStaff.length, active: active.length, inactive: safeStaff.length - active.length, byRole };
  }, [safeStaff]);

  // A staff editor used to sit here — selectedMember, handleSave, handleDelete —
  // none of it reachable: the state was set by a performance-table row that no
  // panel read. It was a stale copy of StaffProfile.tsx, which is the editor
  // users actually get, linked from the directory grid below. Removed rather
  // than carried into the split, where one dead block becomes three dead files.

  const uniqueRoles = [...new Set(safeStaff.map(s => s.role))];

  return (
    <div className="space-y-5" dir="rtl">
      <div className="overflow-hidden rounded-2xl bg-gradient-to-bl from-slate-800 via-slate-700 to-indigo-900 text-white shadow-lg shadow-slate-900/10">
        <div className="flex flex-wrap items-center justify-between gap-4 p-5 pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              <Briefcase size={20} />
            </span>
            <div>
              <h2 className="text-xl font-bold leading-tight">إدارة الموارد البشرية</h2>
              <p className="mt-0.5 text-sm text-slate-300">{seesPay ? 'ملفات الموظفين · الرواتب · التارجت · الحضور' : 'ملفات الموظفين · التقييمات والإجراءات'}</p>
            </div>
          </div>
          {canAddStaff && (
            <button type="button" onClick={() => setShowAddStaff(true)}
              className="flex items-center gap-1.5 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-slate-800 shadow-sm transition hover:bg-slate-100">
              <UserPlus size={15} /> إضافة موظف جديد
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-px border-t border-white/10 bg-white/10 sm:grid-cols-4">
          {[
            { label: 'إجمالي الموظفين', v: stats.total, Icon: Users, tone: 'text-slate-200' },
            { label: 'نشطون', v: stats.active, Icon: UserCheck, tone: 'text-emerald-300' },
            { label: 'غير نشطين', v: stats.inactive, Icon: UserX, tone: stats.inactive > 0 ? 'text-amber-300' : 'text-slate-400' },
            { label: 'أدوار مختلفة', v: Object.keys(stats.byRole).length, Icon: Layers, tone: 'text-sky-300' },
          ].map(({ label, v, Icon, tone }) => (
            <div key={label} className="bg-slate-800/80 px-4 py-3.5">
              <div className="flex items-center gap-1.5">
                <Icon size={13} className={tone} />
                <span className="text-[11px] text-slate-300">{label}</span>
              </div>
              <div className={`mt-1 text-2xl font-black tabular-nums ${tone}`}>{v}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-gray-200 bg-white p-1.5">
        {([
          ['directory', 'دليل الموظفين', Users],
          ['attendance', 'الحضور والمرتبات', CalendarCheck],
          ['settings', 'إعدادات الموارد البشرية', Settings2],
          ['lecturers', 'المحاضرين', GraduationCap],
          ['records', 'التقييمات والإجراءات', ClipboardList],
        ] as const).filter(([key]) => seesPay || !PAY_SECTIONS.has(key)).map(([key, label, Icon]) => (
          <button key={key} type="button" onClick={() => setSubTab(key)}
            aria-current={subTab === key ? 'page' : undefined}
            className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-bold transition-colors ${
              subTab === key
                ? 'bg-slate-800 text-white shadow-sm'
                : 'text-gray-500 hover:bg-slate-50 hover:text-slate-700'
            }`}>
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>

      {subTab === 'directory' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 rounded-2xl border border-gray-200 bg-white p-3">
            <div className="relative flex-1 min-w-[180px]">
              <Search size={14} className="absolute right-3 top-2.5 text-gray-400"/>
              <input type="search" name="hr-staff-search" autoComplete="off" aria-label="بحث في الموظفين" value={search} onChange={e => setSearch(e.target.value)} placeholder="بحث بالاسم أو الإيميل..." className="w-full pr-8 pl-3 py-2 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-slate-400"/>
            </div>
            <select value={roleFilter} onChange={e => setRoleFilter(e.target.value)} className="border border-gray-200 rounded-xl px-3 py-2 text-sm">
              <option value="all">كل الأدوار</option>
              {uniqueRoles.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
            </select>
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="border border-gray-200 rounded-xl px-3 py-2 text-sm">
              <option value="all">كل الحالات</option>
              <option value="active">نشط</option>
              <option value="inactive">غير نشط</option>
            </select>
            <span className="self-center rounded-full bg-slate-100 px-3 py-1 text-xs font-bold tabular-nums text-slate-600">
              {filtered.length} من {stats.total}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.length === 0 ? (
              <div className="col-span-full rounded-2xl border border-dashed border-gray-200 bg-gray-50/60 py-16 text-center">
                <Users size={38} className="mx-auto mb-3 text-gray-300" />
                <p className="text-sm font-bold text-gray-500">
                  {safeStaff.length === 0 ? 'لا يوجد موظفون بعد' : 'لا يوجد موظف بهذه المواصفات'}
                </p>
                <p className="mt-1 text-xs text-gray-400">
                  {safeStaff.length > 0 ? 'جرّب تغيير البحث أو الفلاتر' : canManageHr ? 'ابدأ بإضافة أول موظف من الزر أعلى الصفحة' : ''}
                </p>
              </div>
            ) : shownStaff.map((member, index) => {
              const department = departmentOfRole(member.role);
              const startsDepartment = index === 0 || departmentOfRole(shownStaff[index - 1].role) !== department;
              return (
                <React.Fragment key={member.id}>
                  {startsDepartment && (
                    <h3 className="col-span-full mt-2 flex items-center gap-2 border-b border-gray-200 pb-1 text-sm font-extrabold text-gray-800">
                      {department}
                      <span className="rounded-full bg-slate-100 px-2 text-xs font-bold tabular-nums text-slate-600">{departmentCounts.get(department)}</span>
                    </h3>
                  )}
                  <HrStaffCard member={member}
                    basics={basicsById.get(member.id)} month={monthById.get(member.id)}
                    board={boardById.get(member.id)} showPay={seesPay}
                    onOpen={() => navigate(`/staff/${member.id}`)}
                    onEdit={() => navigate(`/staff/${member.id}?tab=settings`)}
                    onPay={canManageFinance ? () => setPaying({ id: member.id, name: member.name }) : undefined}
                    onMessage={canManageHr ? () => setMessaging({ id: member.id, name: member.name }) : undefined}
                    onPreview={canPreviewAccounts(isAdmin, currentStaff, member.id) ? () => {
                      void mysqlAdmin.adminPost(`/admin/hr/staff/${encodeURIComponent(member.id)}/preview-start`, {}).catch(() => undefined);
                      window.open(previewUrl({ id: member.id, name: member.name }), '_blank');
                    } : undefined} />
                </React.Fragment>
              );
            })}
          </div>
          {filtered.length > shownStaff.length && (
            <div className="flex justify-center">
              <button type="button" onClick={() => setStaffShown(count => count + STAFF_PAGE)}
                className="rounded-xl bg-gray-900 px-4 py-2 text-xs font-bold text-white hover:bg-gray-700">
                عرض {Math.min(STAFF_PAGE, filtered.length - shownStaff.length)} موظف كمان — ظاهر {shownStaff.length} من {filtered.length}
              </button>
            </div>
          )}
        </div>
      )}

      {subTab === 'records' && (
        <div className="space-y-4">
          {/* The performance table is «أداء الموظفين» now; what stays here is what HR writes about a person. */}
          <HrAppraisalsPanel staff={staffMembers} notify={notify} />
          <HrDisciplinaryPanel staff={staffMembers} notify={notify} />
          <HrResignationsPanel notify={notify} />
          <React.Suspense fallback={<div className="py-12 text-center text-sm text-gray-400">جاري التحميل…</div>}>
            {/* The applicants and the interviews are in «طلبات انضمام الموظفين» and «انترفيوهات الموظفين»; the open jobs and the new hire's steps are here. */}
            <JobPostingsPanel notify={notify} />
            <OnboardingPanel notify={notify} />
          </React.Suspense>
        </div>
      )}

      {seesPay && subTab === 'settings' && (
        <div className="space-y-6">
          <section className="space-y-2">
            <h3 className="text-sm font-extrabold text-gray-800">الرواتب والبصمة والتارجت لكل موظف</h3>
            <HrStaffBasicsPanel notify={notify} canEditSalary={canManageFinance} />
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-extrabold text-gray-800">نظام المكافآت</h3>
            <React.Suspense fallback={<div className="p-6 text-center text-sm text-gray-400">جاري التحميل…</div>}>
              <HrBonusPlanPanel notify={notify} canEditPlan={canManageFinance || ['admin', 'manager'].includes(String(currentStaff?.role || '').toLowerCase())} />
            </React.Suspense>
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-extrabold text-gray-800">سياسة الحضور والخصومات والإجازات</h3>
            <HrPolicyPanel notify={notify} />
          </section>
        </div>
      )}

      {seesPay && subTab === 'lecturers' && <HrInstructorPayPanel notify={notify} canManage={canManagePayroll} canPay={canManageFinance} />}

      {seesPay && subTab === 'attendance' && (
        <div className="space-y-5">
          <HrMonthSheet notify={notify} canManageFinance={canManageFinance} canManagePayroll={canManagePayroll} />
          <div className="flex items-center gap-2 pt-1 text-sm font-extrabold text-gray-700"><Wallet size={16} /> اعتمادات المرتبات والسلف</div>
          <HrPayrollPanel notify={notify} canManageFinance={canManageFinance} />
        </div>
      )}

      <StaffOnboardModal
        open={showAddStaff}
        title="إضافة موظف جديد"
        submitLabel="إنشاء الموظف"
        onClose={() => setShowAddStaff(false)}
        notify={notify}
        canCreateLogin={canAddStaff}
        onSubmit={async (result: OnboardResult) => {
          // Two writes on purpose: the staff row, then the login. Creating the
          // login is optional — a record can exist before the person has
          // credentials — so it must not be folded into the staff insert.
          //
          // They also carry different permissions, which is why their failures
          // are reported apart: the staff row succeeding and the login being
          // refused is not "creating the employee failed", and saying so left
          // people re-adding someone who already existed.
          const staffId = `staff-${Date.now()}`;
          try {
            await mysqlAdmin.saveStaff({
              id: staffId,
              name: result.name,
              email: result.email,
              phone: result.phone,
              role: result.role,
              specialization: result.position || null,
              branch_id: result.branchId || undefined,
              is_active: result.activate ? 1 : 0,
              permissions: result.permissions?.length ? result.permissions : undefined,
            } as unknown as Record<string, unknown>);
          } catch (error) {
            // Nothing was created; the message from the API says why — a taken
            // email, a missing field, a plan limit.
            notify('error', error instanceof Error ? error.message : 'تعذر إنشاء الموظف');
            return;
          }

          if (result.password) {
            try {
              await mysqlAdmin.createStaffAccount({
                staffId, name: result.name, email: result.email,
                role: result.role, password: result.password,
              } as unknown as Record<string, unknown>);
            } catch (error) {
              await reloadStaffMembers();
              setShowAddStaff(false);
              notify('error', `تم إنشاء ${result.name} لكن حساب الدخول اتفض: ${
                error instanceof Error ? error.message : 'صلاحية المالك مطلوبة'
              } — الموظف موجود، محتاج المالك يعمله حساب دخول`);
              return;
            }
          }

          await reloadStaffMembers();
          setShowAddStaff(false);
          notify('success', result.password
            ? `تم إنشاء ${result.name} — يقدر يدخل بالإيميل وكلمة المرور`
            : `تم إنشاء ${result.name} — بدون حساب دخول`);
        }}
      />
      {messaging && <StaffMessageDialog name={messaging.name} send={body => mysqlAdmin.sendStaffMessage(messaging.id, body)} onClose={() => setMessaging(null)} notify={notify} />}
      {paying && <SalaryPayoutDialog payee="employee" staffId={paying.id} staffName={paying.name} onClose={() => setPaying(null)} onDone={() => notify('success', `تم صرف مرتب ${paying.name}`)} />}
    </div>
  );
};

export default HrTab;
