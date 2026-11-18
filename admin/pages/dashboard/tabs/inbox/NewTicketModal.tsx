import React, { useState } from 'react';
import { Modal } from '../../../../../shared/ui/Modal';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CATEGORY_LABEL, PRIORITY_META } from './inboxModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

// A problem taken by phone or in person. The phone number finds the client on
// the server, so the ticket and its resolution land on their file.
export function NewTicketModal({ notify, onClose, onCreated }: { notify: NotifyFn; onClose: () => void; onCreated: () => void }) {
  const [draft, setDraft] = useState({ subject: '', body: '', name: '', phone: '', category: 'client_problem', priority: '' });
  const [saving, setSaving] = useState(false);
  const field = 'w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200';
  const save = async () => {
    if (!draft.subject.trim() || !draft.body.trim()) { notify('error', 'اكتب عنوان المشكلة وتفاصيلها'); return; }
    setSaving(true);
    try {
      await mysqlAdmin.adminPost('/admin/cs/tickets', {
        subject: draft.subject.trim(), body: draft.body.trim(), name: draft.name.trim(), phone: draft.phone.trim(),
        category: draft.category, ...(draft.priority ? { priority: draft.priority } : {}), channel: 'phone',
      });
      notify('success', 'التذكرة اتفتحت');
      onCreated();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر فتح التذكرة');
    } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={onClose} title="تذكرة جديدة" size="sm">
      <div className="space-y-2">
        <input value={draft.subject} onChange={event => setDraft(d => ({ ...d, subject: event.target.value }))} placeholder="عنوان المشكلة *" className={field} />
        <textarea value={draft.body} onChange={event => setDraft(d => ({ ...d, body: event.target.value }))} rows={3} placeholder="المشكلة بالتفصيل *" className={`${field} resize-none`} />
        <div className="grid grid-cols-2 gap-2">
          <input value={draft.name} onChange={event => setDraft(d => ({ ...d, name: event.target.value }))} placeholder="اسم العميل" className={field} />
          <input value={draft.phone} onChange={event => setDraft(d => ({ ...d, phone: event.target.value }))} placeholder="التليفون" dir="ltr" className={field} />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <select value={draft.category} onChange={event => setDraft(d => ({ ...d, category: event.target.value }))} className={field} aria-label="النوع">
            {Object.entries(CATEGORY_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <select value={draft.priority} onChange={event => setDraft(d => ({ ...d, priority: event.target.value }))} className={field} aria-label="الأولوية">
            <option value="">الأولوية حسب النوع</option>
            {Object.entries(PRIORITY_META).map(([key, meta]) => <option key={key} value={key}>{meta.label}</option>)}
          </select>
        </div>
        <div className="flex gap-2 pt-1">
          <button onClick={onClose} className="flex-1 rounded-xl border border-slate-200 py-2 text-sm hover:bg-slate-50">إلغاء</button>
          <button disabled={saving} onClick={() => void save()} className="flex-1 rounded-xl bg-indigo-600 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">{saving ? '⏳…' : 'فتح التذكرة'}</button>
        </div>
      </div>
    </Modal>
  );
}
