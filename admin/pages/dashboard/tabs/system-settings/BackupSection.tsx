import React, { useState, useEffect, useCallback } from 'react';
import { Database, Download, RefreshCw, HardDrive, Loader2 } from 'lucide-react';
import { CAIRO_TIME_ZONE } from '../../../../../shared/cairoDate';
import { adminHeaders, type NotifyFn } from './systemSettingsApi';

type BackupLog = { filename?: string; size_bytes?: number; status?: string; created_at?: string; fileExists?: boolean };
type BackupFile = { name: string; bytes: number; at: string; credible?: boolean };
type BackupStatus = { staleOrMissing?: boolean; lastBackupAt?: string; totalBackups?: number; backupDir?: string; lastBackupBytes?: number; undersizedFiles?: number };

/** A byte count as people read a file: B, KB or MB; «—» for nothing. */
export const fmtSize = (bytes?: number) => {
  if (!bytes) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const BackupSection: React.FC<{ notify: NotifyFn }> = ({ notify }) => {
  const [backups, setBackups] = useState<BackupLog[]>([]);
  // The archives actually on disk. This panel used to render only `backups` —
  // rows from the backup_logs table — and that table held three failed runs
  // from July and nothing since. So the screen that answers "are we backed up?"
  // showed three red FAILED lines while 23 healthy daily dumps sat on the
  // server, the newest of them from that morning. It said the opposite of the
  // truth, which is worse than saying nothing.
  const [files, setFiles] = useState<BackupFile[]>([]);
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [listRes, statusRes] = await Promise.all([
        fetch('/api/admin/backups', { credentials: 'include', headers: adminHeaders() }),
        fetch('/api/admin/backup-status', { credentials: 'include', headers: adminHeaders() }),
      ]);
      const d = await listRes.json();
      setBackups(d.backups || []);
      setFiles(d.files || []);
      setStatus(await statusRes.json().catch(() => null));
    } catch { notify('error', 'خطأ في تحميل النسخ'); }
    finally { setLoading(false); }
  }, [notify]);

  useEffect(() => { load(); }, [load]);

  async function triggerBackup() {
    setTriggering(true);
    try {
      const r = await fetch('/api/admin/backup-now', { method: 'POST', credentials: 'include', headers: adminHeaders() });
      const d = await r.json();
      if (d.ok) { notify('success', 'تم تشغيل النسخ الاحتياطي'); await load(); }
      else notify('error', d.error || 'خطأ');
    } catch { notify('error', 'خطأ في الاتصال'); }
    finally { setTriggering(false); }
  }

  function download(filename: string) {
    const url = `/api/admin/backups/download/${encodeURIComponent(filename)}`;
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  return (
    <div className="space-y-5" dir="rtl">
      <div className="bg-gradient-to-l from-slate-700 to-slate-600 rounded-2xl p-5 text-white">
        <h3 className="font-bold text-lg flex items-center gap-2"><Database size={20} />النسخ الاحتياطية</h3>
        <p className="text-slate-300 text-sm mt-1">نسخ احتياطية تلقائية يومية + تنزيل يدوي للملفات</p>
      </div>

      <div className="flex items-center justify-between bg-white border border-gray-200 rounded-2xl p-4">
        <div>
          <p className="text-sm font-bold text-gray-700">تشغيل نسخة احتياطية الآن</p>
          <p className="text-xs text-gray-400 mt-0.5">يُسجّل snapshot + يُشغّل cron النسخ التلقائي</p>
        </div>
        <div className="flex gap-2">
          <button onClick={load} className="flex items-center gap-1.5 border border-gray-200 px-3 py-2 rounded-xl text-sm text-gray-600 hover:bg-gray-50">
            <RefreshCw size={14} />تحديث
          </button>
          <button onClick={triggerBackup} disabled={triggering}
            className="flex items-center gap-2 bg-slate-700 hover:bg-slate-800 text-white text-sm font-bold px-4 py-2 rounded-xl disabled:opacity-50">
            {triggering ? <Loader2 size={15} className="animate-spin" /> : <HardDrive size={15} />}
            نسخ الآن
          </button>
        </div>
      </div>

      {/* What is actually on disk, answered before any log table. */}
      {status && (
        <div className={`rounded-2xl border p-4 ${status.staleOrMissing ? 'border-red-200 bg-red-50' : 'border-green-200 bg-green-50'}`}>
          <p className={`text-sm font-bold ${status.staleOrMissing ? 'text-red-700' : 'text-green-700'}`}>
            {status.staleOrMissing
              ? '⚠️ لا توجد نسخة احتياطية حديثة'
              : `✅ آخر نسخة: ${new Date(status.lastBackupAt || '').toLocaleString('ar-EG', { timeZone: CAIRO_TIME_ZONE })}`}
          </p>
          <p className="mt-1 text-xs text-gray-600">
            {status.totalBackups} نسخة محفوظة في {status.backupDir}
            {status.lastBackupBytes ? ` · حجم الأخيرة ${fmtSize(status.lastBackupBytes)}` : ''}
            {status.undersizedFiles ? ` · ${status.undersizedFiles} ملف أصغر من أن يكون نسخة حقيقية` : ''}
          </p>
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-gray-100">
          <h4 className="font-bold text-gray-700">الملفات المحفوظة {files.length ? `(${files.length})` : ''}</h4>
        </div>
        {loading ? (
          <div className="p-8 text-center text-gray-400"><Loader2 size={24} className="animate-spin mx-auto" /></div>
        ) : files.length === 0 ? (
          <div className="p-8 text-center text-gray-400">لا توجد ملفات نسخ احتياطية على السيرفر</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">اسم الملف</th>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">الحجم</th>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">التاريخ</th>
                <th className="px-4 py-3 text-center text-xs font-bold text-gray-500">تنزيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {files.map(f => (
                <tr key={f.name} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono text-xs text-gray-700">{f.name}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">
                    {fmtSize(f.bytes)}
                    {!f.credible && <span className="mr-1 text-red-600">صغير جدًا</span>}
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-500">{new Date(f.at).toLocaleString('ar-EG', { timeZone: CAIRO_TIME_ZONE })}</td>
                  <td className="px-4 py-3 text-center">
                    <button onClick={() => download(f.name)}
                      className="rounded-lg border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50">تنزيل</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-gray-100">
          {/* Kept, but below the files and named for what it is: a log of runs
              that recorded themselves, which is not the same as the backups
              that exist. */}
          <h4 className="font-bold text-gray-700">سجل عمليات النسخ</h4>
        </div>
        {loading ? (
          <div className="p-8 text-center text-gray-400"><Loader2 size={24} className="animate-spin mx-auto" /></div>
        ) : backups.length === 0 ? (
          <div className="p-8 text-center text-gray-400">لا توجد نسخ احتياطية مسجلة بعد</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">اسم الملف</th>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">الحجم</th>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">الحالة</th>
                <th className="px-4 py-3 text-right text-xs font-bold text-gray-500">التاريخ</th>
                <th className="px-4 py-3 text-center text-xs font-bold text-gray-500">تنزيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {backups.map((b, i) => (
                <tr key={i} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono text-xs text-gray-700">{b.filename || '—'}</td>
                  <td className="px-4 py-3 text-gray-500 text-xs">{fmtSize(b.size_bytes)}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-lg text-xs font-bold ${b.status === 'success' ? 'bg-green-100 text-green-700' : b.status === 'failed' ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-600'}`}>
                      {b.status === 'success' ? '✅ نجح' : b.status === 'failed' ? '❌ فشل' : b.status || '—'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-400 text-xs">{b.created_at ? new Date(b.created_at).toLocaleString('ar-EG-u-nu-latn', { timeZone: CAIRO_TIME_ZONE }) : '—'}</td>
                  <td className="px-4 py-3 text-center">
                    {b.fileExists && b.filename ? (
                      <button onClick={() => download(b.filename!)}
                        className="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 border border-blue-200 bg-blue-50 px-2 py-1 rounded-lg hover:bg-blue-100">
                        <Download size={12} />تنزيل
                      </button>
                    ) : (
                      <span className="text-xs text-gray-300">غير متاح</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

export default BackupSection;
