import React from 'react';
import { cairoDateOnly, cairoDay } from '../../../../../shared/cairoDate';
import { Download, Plus, Settings, Users } from 'lucide-react';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import type { Bundle, Course, StaffMember, SubscriberItem } from '../../../../types';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { errorMessage, subscriberBalance } from '../onlineClientsUtils';
import { moneyItemsOf } from '../../../../lib/agreedPrice';
import { downloadCsv } from '../../../../../shared/csv';
import { CountFigure } from '../../../../components/shared/CountFigure';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type ViewTabKey = 'active'|'no_subscription'|'real-local'|'real-saudi'|'real-intl'|'finished'|'paused'|'refunded'|'old_data'|'old_local'|'booked2024'|'booked2025';
type HousingInfo = { roundId: string; roundCode: string; receptionId: string; receptionName: string };
type Market = 'local' | 'saudi' | 'intl';

interface Props {
  isDaqqiClientsTab: boolean;
  allCombined: SubscriberItem[];
  isIntlSub: (s: SubscriberItem) => boolean;
  /** «محلي / سعودي / دولي» for an online client, null for a branch one. */
  marketOf: (s: SubscriberItem) => Market | null;
  collOnlineViewTab: ViewTabKey;
  setCollOnlineViewTab: (v: ViewTabKey) => void;
  setCollOnlinePage: (n: number) => void;
  filtered: SubscriberItem[];
  /** The server's figures, when the screen holds one page of the clients rather than all of them. */
  tabCounts?: Record<string, number>;
  /** The server's first page is still on its way: the chips read «…», not 0 (live test, 18 Dec 2026). */
  countsLoading?: boolean;
  matchingCount?: number;
  /** How many clients have no collection officer, from the server (the page holds only some). */
  unassignedTotal?: number;
  /** Every matching client, fetched when the export asks (the page holds only some). */
  loadForExport?: () => Promise<SubscriberItem[]>;
  isOnlineManager: boolean;
  /** A collection officer adds a customer as a booking the manager reviews. */
  isCollection?: boolean;
  isDaqqiManager: boolean;
  isAdmin: boolean;
  setOmNewSubOpen: (v: boolean) => void;
  /** «تابات القسم» — the staff-built tabs, which drew a gear of their own. */
  onOpenSectionTabs?: () => void;
  /** «إعدادات التحصيل» — who collects, how much, and their sheets. */
  onOpenCollectionSettings?: () => void;
  /** «استيراد عملاء» — a file or a sheet, into the tab the desk picks. */
  onOpenImport?: () => void;
  /** Where the staff-built tabs draw their buttons: here, beside the rest. */
  customTabsSlot?: (element: HTMLSpanElement | null) => void;
  /** A staff-built tab is open, so none of these is. */
  customTabOpen?: boolean;
  daqqiSettingsOpen: boolean;
  setDaqqiSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  collOnlineSelected: Set<string>;
  courses: Course[];
  bundles: Bundle[];
  staffMembers: StaffMember[];
  housingMap: Map<string, HousingInfo>;
  subCsDistributing: boolean;
  setSubCsDistributing: (v: boolean) => void;
  actionSubscribers: SubscriberItem[];
  reloadSubscribers: () => Promise<void>;
  notify: NotifyFn;
}

const MARKET_TAB: Partial<Record<ViewTabKey, Market>> = { 'real-local': 'local', 'real-saudi': 'saudi', 'real-intl': 'intl' };
const TERMINAL = ['finished', 'paused', 'refunded', 'refund_pending'];
// The client's row ends with their English name, national id and the Drive links of the pictures on file.
const PICTURE_HEADERS = ['الاسم بالإنجليزي','الرقم القومي','رابط الصورة الشخصية','رابط صورة الهوية'];
const pictureColumns = (s: SubscriberItem) => [s.nameEn || '', s.nationalId || '', s.personalPhotoUrl || '', s.idPhotoUrl || ''];

export function ViewTabsBar({
  isDaqqiClientsTab, allCombined, isIntlSub, marketOf, collOnlineViewTab, setCollOnlineViewTab,
  setCollOnlinePage, filtered, tabCounts, countsLoading = false, matchingCount, unassignedTotal, loadForExport, isOnlineManager, isCollection = false, isDaqqiManager, isAdmin, setOmNewSubOpen, onOpenSectionTabs,
  onOpenCollectionSettings, onOpenImport, customTabsSlot, customTabOpen = false,
  daqqiSettingsOpen, setDaqqiSettingsOpen, collOnlineSelected, courses, bundles, staffMembers, housingMap,
  subCsDistributing, setSubCsDistributing, actionSubscribers, reloadSubscribers, notify,
}: Props) {
  // The items the table lists — a track as the track.
  const courseTitles = (s: SubscriberItem) => moneyItemsOf(s).filter(item => !item.partOf).map(item => item.title).join(' | ');
  const toExport = async () => {
    const source = loadForExport ? await loadForExport() : filtered;
    return collOnlineSelected.size > 0 ? source.filter(s => collOnlineSelected.has(s.id)) : source;
  };
  // One export, in the settings menu on both halves of the screen. The online
  // half had it among the filters and the Dokki half in its menu.
  const exportRows = async () => {
    const rows = (await toExport()).map(s => {
      // What is paid and what is left, of the same items (courses and tracks) as the table: the paid
      // column added certificates and books to it, and the remaining one did not.
      const balance = subscriberBalance(s, courses, bundles);
      const paid = Math.round(balance.paidEgp);
      const remaining = Math.round(balance.remainingEgp);
      if (isDaqqiClientsTab) {
        const hInfo = housingMap.get(s.id);
        return [s.name, s.phone, s.email, s.branch || '', courseTitles(s), s.clientStatus || s.status || '', paid, remaining,
          hInfo?.roundCode || '', hInfo?.receptionName || '', cairoDay(s.createdAt), s.clientCode || '', ...pictureColumns(s)];
      }
      const agent = staffMembers.find(st => st.id === s.assignedCsId)?.name || '';
      return [s.name, s.phone, s.email, s.branch || '', courseTitles(s), s.clientStatus || s.status || '', paid, remaining,
        agent, cairoDay(s.createdAt), s.clientCode || '', ...pictureColumns(s)];
    });
    const header = isDaqqiClientsTab
      ? ['الاسم','الهاتف','الإيميل','الفرع','الكورسات','الحالة','المدفوع (ج.م)','المتبقي (ج.م)','الروند','الرسيبشن','تاريخ الاشتراك','الكود', ...PICTURE_HEADERS]
      : ['الاسم','الهاتف','الإيميل','الفرع','الكورسات','الحالة','المدفوع (ج.م)','المتبقي (ج.م)','مسئول التحصيل','تاريخ الاشتراك','الكود', ...PICTURE_HEADERS];
    downloadCsv(`${isDaqqiClientsTab ? 'daqqi' : 'online'}-clients-${cairoDateOnly()}`, [header, ...rows]);
    setDaqqiSettingsOpen(false);
  };
  const exportCsv = () => { void exportRows(); };

  const menuItem = 'w-full text-right px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 flex items-center gap-2 disabled:opacity-60';
  const unassignedCount = unassignedTotal ?? allCombined.filter(s => !s.assignedCsId).length;
  const canDistribute = isOnlineManager || isAdmin;
  // «توزيع غير المُسندين», from the settings menu: the collection rules on
  // «التحصيل: التوزيع والشيتات» decide who gets whom.
  const distribute = async () => {
    setDaqqiSettingsOpen(false);
    const toDistribute = unassignedTotal ?? actionSubscribers.filter(s => !s.assignedCsId).length;
    if (!await confirmDialog(`توزيع ${toDistribute} مشترك غير مُسند على موظفي التحصيل؟`)) return;
    setSubCsDistributing(true);
    try {
      const result = await mysqlAdmin.bulkAssignCollection();
      await reloadSubscribers();
      notify('success', `✅ تم توزيع ${result.assigned} مشترك على ${result.staffCount} موظف`);
    } catch (e: unknown) {
      notify('error', `❌ فشل التوزيع: ${errorMessage(e)}`);
    } finally { setSubCsDistributing(false); }
  };

  return (
    <div className="mb-3 border border-gray-200 rounded-2xl bg-gray-50 p-2">
      {/* Small enough to sit on one line without scrolling; on a narrow
          screen they wrap rather than slide out of sight. On a phone the buttons go under them: beside
          them the tabs were squeezed into a column one tab wide. */}
      <div className="flex flex-wrap items-start gap-2 md:flex-nowrap">
        <div className="flex min-w-0 basis-full flex-wrap items-center gap-1 md:flex-1 md:basis-0">
          {([
            // Everyone not finished, paused or refunded — what it always showed.
            { key: 'active'     as const, label: 'النشطين', title: 'كل العملاء الحاليين: محلي وسعودي ودولي، من غير المنتهين والمتوقفين والمستردين', color: 'blue'   },
            // What the client pays in: جنيه، ريال، دولار (onlineClientsUtils).
            { key: 'real-local' as const, label: '🇪🇬 محلي', title: 'المحليين الحاليين اللي عندهم كورس مفتوح أو حجز — جزء من «النشطين»', color: 'teal'   },
            { key: 'real-saudi' as const, label: '🇸🇦 سعودي', title: 'كل عملاء السعودية: الحاليين والمنتهين والمتوقفين والقدام (من غير المستردين)', color: 'emerald' },
            { key: 'real-intl'  as const, label: '🌍 دولي', title: 'كل العملاء الدوليين: الحاليين والمنتهين والمتوقفين والقدام (من غير المستردين)', color: 'cyan'   },
            { key: 'finished'   as const, label: 'المنتهين', title: 'المحليين المنتهين (السعودي والدولي في تبويبهم)', color: 'green'  },
            { key: 'paused'     as const, label: 'المتوقفين', title: 'المحليين المتوقفين (السعودي والدولي في تبويبهم)', color: 'amber'  },
            { key: 'refunded'   as const, label: 'المستردين',     color: 'red'    },
            ...(isDaqqiClientsTab ? [
              // «عملاء 24» and «عملاء 25» are folded into المنتهين / المتوقفين; what is older than 2024 has this tab.
              { key: 'old_data'  as const, label: 'عملاء قبل 24',  color: 'slate'  },
              // 9 Dec 2026, the owner: a client saved with no course and no payment leaves «النشطين» and waits here (api/lib/staffClientsView.js).
              { key: 'no_subscription' as const, label: 'مسجّلين بدون اشتراك', title: 'عملاء اتسجلوا من غير كورس ولا دفعة — مش محسوبين في «النشطين»', color: 'violet' },
            ] : [
              { key: 'old_local' as const, label: '🏠 محلي قديم',  color: 'indigo' },
            ]),
          ] as {key:ViewTabKey;label:string;title?:string;color:string}[]).filter(vt => !isDaqqiClientsTab || !MARKET_TAB[vt.key]).map(vt => {
            const market = MARKET_TAB[vt.key];
            const base = vt.key === 'old_local' ? allCombined.filter(s => !isIntlSub(s)) : allCombined;
            const cnt = tabCounts ? (tabCounts[vt.key] ?? 0) : vt.key === 'active'
              ? allCombined.filter(s => s.isActive !== false && !TERMINAL.includes(s.clientStatus||'') && !['old_data', 'daqqi_old_local', 'daqqi_old_intl', ...(isDaqqiClientsTab ? [] : ['old_local', 'old_intl'])].includes(s.clientStatus || '')).length
              : market
              ? allCombined.filter(s => marketOf(s) === market && s.isActive !== false && (market === 'local' ? !TERMINAL.includes(s.clientStatus||'') && (s.enrolledCourseIds||[]).length > 0 : !['refunded', 'refund_pending'].includes(s.clientStatus||''))).length
              : vt.key === 'old_local' ? base.filter(s => s.clientStatus === 'old_local' || s.clientStatus === 'old_intl').length
              : vt.key === 'refunded' ? allCombined.filter(s => s.clientStatus === 'refunded' || s.clientStatus === 'refund_pending').length
              : allCombined.filter(s => s.clientStatus === vt.key).length;
            const active = !customTabOpen && collOnlineViewTab === vt.key;
            const colorMap: Record<string,string> = {
              blue:    active ? 'bg-blue-600 text-white border-blue-600'       : 'border-blue-200 text-blue-700 hover:bg-blue-100',
              teal:    active ? 'bg-teal-600 text-white border-teal-600'       : 'border-teal-200 text-teal-700 hover:bg-teal-100',
              emerald: active ? 'bg-emerald-600 text-white border-emerald-600' : 'border-emerald-200 text-emerald-700 hover:bg-emerald-100',
              cyan:    active ? 'bg-cyan-600 text-white border-cyan-600'       : 'border-cyan-200 text-cyan-700 hover:bg-cyan-100',
              green:   active ? 'bg-green-600 text-white border-green-600'     : 'border-green-200 text-green-700 hover:bg-green-100',
              amber:   active ? 'bg-amber-500 text-white border-amber-500'     : 'border-amber-200 text-amber-700 hover:bg-amber-100',
              red:     active ? 'bg-red-600 text-white border-red-600'         : 'border-red-200 text-red-700 hover:bg-red-100',
              purple:  active ? 'bg-purple-600 text-white border-purple-600'   : 'border-purple-200 text-purple-700 hover:bg-purple-100',
              slate:   active ? 'bg-slate-600 text-white border-slate-600'     : 'border-slate-200 text-slate-700 hover:bg-slate-100',
              indigo:  active ? 'bg-indigo-600 text-white border-indigo-600'   : 'border-indigo-200 text-indigo-700 hover:bg-indigo-100',
              violet:  active ? 'bg-violet-600 text-white border-violet-600'   : 'border-violet-200 text-violet-700 hover:bg-violet-100',
            };
            return (
              <button key={vt.key} title={vt.title} onClick={() => { setCollOnlineViewTab(vt.key); setCollOnlinePage(1); }}
                className={`shrink-0 border rounded-lg px-2 py-1 text-[11px] font-bold transition flex items-center gap-1 ${colorMap[vt.color]}`}>
                {vt.label} <span className={`inline-flex items-center justify-center min-w-[1rem] h-4 px-1 rounded-full text-[9px] font-extrabold ${active?'bg-white/30':'bg-gray-200 text-gray-600'}`}><CountFigure value={cnt} loading={countsLoading} /></span>
              </button>
            );
          })}
          {/* The staff-built tabs draw here, after the built-in ones — not in
              a strip of their own above the numbers. */}
          <span ref={customTabsSlot} className="contents" />
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="text-[10px] text-gray-400"><CountFigure value={matchingCount ?? filtered.length} loading={countsLoading} /> مطابق</span>
          {(isOnlineManager || isDaqqiManager || isAdmin || isCollection) && (
            <button onClick={() => setOmNewSubOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 transition shadow-sm">
              <Plus size={12} /> مشترك جديد
            </button>
          )}
          <div className="relative">
            <button onClick={() => setDaqqiSettingsOpen(p => !p)} title="الإعدادات" aria-label="الإعدادات"
              className="relative flex h-8 w-8 items-center justify-center rounded-lg border border-gray-300 bg-white text-gray-700 transition hover:bg-gray-100">
              <Settings size={15} />
              {!isDaqqiClientsTab && canDistribute && unassignedCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-teal-600 px-0.5 text-[9px] font-extrabold text-white">{unassignedCount}</span>
              )}
            </button>
            {daqqiSettingsOpen && (
              <div className="absolute left-0 top-full mt-1 bg-white border border-gray-200 rounded-xl shadow-lg z-30 min-w-[220px] py-1">
                {onOpenSectionTabs && (
                  <button onClick={() => { onOpenSectionTabs(); setDaqqiSettingsOpen(false); }} className={menuItem}>
                    🗂️ تابات القسم
                  </button>
                )}
                {!isDaqqiClientsTab && canDistribute && (
                  <button disabled={subCsDistributing} onClick={() => { void distribute(); }} className={menuItem}>
                    <Users size={14}/> {subCsDistributing ? 'جاري التوزيع…' : `توزيع غير المُسندين على التحصيل (${unassignedCount})`}
                  </button>
                )}
                {!isDaqqiClientsTab && onOpenCollectionSettings && (
                  <button onClick={() => { onOpenCollectionSettings(); setDaqqiSettingsOpen(false); }} className={menuItem}>
                    👥 التحصيل: التوزيع والشيتات
                  </button>
                )}
                {!isDaqqiClientsTab && onOpenImport && (
                  <button onClick={() => { onOpenImport(); setDaqqiSettingsOpen(false); }} className={menuItem}>
                    📥 استيراد عملاء
                  </button>
                )}
                <button onClick={exportCsv} className={menuItem}>
                  <Download size={14}/> {collOnlineSelected.size > 0 ? `تصدير المحدد (${collOnlineSelected.size})` : 'تصدير CSV'}
                </button>
                {isDaqqiClientsTab && (
                  <button onClick={() => { setCollOnlineViewTab('old_data'); setDaqqiSettingsOpen(false); }} className={menuItem}>
                    📂 استيراد داتا قديمة
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
