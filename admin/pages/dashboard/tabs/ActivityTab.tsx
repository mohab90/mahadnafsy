import React, { useEffect, useMemo, useState } from 'react';
import { Activity, Database, Download, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { useSiteData } from '../../../context/SiteDataContext';
import { DataTable } from '../../../components/shared/DataTable';
import { confirmDialog } from '../../../../shared/ui/confirmDialog';
import { promptDialog } from '../../../../shared/ui/promptDialog';
import { downloadCsv as writeCsv } from '../../../../shared/csv';
import { ActivityFilters } from './activity-log/ActivityFilters';
import { ACTIVITY_COLUMNS } from './activity-log/activityColumns';
import { actorOptions, contentBackup, CSV_HEADER, csvRowsOf, exportStamp, FULL_EXPORTS, NO_FILTERS, type LogRow } from './activity-log/activityLogModel';
import { useActivityLog } from './activity-log/useActivityLog';

interface Props {
  isSalesOnly: boolean;
}

function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * «سجل النظام محتاج تطوير اكتر ويسجل تفاصيل اكتر وكل حاجة بتحصل واسم المسئول
 * مش ايميله ومحتاجين يضاف القسم». Every change made from the panel, by name and
 * department, said in words, with what was sent — searched and filtered on the
 * server, where the whole log is, not in the last 200 rows the browser held.
 */
const ActivityTab: React.FC<Props> = ({ isSalesOnly }) => {
  const {
    isAdmin, clearAllData, courses, bundles, lectures, chapters, therapists, testimonials,
    staffMembers, consultations, communityPosts, communityLibraryItems,
    communityVideos, communityEvents, discounts, content, ensureLectures, ensureSiteLists,
  } = useSiteData();

  // The content backup's lists — every lecture, the community, the consultations, the discounts — are read when the backup is asked for, not on opening the log:
  // the log downloaded 3,000 lectures and the rest on every visit for a button seldom pressed (6 Dec 2026 review, P14). Once they are in, the file is written
  // from them on the next render.
  const [backup, setBackup] = useState<'idle' | 'loading' | 'ready'>('idle');
  const askBackup = async () => {
    setBackup('loading');
    await Promise.allSettled([ensureLectures(), ensureSiteLists(['consultations', 'community', 'testimonials', 'discounts'])]);
    setBackup('ready');
  };
  useEffect(() => {
    if (backup !== 'ready') return;
    downloadJson(`backup_site_content_${exportStamp(new Date())}.json`, contentBackup({
      courses, bundles, lectures, chapters, therapists, testimonials,
      staffMembers, consultations, communityPosts, communityLibraryItems,
      communityVideos, communityEvents, discounts, content,
    }, new Date()));
    setBackup('idle');
  }, [backup, courses, bundles, lectures, chapters, therapists, testimonials, staffMembers, consultations, communityPosts, communityLibraryItems, communityVideos, communityEvents, discounts, content]);

  const log = useActivityLog();
  const { rows, loading, hasMore } = log;
  const actors = useMemo(() => actorOptions(staffMembers), [staffMembers]);
  const stamp = exportStamp(new Date());

  return (
    <div className="space-y-5" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white p-4">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-lg bg-slate-900 text-white">
            <Activity size={20} />
          </div>
          <div>
            <h3 className="text-lg font-extrabold text-gray-900">سجل النظام</h3>
            <p className="text-xs text-gray-500">كل تعديل اتعمل من اللوحة — مين عمله وقسمه وعمل إيه وبإيه · {rows.length}{hasMore ? '+' : ''} حركة</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void log.load(0)} disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} تحديث
          </button>
          <button
            type="button"
            onClick={() => writeCsv(`activity_logs_${stamp}.csv`, [CSV_HEADER, ...csvRowsOf(rows)])}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700 hover:bg-gray-50"
          >
            <Download size={14} /> CSV — الصفوف المعروضة ({rows.length})
          </button>
          {isAdmin && (
            <button
              type="button"
              disabled={backup !== 'idle'}
              onClick={() => void askBackup()}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-100"
            >
              {backup === 'idle' ? <Database size={14} /> : <Loader2 size={14} className="animate-spin" />} نسخة المحتوى والكتالوج (JSON)
            </button>
          )}
          {isAdmin && FULL_EXPORTS.map(([kind, name, label]) => (
            <button key={kind} type="button" disabled={!!log.exporting} onClick={() => void log.exportAll(kind, name)}
              className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
              {log.exporting === kind ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} {label} (CSV)
            </button>
          ))}
          {!isSalesOnly && (
            <button
              type="button"
              onClick={async () => {
                if (!await confirmDialog('سيتم مسح جميع البيانات المحلية. هل أنت متأكد؟')) return;
                if ((await promptDialog('اكتب كلمة حذف للتأكيد:'))?.trim() !== 'حذف') return;
                clearAllData();
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700 hover:bg-red-100"
            >
              <Trash2 size={14} /> استعادة الافتراضي
            </button>
          )}
        </div>
      </div>

      {log.exportError && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{log.exportError}</div>}
      <ActivityFilters draft={log.draft} onField={log.setField} onClear={() => log.setDraft(NO_FILTERS)} actors={actors} />

      {log.error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{log.error}</div>}

      <DataTable<LogRow> data={rows} columns={ACTIVITY_COLUMNS} loading={loading && !rows.length} total={rows.length} limit={rows.length || 25} />

      {hasMore && (
        <button type="button" disabled={loading} onClick={() => void log.load(rows.length)}
          className="mx-auto flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-5 py-2 text-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          {loading && <Loader2 size={14} className="animate-spin" />} تحميل المزيد
        </button>
      )}
    </div>
  );
};

export default ActivityTab;
