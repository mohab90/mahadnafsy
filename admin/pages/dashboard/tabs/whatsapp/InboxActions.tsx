// What a rep does with the customer without leaving the conversation (29 Nov 2026, the owner): «إضافة كليد»، «تسجيل تواصل»، «دفع وحجز»، «الملف الشخصي», and «فك الربط» for a
// conversation tied to the wrong client. A customer who only wrote is added first: the other three need somebody to be about.
import { useState } from 'react';
import { CreditCard, IdCard, Link2Off, Loader2, MessageSquareText, UserPlus } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import { cairoDateOnly } from '../../../../../shared/cairoDate';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { useSiteData } from '../../../../context/SiteDataContext';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { ClientContactDialog } from '../../../unified-client/ClientContactLog';

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;
type ThreadRef = { id: string; lead_id: string | null; subscriber_id: string | null; name: string | null; phone: string | null; display_name: string; platform: string; contact_key: string; unadded: boolean; tied: boolean };
type Open = 'lead' | 'contact' | 'pay' | null;

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'حصل خطأ');
const field = 'mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:border-emerald-400 focus:outline-none';
const button = 'flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition';
const base = (import.meta.env.VITE_ROUTER_BASENAME || '/').replace(/\/$/, '');

export function InboxActions({ thread, notify, onChanged, onProfile }: { thread: ThreadRef; notify: Notify; onChanged: () => void; onProfile: (id: string) => void }) {
  const [open, setOpen] = useState<Open>(null);
  const person = thread.subscriber_id || thread.lead_id;
  const close = () => setOpen(null);
  const unlink = async () => {
    if (!await confirmDialog(`فك ربط المحادثة من ${thread.name || 'العميل'}؟`)) return;
    try { await mysqlAdmin.adminPost(`/admin/team-inbox/threads/${thread.id}/unlink`, {}); notify('success', 'اتفك الربط'); onChanged(); } catch (error) { notify('error', errorText(error)); }
  };
  if (thread.unadded || !person) {
    return (
      <div className="flex w-full flex-wrap gap-1.5" data-testid="inbox-actions">
        <button type="button" onClick={() => setOpen('lead')} className={`${button} border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700`}><UserPlus size={13} /> إضافة كليد</button>
        <span className="self-center text-[11px] text-gray-400">ضيفه الأول عشان تسجّل تواصل أو حجز</span>
        {open === 'lead' && <AddLeadDialog thread={thread} notify={notify} onClose={close} onDone={() => { close(); onChanged(); }} />}
      </div>
    );
  }
  return (
    <div className="flex w-full flex-wrap gap-1.5" data-testid="inbox-actions">
      <button type="button" onClick={() => setOpen('contact')} className={`${button} border-sky-200 text-sky-700 hover:bg-sky-50`}><MessageSquareText size={13} /> تسجيل تواصل</button>
      <button type="button" onClick={() => setOpen('pay')} className={`${button} border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700`}><CreditCard size={13} /> دفع وحجز</button>
      <button type="button" onClick={() => onProfile(person)} className={`${button} border-indigo-200 text-indigo-700 hover:bg-indigo-50`}><IdCard size={13} /> الملف الشخصي</button>
      {thread.tied && <button type="button" onClick={() => void unlink()} title="المحادثة مربوطة بالشخص الغلط" className={`${button} border-gray-200 text-gray-500 hover:bg-gray-50`}><Link2Off size={13} /> فك الربط</button>}
      {open === 'contact' && (thread.subscriber_id
        ? <ClientContactDialog subscriber={{ id: thread.subscriber_id, name: thread.display_name }} initialType="whatsapp" notify={notify} onClose={close} onSaved={onChanged} />
        : <LeadContactDialog leadId={person} name={thread.display_name} notify={notify} onClose={close} onDone={() => { close(); onChanged(); }} />)}
      {open === 'pay' && (
        <Modal open onClose={() => { close(); onChanged(); }} size="full" tone="emerald" icon={<CreditCard size={16} />} title={`دفع وحجز — ${thread.display_name}`} subtitle="سجّل الدفعة واقفل الشباك">
          <iframe title="دفع وحجز" src={`${base}/client/${encodeURIComponent(person)}?pay=now&embed=1`} className="h-[75vh] w-full rounded-xl border border-gray-200" />
        </Modal>
      )}
    </div>
  );
}

function Footer({ busy, ready, label, onClose, onSave }: { busy: boolean; ready: boolean; label: string; onClose: () => void; onSave: () => void }) {
  return (
    <div className="flex justify-end gap-2">
      <button type="button" onClick={onClose} className="rounded-xl border border-gray-200 px-4 py-2 text-sm font-bold text-gray-500 hover:bg-gray-50">إلغاء</button>
      <button type="button" onClick={onSave} disabled={busy || !ready} className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-40">
        {busy && <Loader2 size={14} className="animate-spin" />} {label}
      </button>
    </div>
  );
}

function AddLeadDialog({ thread, notify, onClose, onDone }: { thread: ThreadRef; notify: Notify; onClose: () => void; onDone: () => void }) {
  const { courses } = useSiteData();
  const [phone, setPhone] = useState(thread.phone || (thread.platform === 'whatsapp' ? thread.contact_key : ''));
  // A made-up name («ماسنجر …1234», a number) is not a name to put on a lead.
  const [name, setName] = useState(/…|\d{6}/.test(thread.display_name) ? '' : thread.display_name);
  const [courseId, setCourseId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const save = async () => {
    setBusy(true); setProblem('');
    try {
      const result = await mysqlAdmin.adminPost<{ linked?: 'client' | 'lead' }>(`/admin/team-inbox/threads/${thread.id}/lead`, { phone, name, courseId });
      notify('success', result?.linked ? `الرقم مسجّل قبل كده — المحادثة اتربطت بـ${result.linked === 'client' ? 'العميل' : 'الليد'}` : 'اتضاف في «محلي جديد»');
      onDone();
    } catch (error) { setProblem(errorText(error)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} size="md" icon={<UserPlus size={16} />} title="إضافة كليد" subtitle={thread.display_name}
      footer={<Footer busy={busy} ready={Boolean(phone.trim() && name.trim() && courseId)} label="إضافة" onClose={onClose} onSave={() => void save()} />}>
      <div className="space-y-3" dir="rtl">
        <label className="block text-xs font-semibold text-gray-600">رقم الموبايل<input value={phone} onChange={e => setPhone(e.target.value)} dir="ltr" inputMode="tel" className={`${field} text-right`} /></label>
        <label className="block text-xs font-semibold text-gray-600">اسم العميل<input value={name} onChange={e => setName(e.target.value)} className={field} /></label>
        <label className="block text-xs font-semibold text-gray-600">الكورس
          <select value={courseId} onChange={e => setCourseId(e.target.value)} className={field}>
            <option value="">اختار الكورس</option>
            {courses.map(course => <option key={course.id} value={course.id}>{course.titleAr || course.title}</option>)}
          </select>
        </label>
        <p className="text-[11px] text-gray-400">لو الرقم مسجّل قبل كده، المحادثة هتتربط بصاحبه بدل ما يتكرر.</p>
        {problem && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{problem}</p>}
      </div>
    </Modal>
  );
}

function LeadContactDialog({ leadId, name, notify, onClose, onDone }: { leadId: string; name: string; notify: Notify; onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState('whatsapp');
  const [notes, setNotes] = useState('');
  const [nextFollowUp, setNextFollowUp] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const save = async () => {
    setBusy(true); setProblem('');
    try {
      await mysqlAdmin.adminPost(`/admin/crm/leads/${encodeURIComponent(leadId)}/interactions`, { type, notes: notes.trim(), nextFollowUp: nextFollowUp || undefined });
      notify('success', 'اتسجل التواصل');
      onDone();
    } catch (error) { setProblem(errorText(error)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} size="md" icon={<MessageSquareText size={16} />} title="تسجيل تواصل" subtitle={name}
      footer={<Footer busy={busy} ready={Boolean(notes.trim())} label="تسجيل" onClose={onClose} onSave={() => void save()} />}>
      <div className="space-y-3" dir="rtl">
        <label className="block text-xs font-semibold text-gray-600">نوع التواصل
          <select value={type} onChange={e => setType(e.target.value)} className={field}><option value="whatsapp">رسايل</option><option value="call">مكالمة</option><option value="note">ملاحظة</option></select>
        </label>
        <label className="block text-xs font-semibold text-gray-600">حصل إيه<textarea rows={3} value={notes} onChange={e => setNotes(e.target.value)} className={field} /></label>
        <label className="block text-xs font-semibold text-gray-600">المتابعة الجاية (اختياري)<input type="date" min={cairoDateOnly()} value={nextFollowUp} onChange={e => setNextFollowUp(e.target.value)} className={field} /></label>
        {problem && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{problem}</p>}
      </div>
    </Modal>
  );
}
