import { useCallback, useEffect, useState } from 'react';
import { Clock, Users, RefreshCw } from 'lucide-react';
import { WaitlistTable } from './course-waitlist/WaitlistTable';
import { addRequest, enrolledText, readReply, statusMessage, waitingCount, type WaitlistEntry, type WaitlistReply, type WaitlistStatus } from './course-waitlist/waitlistModel';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { useStaticData } from '../../../context/siteDataSlices';

type Notify = (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
interface Props { notify: Notify; }

// SUB-01: course_waitlist has a full working backend (list/add/notify) — it just
// never had an admin screen. Seats that free up (unenrollment or refund) now
// auto-notify the top of the queue (SUB-02); this screen covers the rest —
// browsing the queue per course and manually adding/notifying/cancelling entries.
export default function CourseWaitlistTab({ notify }: Props) {
  const { courses } = useStaticData();
  const [courseId, setCourseId] = useState('');
  const [entries, setEntries] = useState<WaitlistEntry[]>([]);
  const [enrolled, setEnrolled] = useState(0);
  const [maxStudents, setMaxStudents] = useState<number | null>(null);
  const [availableSpots, setAvailableSpots] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [addDraft, setAddDraft] = useState({ name: '', email: '', phone: '' });

  useEffect(() => {
    if (!courseId && courses.length > 0) setCourseId(courses[0].id);
  }, [courses, courseId]);

  const load = useCallback(async () => {
    if (!courseId) return;
    setLoading(true);
    try {
      const data = await mysqlAdmin.adminGet<WaitlistReply>(
        `/admin/courses/${encodeURIComponent(courseId)}/waitlist`
      );
      const reply = readReply(data);
      setEntries(reply.entries); setEnrolled(reply.enrolled); setMaxStudents(reply.maxStudents); setAvailableSpots(reply.availableSpots);
    } catch { notify('error', 'فشل تحميل قائمة الانتظار'); }
    finally { setLoading(false); }
  }, [courseId, notify]);

  useEffect(() => { load(); }, [load]);

  const addEntry = async () => {
    const request = addRequest(addDraft);
    if ('error' in request) { notify('error', request.error); return; }
    try {
      await mysqlAdmin.adminPost(`/admin/courses/${encodeURIComponent(courseId)}/waitlist`, request.payload);
      notify('success', 'تمت الإضافة لقائمة الانتظار');
      setAddDraft({ name: '', email: '', phone: '' });
      setShowAdd(false);
      load();
    } catch { notify('error', 'فشلت الإضافة'); }
  };

  const updateStatus = async (id: string, status: WaitlistStatus, alsoNotify = false) => {
    setBusyId(id);
    try {
      const result = await mysqlAdmin.adminPatch<{ ok: boolean; notified?: boolean; reason?: string }>(
        `/admin/courses/${encodeURIComponent(courseId)}/waitlist/${id}`, { status, notify: alsoNotify });
      const message = statusMessage(status, alsoNotify, result);
      notify(message.type, message.text);
      load();
    } catch { notify('error', 'فشل التحديث'); }
    finally { setBusyId(null); }
  };

  const selectedCourse = courses.find(c => c.id === courseId);

  return (
    <div className="space-y-5" dir="rtl">
      <div className="bg-gradient-to-l from-indigo-700 to-blue-600 rounded-2xl p-5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold flex items-center gap-2"><Clock size={22} /> قوائم انتظار الكورسات</h2>
            <p className="text-indigo-200 text-sm mt-0.5">إدارة الراغبين في الانضمام عند اكتمال العدد</p>
          </div>
          <div className="flex gap-2">
            <select value={courseId} onChange={e => setCourseId(e.target.value)}
              className="bg-white/15 border border-white/30 rounded-xl px-3 py-2 text-sm text-white focus:outline-none">
              {courses.map(c => <option key={c.id} value={c.id} className="text-gray-900">{c.title}</option>)}
            </select>
            <button onClick={load} aria-label="تحديث" className="flex items-center gap-1.5 bg-white/15 hover:bg-white/25 text-white px-3 py-2 rounded-xl text-sm">
              <RefreshCw size={14} />
            </button>
            <button onClick={() => setShowAdd(true)} className="flex items-center gap-1.5 bg-white text-indigo-700 font-bold px-3 py-2 rounded-xl text-sm hover:bg-indigo-50">
              <Users size={14} /> إضافة يدوي
            </button>
          </div>
        </div>
        {selectedCourse && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-4">
            <div className="bg-white/15 rounded-xl p-3 text-center">
              <div className="text-xl font-black">{enrolledText(enrolled, maxStudents)}</div>
              <div className="text-xs text-indigo-200 mt-0.5">المسجَّلون</div>
            </div>
            <div className="bg-white/15 rounded-xl p-3 text-center">
              <div className="text-xl font-black">{availableSpots ?? '—'}</div>
              <div className="text-xs text-indigo-200 mt-0.5">مقاعد متاحة</div>
            </div>
            <div className="bg-white/15 rounded-xl p-3 text-center">
              <div className="text-xl font-black">{waitingCount(entries)}</div>
              <div className="text-xs text-indigo-200 mt-0.5">في قائمة الانتظار</div>
            </div>
          </div>
        )}
      </div>

      {showAdd && (
        <div className="bg-white border border-indigo-200 rounded-2xl p-4 shadow-sm">
          <h3 className="font-bold text-gray-800 mb-3">إضافة يدوية لقائمة الانتظار</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input value={addDraft.name} onChange={e => setAddDraft(p => ({ ...p, name: e.target.value }))}
              placeholder="الاسم *" className="border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400" />
            <input value={addDraft.email} onChange={e => setAddDraft(p => ({ ...p, email: e.target.value }))}
              placeholder="البريد الإلكتروني" className="border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400" />
            <input value={addDraft.phone} onChange={e => setAddDraft(p => ({ ...p, phone: e.target.value }))}
              placeholder="رقم الهاتف" className="border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400" />
          </div>
          <div className="flex gap-3 mt-3">
            <button onClick={addEntry} className="bg-indigo-600 text-white px-6 py-2 rounded-xl font-bold text-sm hover:bg-indigo-700">إضافة</button>
            <button onClick={() => setShowAdd(false)} className="bg-gray-100 text-gray-600 px-6 py-2 rounded-xl font-bold text-sm hover:bg-gray-200">إلغاء</button>
          </div>
        </div>
      )}

      <WaitlistTable entries={entries} loading={loading} busyId={busyId} onStatus={updateStatus} />
    </div>
  );
}
