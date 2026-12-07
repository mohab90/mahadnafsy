import React from 'react';
import {
  Download, FolderKanban, GitMerge, Layers, MapPin, Settings, Sheet, Shuffle, Tag, UserPlus,
} from 'lucide-react';
import type { CrmSettingsSection, NotifyFn } from '../CrmSettingsModal';
import { CsvImportButton } from './CsvImportButton';
import { LeadSubTabs, type SubTabKey } from './LeadSubTabs';

interface LeadsTabHeaderProps {
  isSalesOnly: boolean;
  canAddSocial?: boolean;
  canAdministerCrm: boolean;
  canManageLeads: boolean;
  canExportLeads: boolean;
  /** null while the counts are on their way: «… ليد», never «0 ليد» (7 Dec 2026). */
  totalLeads: number | null;
  overdueCount: number;
  unassignedCount?: number;
  followUpCount?: number;
  subTab: SubTabKey;
  setSubTab: (tab: SubTabKey) => void;
  onAddLead: () => void;
  showActionsMenu: boolean;
  actionsMenuRef: React.RefObject<HTMLDivElement | null>;
  onToggleActionsMenu: () => void;
  onCloseActionsMenu: () => void;
  onOpenSettings: (section: CrmSettingsSection) => void;
  /** «تابات القسم» — the staff-built tabs, which used to carry a gear of their own. */
  onOpenSectionTabs?: () => void;
  notify: NotifyFn;
  onMigrateBranches: () => void;
  migratingBranches: boolean;
  onExportCsv: () => void;
}

export function LeadsTabHeader({
  isSalesOnly,
  canAddSocial,
  canAdministerCrm,
  canManageLeads,
  canExportLeads,
  totalLeads,
  overdueCount,
  unassignedCount = 0,
  followUpCount = 0,
  subTab,
  setSubTab,
  onAddLead,
  showActionsMenu,
  actionsMenuRef,
  onToggleActionsMenu,
  onCloseActionsMenu,
  onOpenSettings,
  onOpenSectionTabs,
  notify,
  onMigrateBranches,
  migratingBranches,
  onExportCsv,
}: LeadsTabHeaderProps) {
  // The two actions sit on the title's row and the sub-tabs get a row of their
  // own. They shared one wrapping row, and with a dozen tabs ahead of them in it
  // «إضافة ليد» and «الإعدادات» were pushed to the end of the last line — found
  // wherever the wrap happened to leave them.
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-bold text-gray-900 md:text-xl">
            <FolderKanban size={20} className="text-primary-600" />
            {isSalesOnly ? 'عملائي المحتملون' : 'CRM — إدارة المبيعات'}
          </h2>
          {(canAdministerCrm || canExportLeads) && (
            <p className="mt-0.5 text-xs text-gray-500 md:text-sm">
              {/* every lead, whatever its source («0 عميل محتمل أوفلاين» over 20,679 leads, 6 Dec 2026, L17), and the follow-ups due today or before — the bell's rule */}
              {totalLeads == null ? '…' : totalLeads.toLocaleString('ar-EG-u-nu-latn')} ليد ·{' '}
              <span className={overdueCount > 0 ? 'text-red-600 font-bold' : ''}>{overdueCount.toLocaleString('ar-EG-u-nu-latn')} متابعتهم النهارده أو فات ميعادها</span>
              {/* the new leads nobody holds yet are in «محلي جديد», not in this table — said here with the way there (6 Dec 2026, U7: today's 14 were looked for in the table) */}
              {unassignedCount > 0 && subTab !== 'localNew' && (
                <>{' · '}<button type="button" onClick={() => setSubTab('localNew')} className="font-bold text-amber-700 hover:underline">{unassignedCount.toLocaleString('ar-EG-u-nu-latn')} ليد جديد مستني التوزيع في «محلي جديد» ←</button></>
              )}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {canManageLeads && (
            <button
              onClick={onAddLead}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs md:text-sm font-bold bg-emerald-600 text-white hover:bg-emerald-700 transition shadow-sm shadow-emerald-500/30"
            >
              <UserPlus size={15} />
              إضافة ليد
            </button>
          )}
          {!isSalesOnly && (
            <div className="relative" ref={actionsMenuRef}>
              <button
                onClick={onToggleActionsMenu}
                title="الإعدادات"
                aria-label="الإعدادات"
                aria-expanded={showActionsMenu}
                className={`w-9 h-9 grid place-items-center rounded-xl border transition ${
                  showActionsMenu
                    ? 'bg-gray-200 text-gray-900 border-gray-300'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-gray-900 border-gray-200'}`}
              >
                <Settings size={16} />
              </button>
              {showActionsMenu && (
                <div className="absolute left-0 top-full mt-1.5 bg-white border border-gray-200 rounded-xl shadow-xl z-50 w-56 py-1 overflow-hidden">
                  {/* Each of what was one «إعدادات CRM» window is its own entry:
                      «كل تاب بيها تظهر في زر الاعدادات من برة». */}
                  {canAdministerCrm && (<>
                    <button
                      onClick={() => { onOpenSettings('sources'); onCloseActionsMenu(); }}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 transition text-right"
                    >
                      <Tag size={14} className="text-indigo-500 flex-shrink-0" /> مصادر الليدز
                    </button>
                    <button
                      onClick={() => { onOpenSettings('assign'); onCloseActionsMenu(); }}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 transition text-right"
                    >
                      <Shuffle size={14} className="text-indigo-500 flex-shrink-0" /> التوزيع على السيلز
                    </button>
                    <button
                      onClick={() => { setSubTab('pipelineSettings'); onCloseActionsMenu(); }}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 transition text-right"
                    >
                      <Settings size={14} className="text-purple-500 flex-shrink-0" /> مراحل البايبلاين
                    </button>
                    {/* The sheets and their sync, together: «خلي مزامنه الشيتات مع الشيتات». */}
                    <button
                      onClick={() => { onOpenSettings('gsheet'); onCloseActionsMenu(); }}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 transition text-right"
                    >
                      <Sheet size={14} className="text-emerald-600 flex-shrink-0" /> الشيتات ومزامنتها
                    </button>
                    <button
                      onClick={() => { setSubTab('duplicates'); onCloseActionsMenu(); }}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 transition text-right"
                    >
                      <GitMerge size={14} className="text-amber-600 flex-shrink-0" /> دمج التكرار
                    </button>
                    {onOpenSectionTabs && (
                    <button
                      onClick={() => { onOpenSectionTabs(); onCloseActionsMenu(); }}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 transition text-right"
                    >
                      <Layers size={14} className="text-emerald-500 flex-shrink-0" /> تابات القسم
                    </button>
                    )}
                    <div className="border-t border-gray-100 my-0.5" />
                    <div className="px-3 py-1.5">
                      <CsvImportButton notify={notify} onImported={() => {}} />
                    </div>
                    <button
                      onClick={() => { onMigrateBranches(); onCloseActionsMenu(); }}
                      disabled={migratingBranches}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-amber-700 hover:bg-amber-50 transition disabled:opacity-60 text-right"
                    >
                      {migratingBranches
                        ? <span className="inline-block w-4 h-4 border-2 border-amber-400/40 border-t-amber-600 rounded-full animate-spin flex-shrink-0" />
                        : <MapPin size={14} className="flex-shrink-0" />}
                      {migratingBranches ? 'جاري...' : 'استيراد الفروع'}
                    </button>
                  </>)}
                  {canExportLeads && (
                    <button
                      onClick={() => { onExportCsv(); onCloseActionsMenu(); }}
                      className="w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 transition text-right"
                    >
                      <Download size={14} className="text-gray-500 flex-shrink-0" /> تصدير CSV
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {/* One row that scrolls sideways on a phone, instead of wrapping onto three lines. */}
      <div className="no-scrollbar -mx-1 flex flex-nowrap items-center gap-1.5 overflow-x-auto px-1 md:flex-wrap md:overflow-visible">
        <LeadSubTabs
          subTab={subTab}
          isSalesOnly={isSalesOnly}
          canAddSocial={canAddSocial}
          overdueCount={overdueCount}
          unassignedCount={unassignedCount}
          followUpCount={followUpCount}
          setSubTab={setSubTab}
        />
      </div>
    </div>
  );
}
