import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, MessageCircle, Plus, Search, UserCheck } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CAIRO_TIME_ZONE } from '../../../../../shared/cairoDate';
import { Modal } from '../../../../../shared/ui/Modal';
import { phoneShown } from '../../../../../shared/phoneDisplay';

// «عملاء السوشيال» (api/routes/social-contacts.js): everyone who wrote to the company on Messenger, WhatsApp or Instagram. They are recorded
// automatically and kept out of «العملاء المحتملين»; a rep who finds a real prospect adds him — phone, name, course — and he becomes a lead
// of «محلي جديد», once.

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;
type Channel = 'whatsapp' | 'messenger' | 'instagram';
type Contact = {
  id: string; name: string; phone: string | null; channel: Channel; lastMessage: string | null; lastMessageAt: string | null;
  lastDirection: 'IN' | 'OUT' | null; assignedTo: string | null; threadId: string | null; addedAt: string | null;
};
type CourseOption = { id: string; title: string };

const CHANNEL: Record<Channel, { label: string; badge: string }> = {
  whatsapp: { label: 'واتساب', badge: 'bg-green-100 text-green-700' },
  messenger: { label: 'ماسنجر', badge: 'bg-blue-100 text-blue-700' },
  instagram: { label: 'انستجرام', badge: 'bg-pink-100 text-pink-700' },
};
const errorText = (error: unknown) => (error instanceof Error ? error.message : 'حصل خطأ');
const dayOf = (iso: string | null) => (iso ? new Date(iso).toLocaleString('ar-EG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: CAIRO_TIME_ZONE }) : '');
// The name Meta or the system gave when nobody did: a number, or «ماسنجر …1234» — not a name to put on a lead.
const isNameless = (contact: Contact) => contact.name === contact.phone || /^(\+?\d+|(ماسنجر|انستجرام) …\S+)$/.test(contact.name);

export function SocialContactsPanel({ notify, courses, onAdded }: { notify: Notify; courses: CourseOption[]; onAdded: () => void }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Contact[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [platform, setPlatform] = useState<Channel | ''>('');
  const [added, setAdded] = useState<'no' | 'yes'>('no');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState<Contact | null>(null);

  const load = useCallback(async () => {
    try {
      const query = new URLSearchParams({ added });
      if (platform) query.set('platform', platform);
      if (search.trim()) query.set('q', search.trim());
      const data = await mysqlAdmin.adminGet<{ total: number; contacts: Contact[] }>(`/admin/social-contacts?${query}`);
      setRows(data.contacts);
      setTotal(data.total);
    } catch (error) { notify('error', errorText(error)); } finally { setLoading(false); }
  }, [added, platform, search, notify]);
  useEffect(() => {
    const id = window.setTimeout(() => { void load(); }, search ? 300 : 0);
    return () => window.clearTimeout(id);
  }, [load, search]);

  return (
    <div className="space-y-3" dir="rtl">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-gray-100 bg-white p-3 shadow-sm">
        <MessageCircle size={18} className="text-emerald-600" />
        <h3 className="font-bold text-gray-800">عملاء السوشيال</h3>
        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700">{total.toLocaleString('ar-EG-u-nu-latn')}</span>
        <div className="flex rounded-lg border border-gray-200 text-xs">
          {([['no', 'لسه ما اتضافوش'], ['yes', 'اتضافوا']] as const).map(([key, label]) => (
            <button key={key} type="button" onClick={() => setAdded(key)} className={`px-3 py-1.5 font-semibold ${added === key ? 'bg-emerald-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}>{label}</button>
          ))}
        </div>
        <div className="flex gap-1">
          {(['', 'whatsapp', 'messenger', 'instagram'] as const).map(key => (
            <button key={key || 'any'} type="button" onClick={() => setPlatform(key)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${platform === key ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-gray-200 text-gray-500'}`}>
              {key ? CHANNEL[key].label : 'كل القنوات'}
            </button>
          ))}
        </div>
        <div className="relative mr-auto min-w-[200px]">
          <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input autoComplete="off" value={search} onChange={e => setSearch(e.target.value)} placeholder="دوّر باسم أو رقم"
            className="w-full rounded-xl border border-gray-200 py-1.5 pl-3 pr-9 text-sm focus:border-emerald-400 focus:outline-none" />
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500">
            <tr>
              <th className="px-3 py-2.5 text-right font-bold">الاسم</th>
              <th className="px-3 py-2.5 text-right font-bold">القناة</th>
              <th className="px-3 py-2.5 text-right font-bold">آخر رسالة</th>
              <th className="px-3 py-2.5 text-right font-bold">المندوبة</th>
              <th className="px-3 py-2.5 text-right font-bold">المحادثة</th>
              <th className="px-3 py-2.5 text-right font-bold">إجراء</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={6} className="py-10 text-center"><Loader2 className="mx-auto animate-spin text-emerald-500" /></td></tr>}
            {!loading && rows.length === 0 && (
              <tr><td colSpan={6} className="py-10 text-center text-sm text-gray-400">{added === 'no' ? 'مفيش حد مستني يتضاف.' : 'لسه ما اتضافش حد.'}</td></tr>
            )}
            {rows.map(contact => (
              <tr key={contact.id} className="border-t border-gray-50 hover:bg-gray-50">
                <td className="px-3 py-2.5">
                  <div className="font-bold text-gray-800">{contact.name}</div>
                  {contact.phone && contact.phone !== contact.name && <div dir="ltr" className="text-right text-xs text-gray-400">{phoneShown(contact.phone)}</div>}
                </td>
                <td className="px-3 py-2.5"><span className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${CHANNEL[contact.channel].badge}`}>{CHANNEL[contact.channel].label}</span></td>
                <td className="max-w-[260px] px-3 py-2.5">
                  <div className="truncate text-xs text-gray-600">{contact.lastDirection === 'OUT' ? 'إنت: ' : ''}{contact.lastMessage || '—'}</div>
                  <div className="text-[10px] text-gray-400">{dayOf(contact.lastMessageAt)}</div>
                </td>
                <td className="px-3 py-2.5 text-xs text-gray-600">{contact.assignedTo || 'مش متوزعة'}</td>
                <td className="px-3 py-2.5">
                  {contact.threadId
                    ? <button type="button" onClick={() => navigate(`/dashboard/team_inbox?thread=${encodeURIComponent(contact.threadId || '')}`)} className="text-xs font-bold text-indigo-600 hover:underline">افتح المحادثة</button>
                    : <span className="text-xs text-gray-300">—</span>}
                </td>
                <td className="px-3 py-2.5">
                  {contact.addedAt
                    ? <span className="flex items-center gap-1 text-xs font-bold text-emerald-700"><UserCheck size={14} /> اتضاف {dayOf(contact.addedAt)}</span>
                    : <button type="button" onClick={() => setAdding(contact)} className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"><Plus size={13} /> إضافة</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {adding && (
        <AddDialog contact={adding} courses={courses} notify={notify} onClose={() => setAdding(null)}
          onDone={() => { setAdding(null); void load(); onAdded(); }} />
      )}
    </div>
  );
}

function AddDialog({ contact, courses, notify, onClose, onDone }: {
  contact: Contact; courses: CourseOption[]; notify: Notify; onClose: () => void; onDone: () => void;
}) {
  const [phone, setPhone] = useState(contact.phone || '');
  const [name, setName] = useState(isNameless(contact) ? '' : contact.name);
  const [courseId, setCourseId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const save = async () => {
    setBusy(true); setProblem('');
    try {
      const result = await mysqlAdmin.adminPost<{ assignedTo: string | null }>(`/admin/social-contacts/${encodeURIComponent(contact.id)}/add`, { phone, name, courseId });
      notify('success', `اتضاف في «محلي جديد»${result?.assignedTo ? ` مع ${result.assignedTo}` : ''}`);
      onDone();
    } catch (error) { setProblem(errorText(error)); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={`إضافة ${contact.name} لـ«محلي جديد»`} size="md"
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-gray-200 px-4 py-2 text-sm font-bold text-gray-500 hover:bg-gray-50">إلغاء</button>
          <button type="button" onClick={save} disabled={busy || !phone.trim() || !name.trim() || !courseId}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-40">
            {busy && <Loader2 size={14} className="animate-spin" />} إضافة
          </button>
        </div>
      )}>
      <div className="space-y-3" dir="rtl">
        <p className="text-xs text-gray-500">هيتسجل عميل محتمل مصدره {CHANNEL[contact.channel].label}، ومعاه نفس المحادثة.</p>
        <label className="block text-xs font-semibold text-gray-600">رقم الموبايل
          <input value={phone} onChange={e => setPhone(e.target.value)} dir="ltr" inputMode="tel" placeholder="01012345678"
            className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-right focus:border-emerald-400 focus:outline-none" />
        </label>
        <label className="block text-xs font-semibold text-gray-600">اسم العميل
          <input value={name} onChange={e => setName(e.target.value)}
            className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none" />
        </label>
        <label className="block text-xs font-semibold text-gray-600">الكورس
          <select value={courseId} onChange={e => setCourseId(e.target.value)} className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm">
            <option value="">اختار الكورس</option>
            {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
          </select>
        </label>
        {problem && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{problem}</p>}
      </div>
    </Modal>
  );
}
