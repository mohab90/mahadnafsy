/**
 * CrmSettingsModal is imported directly from Dashboard.tsx because CRM settings
 * can be opened from outside the Leads tab.
 */
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_STALE_DAYS } from './leadUtils';
import { Modal } from '../../../../shared/ui/Modal';
import { AlertTriangle, CheckCircle2, Plus, RefreshCw, Settings, Wifi, X } from 'lucide-react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { groupSources, sourceKey, type SourceGroup } from '../../../../shared/leadSources';
import { confirmDialog } from '../../../../shared/ui/confirmDialog';

/** One tab of a sheet, as «فحص» reads it (POST /admin/leads/gsheet-check). */
type SheetCheck = {
  gid: string | null; error: string | null; rows: number; inWindow: number; outsideWindow: number; imported: number;
  existing: { visible: number; unassigned: number; archived: number; hidden: number; merged: number; clients?: number };
};
const sheetTabKey = (sheet: { sheetId: string; gid?: string }) => `${sheet.sheetId}:${sheet.gid || ''}`;

export type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
/**
 * The section the window opens on, picked from the leads screen's الإعدادات
 * menu — «كل تاب بيها تظهر في زر الاعدادات من برة». The pipeline's stages have
 * their own screen (LeadPipelineSettings); this window kept a second copy of
 * them, and saving the sources re-saved the stages and the distribution too.
 */
export type CrmSettingsSection = 'sources' | 'assign' | 'gsheet';
const SECTION_TITLES: Record<CrmSettingsSection, string> = {
  sources: 'مصادر الليدز',
  assign: 'التوزيع على السيلز',
  gsheet: 'الشيتات ومزامنتها',
};
type GSheet = { id: string; name: string; sheetId: string; gid: string; autoSync: boolean; defaultCourse?: string };
export type CrmSettings = {
  leadSources: string[];
  autoAssign: 'none' | 'rr' | 'least';
  /** Archive a never-contacted lead after this many days. 0 = never. */
  autoArchiveDays?: number;
  /** Days without a follow-up before each lateness tier. Four, ascending. */
  staleDays?: number[];
  sheets: GSheet[];
};
export type CrmPipelineStage = {
  status: string;
  label: string;
  position: number;
  showInPipeline: boolean;
  isTerminal: boolean;
  allowedNext: string[];
};
type AssignmentMember = {
  id?: string;
  staffId: string;
  staffName: string;
  branchKey: string;
  teamKey: string;
  weight: number;
  maxOpenLeads: number | null;
  /** Leads this rep may RECEIVE per intakePeriod. null = no rate cap. */
  intakeLimit: number | null;
  intakePeriod: 'day' | 'fortnight' | 'month';
  isAvailable: boolean;
  /** Courses and tracks ('bundle:<id>') this rep receives. Empty = all. */
  courseIds: string[];
  /** Lead sources this rep receives. Empty = all. */
  sources: string[];
  /** Not saved on this screen yet — receives no leads until switched on and saved. */
  isNew?: boolean;
};

type RuleOption = { id: string; label: string };

/**
 * «كل …» or a chosen few, folded to one line until opened. Empty is "all",
 * which is how the server reads it (api/lib/leadAssignmentPolicy.js), so
 * clearing every choice can never mean "nothing".
 */
function RulePicker({ label, allLabel, options, value, onChange }: {
  label: string;
  allLabel: string;
  options: RuleOption[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  // A saved choice no longer on offer (a course unpublished since) stays
  // visible, so it can be seen and removed.
  const known = new Set(options.map(option => option.id));
  const shown = [...options, ...value.filter(id => !known.has(id)).map(id => ({ id, label: id }))];
  const labelOf = (id: string) => shown.find(option => option.id === id)?.label || id;
  const chip = (on: boolean) => `rounded-full border px-2 py-0.5 text-[11px] transition ${
    on ? 'border-indigo-500 bg-indigo-600 text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-indigo-300'}`;
  return (
    <details className="col-span-2 rounded-lg border border-gray-200 bg-gray-50/60 px-2 py-1.5">
      <summary className="cursor-pointer select-none">
        {label}: <span className="font-bold text-indigo-700">
          {value.length === 0 ? allLabel : value.length <= 2 ? value.map(labelOf).join('، ') : `${value.length} مختارين`}
        </span>
      </summary>
      <div className="mt-2 flex flex-wrap gap-1">
        <button type="button" onClick={() => onChange([])} className={chip(value.length === 0)}>{allLabel}</button>
        {shown.map(option => {
          const on = value.includes(option.id);
          return (
            <button key={option.id} type="button" className={chip(on)}
              onClick={() => onChange(on ? value.filter(id => id !== option.id) : [...value, option.id])}>
              {option.label}
            </button>
          );
        })}
      </div>
    </details>
  );
}

const DEFAULT_SOURCES = [
  'واتساب', 'فيسبوك', 'إنستغرام', 'توصية', 'الموقع', 'شات الـAI', 'جوجل', 'تسجيل دخول', 'Google Sheet', 'أخرى',
];

// No seed sheets. Two hardcoded tabs used to be pre-filled here and merged back
// into the list every time this modal opened, so a sheet the admin deleted
// reappeared, and pressing "حفظ" for any other reason saved it again — its
// leads then came back on the next sync.
export const DEFAULT_CRM_SETTINGS: CrmSettings = {
  leadSources: DEFAULT_SOURCES,
  autoAssign: 'rr',
  sheets: [],
  staleDays: [...DEFAULT_STALE_DAYS],
};

export function CrmSettingsModal({ section, onClose, notify, salesReps, branchOptions = [], courses = [], bundles = [], knownSources = [], onSynced }: {
  section: CrmSettingsSection;
  onClose: () => void;
  notify: NotifyFn;
  salesReps: { id: string; name: string }[];
  branchOptions?: { id: string; label: string }[];
  /** For each rep's «الكورسات» choice. */
  courses?: { id: string; title: string }[];
  bundles?: { id: string; title: string }[];
  /** Sources the leads actually carry, beside the configured list. */
  knownSources?: string[];
  onSynced: () => void;
}) {
  const tab = section;
  const [settings, setSettings] = useState<CrmSettings>(DEFAULT_CRM_SETTINGS);
  const [assignmentMembers, setAssignmentMembers] = useState<AssignmentMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<{ imported: number; skipped: number } | null>(null);
  const [newSource, setNewSource] = useState('');
  // «في المصادر كمية كبيرة مكررة»: the spellings the leads actually carry, merged by meaning, so the
  // managers can make each group one source (POST /admin/leads/merge-sources).
  const [sourceGroups, setSourceGroups] = useState<SourceGroup[]>([]);
  const [mergingSource, setMergingSource] = useState('');
  const loadSourceGroups = useCallback(async () => {
    try {
      const counts = await mysqlAdmin.adminGet<Record<string, number>>('/admin/leads/source-counts');
      setSourceGroups(groupSources(counts || {}, DEFAULT_SOURCES).filter(group => group.variants.length > 1));
    } catch { setSourceGroups([]); }
  }, []);
  useEffect(() => { if (tab === 'sources') void loadSourceGroups(); }, [tab, loadSourceGroups]);
  const mergeSourceGroup = async (group: SourceGroup) => {
    const ok = await confirmDialog({
      title: 'توحيد المصدر',
      message: `كل الليدز اللي مصدرها ${group.variants.filter(v => v.name !== group.name).map(v => `«${v.name}»`).join(' و')} هتبقى «${group.name}».`,
      confirmLabel: 'وحّد', tone: 'normal',
    });
    if (!ok) return;
    setMergingSource(group.key);
    try {
      const result = await mysqlAdmin.adminPost<{ leads: number }>('/admin/leads/merge-sources', { from: group.variants.map(v => v.name), to: group.name });
      notify('success', `اتوحّد ${result.leads} ليد على «${group.name}».`);
      await loadSourceGroups();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر توحيد المصدر');
    } finally { setMergingSource(''); }
  };
  const [newSheet, setNewSheet] = useState<Omit<GSheet, 'id'>>({ name: '', sheetId: '', gid: '', autoSync: true, defaultCourse: '' });
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; hint: string; headers?: string[] }>>({});
  const [checks, setChecks] = useState<Record<string, SheetCheck[] | 'loading'>>({});

  useEffect(() => {
    Promise.all([
      mysqlAdmin.getCrmSettings(),
      mysqlAdmin.getCrmAssignmentMembers(),
    ]).then(([data, assignmentData]) => {
      if (data && Object.keys(data).length > 0) {
        const d = data as Partial<CrmSettings & { gsheetId?: string; gsheetGid?: string }>;
        // A saved list is the truth even when it is empty — that is how the
        // admin says "no sheets". Only the pre-list single-sheet format is
        // carried forward.
        const sheets: GSheet[] = Array.isArray(d.sheets)
          ? d.sheets
          : d.gsheetId
            ? [{ id: 'gs-default', name: 'الشيت الرئيسي', sheetId: d.gsheetId, gid: d.gsheetGid || '', autoSync: true }]
            : [];
        setSettings({
          leadSources: d.leadSources?.length ? d.leadSources : DEFAULT_SOURCES,
          autoAssign: d.autoAssign || 'rr',
          autoArchiveDays: Number(d.autoArchiveDays) || 0,
          sheets,
        });
      }
      const activeRepIds = new Set(salesReps.map(rep => rep.id));
      // A saved row for someone who is no longer an active rep would make the
      // whole save fail ("Active sales staff not found"), so it is dropped.
      const savedMembers = (assignmentData.members as unknown as AssignmentMember[])
        .filter(member => activeRepIds.has(member.staffId))
        .map(member => ({ ...member, courseIds: member.courseIds || [], sources: member.sources || [] }));
      // Once the screen has been saved, only reps listed on it receive leads
      // (api/lib/leadAssignment.js). A rep hired since then is listed here
      // switched off, so the admin can see them and decide — before, they were
      // missing from this list while still receiving leads.
      const listed = new Set(savedMembers.map(member => member.staffId));
      const configured = savedMembers.length > 0;
      const unlisted = salesReps.filter(rep => !listed.has(rep.id)).map(rep => ({
        staffId: rep.id, staffName: rep.name, branchKey: '*', teamKey: 'sales',
        // A rep who is not on the saved list arrives switched off once the
        // screen has been configured, and flagged as new so the row says so.
        // They used to arrive switched on, which is how a rep hired after the
        // screen was saved started taking leads nobody had assigned them.
        weight: 1, maxOpenLeads: null, intakeLimit: null, intakePeriod: 'day' as const,
        courseIds: [], sources: [],
        isAvailable: !configured, isNew: configured,
      }));
      setAssignmentMembers([...savedMembers, ...unlisted]);
      setLoading(false);
    }).catch(() => setLoading(false));
    // Mount-only on purpose. salesReps is read here just to seed the default
    // assignment list when the server has none saved; depending on it would
    // re-fetch all three CRM settings endpoints — and overwrite whatever the
    // user had already edited in this modal — every time the staff list
    // refreshed underneath them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      // What this section edits, and nothing else.
      await Promise.all([
        mysqlAdmin.saveCrmSettings(settings as unknown as Record<string, unknown>),
        ...(section === 'assign'
          ? [mysqlAdmin.saveCrmAssignmentMembers(assignmentMembers as unknown as Array<Record<string, unknown>>)]
          : []),
      ]);
      notify('success', 'تم حفظ الإعدادات');
      onSynced();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : 'فشل الحفظ');
    } finally { setSaving(false); }
  };

  const addSource = () => {
    const s = newSource.trim();
    if (!s) return;
    // «فيسبوك» and «Facebook» are one source — adding the second only makes the list longer.
    if (settings.leadSources.some(existing => sourceKey(existing) === sourceKey(s))) {
      notify('info', 'المصدر ده موجود بالفعل (بنفس المعنى).');
      setNewSource('');
      return;
    }
    setSettings(x => ({ ...x, leadSources: [...x.leadSources, s] }));
    setNewSource('');
  };

  const removeSource = (src: string) =>
    setSettings(x => ({ ...x, leadSources: x.leadSources.filter(s => s !== src) }));

  const extractSheetId = (v: string) => {
    const m = v.match(/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    return m ? m[1] : v.trim();
  };

  const addSheet = () => {
    if (!newSheet.sheetId) return notify('error', 'أدخل رابط الشيت');
    const gs: GSheet = { ...newSheet, sheetId: extractSheetId(newSheet.sheetId), id: `gs-${Date.now()}`, name: newSheet.name || 'شيت جديد' };
    // The same tab twice imports each row under whichever name ran first.
    const twin = settings.sheets.find(sheet => sheetTabKey(sheet) === sheetTabKey(gs));
    if (twin) return notify('error', `الشيت ده متضاف بالفعل باسم «${twin.name}»`);
    setSettings(x => ({ ...x, sheets: [...x.sheets, gs] }));
    setNewSheet({ name: '', sheetId: '', gid: '', autoSync: true });
  };

  const courseOptions: RuleOption[] = [
    ...bundles.map(bundle => ({ id: `bundle:${bundle.id}`, label: `📌 ${bundle.title}` })),
    ...courses.map(course => ({ id: course.id, label: course.title })),
  ];
  // Every source a lead can arrive with: the list on «المصادر», each sheet's
  // name (a sheet with no source column files its rows under it), and what the
  // leads already carry — «الصحة النفسية» and «فيسبوك ليدز» come from sheet
  // columns and are on neither list.
  const sourceOptions: RuleOption[] = [...new Set([
    ...settings.leadSources, ...settings.sheets.map(sheet => sheet.name), ...knownSources,
  ].map(source => String(source || '').trim()).filter(Boolean))].map(source => ({ id: source, label: source }));
  const setMember = (index: number, patch: Partial<AssignmentMember>) =>
    setAssignmentMembers(rows => rows.map((row, i) => i === index ? { ...row, ...patch } : row));

  // «لما بمسح شيت مش بتمسح»: taking a sheet off says what it brought in, and can
  // take the leads nobody worked with it (api/lib/sheets.js removeConfiguredSheet).
  // Saved at once — the list and the leads change together.
  const removeSheet = async (sheet: GSheet) => {
    const query = `sheetId=${encodeURIComponent(sheet.sheetId)}&gid=${encodeURIComponent(sheet.gid || '')}&name=${encodeURIComponent(sheet.name || '')}`;
    const counts = await mysqlAdmin.adminGet<{ total: number; untouched: number }>(`/admin/leads/gsheet-leads?${query}`)
      .catch(() => ({ total: 0, untouched: 0 }));
    const twin = settings.sheets.some(other => other.id !== sheet.id && sheetTabKey(other) === sheetTabKey(sheet));
    if (!await confirmDialog({
      title: `شيل «${sheet.name}»`,
      message: twin
        ? 'الشيت ده متضاف مرتين — هيتشال الاسم ده بس، والليدز تفضل مع التاني.'
        : `الشيت ده جاب ${counts.total} ليد موجودين، منهم ${counts.untouched} محدش اشتغل عليهم.`,
      confirmLabel: 'شيل الشيت',
    })) return;
    const deleteLeads = !twin && counts.untouched > 0 && await confirmDialog({
      title: `تمسح الـ${counts.untouched} ليد كمان؟`,
      message: 'الليدز اللي محدش كلمها ولا اتحولت لعميل بتتمسح. اللي حد اشتغل عليها بتفضل زي ما هي.',
      confirmLabel: 'امسحهم',
      cancelLabel: 'سيبهم',
    });
    try {
      const result = await mysqlAdmin.adminPost<{ deletedLeads: number; keptLeads: number }>('/admin/leads/gsheet-remove', {
        sheetId: sheet.sheetId, gid: sheet.gid || '', name: sheet.name || '', deleteLeads,
      });
      setSettings(x => ({ ...x, sheets: x.sheets.filter(s => s.id !== sheet.id) }));
      notify('success', deleteLeads
        ? `اتشال الشيت واتمسح ${result.deletedLeads} ليد — فضل ${result.keptLeads} اتشغل عليهم`
        : 'اتشال الشيت — الليدز بتاعته فضلت');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذّر شيل الشيت');
    }
  };

  // «فحص»: what the sheet holds and where each row is in the CRM, nothing written.
  const checkSheet = async (sheet: GSheet) => {
    setChecks(current => ({ ...current, [sheet.id]: 'loading' }));
    try {
      const result = await mysqlAdmin.adminPost<{ tabs: SheetCheck[] }>('/admin/leads/gsheet-check', {
        sheetId: sheet.sheetId, gid: sheet.gid || '', name: sheet.name || '',
      });
      setChecks(current => ({ ...current, [sheet.id]: result.tabs }));
    } catch (error) {
      setChecks(current => { const next = { ...current }; delete next[sheet.id]; return next; });
      notify('error', error instanceof Error ? error.message : 'تعذّر فحص الشيت');
    }
  };
  const toggleAutoSync = (id: string) => setSettings(x => ({ ...x, sheets: x.sheets.map(s => s.id === id ? { ...s, autoSync: !s.autoSync } : s) }));

  const testSheet = async (sheet: GSheet) => {
    setTestingId(sheet.id);
    try {
      const r = await mysqlAdmin.testGoogleSheet(sheet.sheetId, sheet.gid);
      setTestResults(prev => ({ ...prev, [sheet.id]: { ok: r.ok && r.accessible === true, hint: r.hint || r.reason || '', headers: r.headers } }));
      if (!r.accessible) notify('error', r.hint || 'الشيت غير متاح');
    } catch (e) {
      setTestResults(prev => ({ ...prev, [sheet.id]: { ok: false, hint: e instanceof Error ? e.message : 'خطأ' } }));
    } finally { setTestingId(null); }
  };

  const syncAll = async () => {
    setSyncing(true); setSyncResult(null);
    try {
      const r = await mysqlAdmin.syncAllSheets();
      setSyncResult({ imported: r.imported, skipped: r.skipped });
      notify('success', `تم استيراد ${r.imported} عميل جديد (${r.skipped} مكرر)`);
      onSynced();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : 'فشل المزامنة');
    } finally { setSyncing(false); }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={SECTION_TITLES[section]}
      icon={<Settings size={18} className="text-indigo-600" />}
    >

        {/* Body */}
        <div className="p-5 min-h-[320px] max-h-[70vh] overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center h-40">
              <span className="w-8 h-8 border-2 border-indigo-300 border-t-indigo-600 rounded-full animate-spin" />
            </div>
          ) : tab === 'sources' ? (
            <div className="space-y-4">
              <p className="text-xs text-gray-500">المصادر المتاحة عند إضافة ليد جديد. يمكن إضافة أو حذف أي مصدر.</p>
              <div className="flex flex-wrap gap-2">
                {settings.leadSources.map(src => (
                  <span key={src} className="flex items-center gap-1 bg-indigo-50 text-indigo-800 text-xs font-bold px-2.5 py-1 rounded-full border border-indigo-200">
                    {src}
                    <button onClick={() => removeSource(src)} className="text-indigo-400 hover:text-red-500 ml-1">
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex gap-2">
                <input value={newSource} onChange={e => setNewSource(e.target.value)} onKeyDown={e => e.key === 'Enter' && addSource()} placeholder="اسم المصدر الجديد..." className="flex-1 border border-gray-200 rounded-xl px-3 py-2 text-sm" />
                <button onClick={addSource} className="px-4 py-2 bg-indigo-600 text-white rounded-xl text-sm font-bold hover:bg-indigo-700 transition"><Plus size={15} /></button>
              </div>
              {sourceGroups.length > 0 && (
                <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                  <p className="text-xs font-bold text-amber-900">🧹 مصادر مكررة على الليدز — نفس المصدر بأكتر من اسم</p>
                  {sourceGroups.map(group => (
                    <div key={group.key} className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-amber-800">
                        {group.variants.map(variant => `${variant.name} (${variant.count})`).join('  +  ')}
                      </span>
                      <button type="button" disabled={mergingSource === group.key} onClick={() => void mergeSourceGroup(group)}
                        className="rounded-lg bg-amber-600 px-3 py-1 font-bold text-white hover:bg-amber-700 disabled:opacity-50">وحّدهم في «{group.name}»</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : tab === 'assign' ? (
            <div className="space-y-5">
              <p className="text-xs text-gray-500">اختر طريقة توزيع الليدز الجدد على السيلز تلقائياً.</p>
              <div className="space-y-3">
                {([
                  ['none',  'بدون توزيع تلقائي',     'يتم التعيين يدوياً فقط'],
                  ['rr',   'Round-Robin (بالتسلسل)', 'كل ليد جديد يروح للسيلز التالي في الترتيب'],
                  ['least','الأقل تحميلاً',           'الليد يروح للسيلز اللي عنده أقل عدد ليدز نشطة'],
                ] as const).map(([v, lbl, desc]) => (
                  <button key={v} onClick={() => setSettings(x => ({ ...x, autoAssign: v }))}
                    className={`w-full flex items-start gap-3 p-3 rounded-xl border-2 text-right transition ${settings.autoAssign === v ? 'border-indigo-500 bg-indigo-50' : 'border-gray-200 hover:border-indigo-200'}`}>
                    <span className={`w-4 h-4 mt-0.5 rounded-full border-2 flex-shrink-0 ${settings.autoAssign === v ? 'border-indigo-600 bg-indigo-600' : 'border-gray-300'}`} />
                    <div><p className="font-bold text-sm text-gray-900">{lbl}</p><p className="text-xs text-gray-500 mt-0.5">{desc}</p></div>
                  </button>
                ))}
              </div>
              <div className="border-t border-gray-100 pt-4 space-y-2">
                <p className="text-xs font-bold text-gray-700">أرشفة العملاء الباردين</p>
                <p className="text-[11px] text-gray-500">
                  العميل اللي محدش اتواصل معاه خالص ومعندوش متابعة مجدولة، بعد المدة دي
                  بينزل من الطابور النشط للأرشيف. مبيتمسحش — بيرجع بتغيير الحالة.
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    value={settings.autoArchiveDays ?? 0}
                    onChange={e => setSettings(x => ({ ...x, autoArchiveDays: Number(e.target.value) || 0 }))}
                    className="w-24 rounded-lg border p-1.5 text-sm"
                  />
                  <span className="text-xs text-gray-600">يوم — صفر يعني متشتغلش</span>
                </div>
                {(settings.autoArchiveDays ?? 0) > 0 && (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2">
                    أول تشغيل بعد التفعيل هو الكبير — فيه 11,257 عميل عدى عليهم 30 يوم بلا تواصل.
                    ابدأ بمدة أطول لو عايز تشوف الأثر بالتدريج.
                  </p>
                )}
              </div>
              {salesReps.length === 0 && <p className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-xl p-3">⚠️ لا يوجد مندوبو مبيعات نشطون — أضف موظفين بدور Sales أولاً</p>}
              {assignmentMembers.length > 0 && (
                <div className="space-y-2 border-t border-gray-100 pt-4">
                  <p className="text-xs font-bold text-gray-700">سياسة أعضاء فريق المبيعات</p>
                  <p className="text-[11px] text-gray-500">التوزيع التلقائي (الشيتات، فيسبوك، التسجيلات، زر «توزيع تلقائي») بيروح بس للي عليه علامة «متاح للتوزيع» هنا.</p>
                  {assignmentMembers.map((member, index) => (
                    <div key={member.id || `${member.staffId}-${index}`} className="grid grid-cols-2 gap-2 rounded-xl border border-gray-200 p-3 text-xs">
                      <div className="col-span-2 flex items-center justify-between">
                        <strong className="flex items-center gap-1.5">
                          {member.staffName}
                          {member.isNew && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] text-amber-700">جديد — لا يستلم ليدز حتى تفعّله وتحفظ</span>}
                        </strong>
                        <label className="flex items-center gap-1">
                          <input type="checkbox" checked={member.isAvailable} onChange={e => setAssignmentMembers(rows => rows.map((row, i) => i === index ? { ...row, isAvailable: e.target.checked } : row))} />
                          متاح للتوزيع
                        </label>
                      </div>
                      <label>الفرع
                        <select value={member.branchKey} onChange={e => setAssignmentMembers(rows => rows.map((row, i) => i === index ? { ...row, branchKey: e.target.value } : row))} className="mt-1 w-full rounded-lg border p-1.5">
                          <option value="*">كل الفروع</option>
                          {branchOptions.map(branch => <option key={branch.id} value={branch.id}>{branch.label}</option>)}
                        </select>
                      </label>
                      <label>الوزن
                        <input type="number" min="0.1" step="0.1" value={member.weight} onChange={e => setAssignmentMembers(rows => rows.map((row, i) => i === index ? { ...row, weight: Number(e.target.value) } : row))} className="mt-1 w-full rounded-lg border p-1.5" />
                      </label>
                      <label className="col-span-2">أقصى عدد Leads مفتوحة معه في نفس الوقت (فارغ = بلا حد)
                        <input type="number" min="0" value={member.maxOpenLeads ?? ''} onChange={e => setAssignmentMembers(rows => rows.map((row, i) => i === index ? { ...row, maxOpenLeads: e.target.value === '' ? null : Number(e.target.value) } : row))} className="mt-1 w-full rounded-lg border p-1.5" />
                      </label>
                      <label>أقصى عدد يستلمه (فارغ = بلا حد)
                        <input
                          type="number"
                          min="0"
                          value={member.intakeLimit ?? ''}
                          onChange={e => setAssignmentMembers(rows => rows.map((row, i) => i === index ? { ...row, intakeLimit: e.target.value === '' ? null : Number(e.target.value) } : row))}
                          className="mt-1 w-full rounded-lg border p-1.5"
                        />
                      </label>
                      <label>لكل
                        <select
                          value={member.intakePeriod}
                          onChange={e => setAssignmentMembers(rows => rows.map((row, i) => i === index ? { ...row, intakePeriod: e.target.value as AssignmentMember['intakePeriod'] } : row))}
                          className="mt-1 w-full rounded-lg border p-1.5"
                        >
                          <option value="day">يوم</option>
                          <option value="fortnight">نصف شهر</option>
                          <option value="month">شهر</option>
                        </select>
                      </label>
                      <RulePicker label="الكورسات اللي تنزله" allLabel="كل الكورسات" options={courseOptions}
                        value={member.courseIds} onChange={courseIds => setMember(index, { courseIds })} />
                      <RulePicker label="المصادر اللي تنزله" allLabel="كل المصادر" options={sourceOptions}
                        value={member.sources} onChange={sources => setMember(index, { sources })} />
                      <p className="col-span-2 text-[11px] text-gray-500">
                        الحدّان بيشتغلوا مع بعض: الموظف بيتخطى لو وصل لأي واحد فيهم.
                        لما كل الفريق يوصل لحده، العميل بيفضل من غير مندوب بدل ما حد يتعدى الحد.
                        ولو اخترت كورسات أو مصادر، بيستلم بس الليدز اللي منها — والليد اللي مفيش حد بياخده بيفضل في «محلي جديد».
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* CRITICAL: public sharing requirement */}
              <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 text-xs text-amber-800 space-y-1">
                <p className="font-bold flex items-center gap-1.5"><AlertTriangle size={13} /> شرط أساسي لعمل المزامنة</p>
                <p>يجب أن يكون الشيت <strong>مشترك للعموم</strong> بصلاحية القراءة فقط:</p>
                <ol className="list-decimal list-inside space-y-0.5 mr-2">
                  <li>Google Sheets → اضغط <strong>"مشاركة"</strong></li>
                  <li>غيّر إلى <strong>"أي شخص لديه الرابط"</strong> → قارئ فقط</li>
                  <li>تأكد من أن الصلاحية <strong>ليست محظورة</strong></li>
                </ol>
              </div>

              <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 text-xs text-blue-700">
                <p className="font-bold mb-1">📋 أسماء الكولمنز المقبولة:</p>
                <p className="font-mono text-[10px] leading-relaxed">
                  الاسم: name / full_name / الاسم<br />
                  الهاتف: phone / phone_number / رقم_الهاتف<br />
                  البريد: email<br />
                  ملاحظات: notes / message / رسالة
                </p>
                <p className="mt-1 opacity-70">المزامنة تلقائية كل 15 دقيقة</p>
              </div>

              {/* Existing sheets */}
              <div className="space-y-2">
                {settings.sheets.map(sheet => {
                  const tr = testResults[sheet.id];
                  return (
                  <div key={sheet.id} className="border border-gray-200 rounded-xl p-3 bg-gray-50 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm text-gray-800">{sheet.name}</span>
                        {settings.sheets.some(other => other.id !== sheet.id && sheetTabKey(other) === sheetTabKey(sheet)) && (
                          <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700">متضاف مرتين</span>
                        )}
                        {!sheet.autoSync && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] text-gray-500">المزامنة التلقائية مقفولة</span>}
                        {tr && (
                          tr.ok
                            ? <span className="flex items-center gap-1 text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5"><CheckCircle2 size={11} /> متاح ({tr.hint})</span>
                            : <span className="flex items-center gap-1 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-full px-2 py-0.5"><AlertTriangle size={11} /> {tr.hint.includes('private') ? 'غير منشور' : 'خطأ في الاتصال'}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button onClick={() => testSheet(sheet)} disabled={testingId === sheet.id}
                          className="flex items-center gap-1 text-[11px] px-2 py-1 border border-indigo-300 text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100 transition disabled:opacity-50">
                          {testingId === sheet.id ? <span className="w-3 h-3 border border-indigo-400 border-t-indigo-700 rounded-full animate-spin" /> : <Wifi size={11} />}
                          اختبار
                        </button>
                        <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
                          <input type="checkbox" checked={sheet.autoSync} onChange={() => toggleAutoSync(sheet.id)} className="rounded" />
                          تلقائي
                        </label>
                        <button onClick={() => void checkSheet(sheet)} disabled={checks[sheet.id] === 'loading'}
                          className="text-[11px] px-2 py-1 border border-emerald-300 text-emerald-700 bg-emerald-50 rounded-lg hover:bg-emerald-100 transition disabled:opacity-50">
                          {checks[sheet.id] === 'loading' ? 'بيفحص…' : 'فحص'}
                        </button>
                        <button onClick={() => void removeSheet(sheet)} title="شيل الشيت" className="text-red-400 hover:text-red-600 p-1"><X size={14} /></button>
                      </div>
                    </div>
                    <div className="flex gap-2 text-[11px] text-gray-500 font-mono">
                      <span className="bg-white border border-gray-200 rounded px-2 py-0.5 truncate max-w-[200px]" title={sheet.sheetId}>{sheet.sheetId.slice(0, 20)}…</span>
                      {sheet.gid && <span className="bg-white border border-gray-200 rounded px-2 py-0.5">gid={sheet.gid}</span>}
                      {sheet.defaultCourse && <span className="bg-amber-50 border border-amber-200 rounded px-2 py-0.5 text-amber-700 font-sans">كورس افتراضي: {sheet.defaultCourse}</span>}
                    </div>
                    {tr?.ok && tr.headers && <div className="text-[10px] text-gray-500">كولمنز: {tr.headers.slice(0,6).join(' | ')}</div>}
                    {Array.isArray(checks[sheet.id]) && (checks[sheet.id] as SheetCheck[]).map(tab => (
                      <div key={tab.gid || 'first'} className="rounded-lg border border-emerald-100 bg-white px-2 py-1.5 text-[11px] text-gray-700">
                        {tab.error ? <span className="text-red-600">الشيت مش متاح أو الأعمدة مش متعرفة</span> : (<>
                          <strong>{tab.rows}</strong> صف في الشيت ·{' '}
                          <span className="text-emerald-700">{tab.imported} جديد هيدخل في المزامنة الجاية</span> ·{' '}
                          {tab.existing.visible} موجودين مع سيلز · {tab.existing.unassigned} مستنيين توزيع ·{' '}
                          {tab.existing.archived} مؤرشفين · {tab.existing.hidden} مخفيين أو ممسوحين · {tab.existing.merged} مدموجين · {tab.existing.clients ?? 0} عملاء حاليين
                          {tab.outsideWindow > 0 && <> · {tab.outsideWindow} أقدم من 14 يوم ومش بيدخلوا تلقائي</>}
                        </>)}
                      </div>
                    ))}
                    {tr && !tr.ok && tr.hint.includes('private') && (
                      <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                        ❌ الشيت غير منشور — افتح Google Sheets واضغط <strong>مشاركة</strong> ثم <strong>"أي شخص لديه الرابط"</strong> → قارئ
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>

              {/* Add new sheet */}
              <div className="border border-dashed border-indigo-300 rounded-xl p-3 space-y-2">
                <p className="text-xs font-bold text-indigo-700">+ إضافة شيت جديد</p>
                <input value={newSheet.name} onChange={e => setNewSheet(x => ({ ...x, name: e.target.value }))} placeholder="اسم الشيت (مثل: فيسبوك ليدز)" className="w-full border border-gray-200 rounded-lg px-3 py-1.5 text-sm" />
                <input value={newSheet.sheetId} onChange={e => setNewSheet(x => ({ ...x, sheetId: e.target.value }))} placeholder="رابط الشيت أو Sheet ID" dir="ltr" className="w-full border border-gray-200 rounded-lg px-3 py-1.5 text-sm font-mono" />
                <div className="flex gap-2">
                  <input value={newSheet.gid} onChange={e => setNewSheet(x => ({ ...x, gid: e.target.value }))} placeholder="GID (اختياري)" dir="ltr" className="flex-1 border border-gray-200 rounded-lg px-3 py-1.5 text-sm font-mono" />
                  <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer shrink-0">
                    <input type="checkbox" checked={newSheet.autoSync} onChange={e => setNewSheet(x => ({ ...x, autoSync: e.target.checked }))} className="rounded" />
                    تلقائي
                  </label>
                  <button onClick={addSheet} className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-bold hover:bg-indigo-700 transition shrink-0">إضافة</button>
                </div>
                <input value={newSheet.defaultCourse || ''} onChange={e => setNewSheet(x => ({ ...x, defaultCourse: e.target.value }))} placeholder="كورس افتراضي إذا لم يوجد في الشيت (اختياري)" className="w-full border border-gray-200 rounded-lg px-3 py-1.5 text-sm" />
              </div>

              {/* Sync all button */}
              <button onClick={syncAll} disabled={syncing || settings.sheets.length === 0}
                className="w-full flex items-center justify-center gap-2 bg-emerald-600 text-white py-2.5 rounded-xl font-bold hover:bg-emerald-700 transition disabled:opacity-60">
                {syncing ? <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> : <RefreshCw size={15} />}
                {syncing ? 'جاري المزامنة...' : `مزامنة الكل الآن (${settings.sheets.length} شيت)`}
              </button>
              {syncResult && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-sm text-emerald-800 text-center">
                  ✅ تم استيراد <strong>{syncResult.imported}</strong> عميل · تجاهل <strong>{syncResult.skipped}</strong> مكرر
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-gray-100 flex gap-3">
          <button onClick={save} disabled={saving}
            className="flex-1 bg-indigo-600 text-white py-2.5 rounded-xl font-bold hover:bg-indigo-700 transition disabled:opacity-60 flex items-center justify-center gap-2">
            {saving ? <span className="inline-block w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> : null}
            {saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
          </button>
          <button onClick={onClose} className="px-4 bg-gray-100 text-gray-700 rounded-xl hover:bg-gray-200 transition">إلغاء</button>
        </div>
    </Modal>
  );
}
