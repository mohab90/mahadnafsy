import React, { useEffect, useState } from 'react';
import { Modal } from '../../../../../shared/ui/Modal';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { CATEGORY_LABEL, PRIORITY_META } from './inboxModel';
import { pickClients } from '../financial/clientPicker';
import type { SubscriberItem } from '../../../../types';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

// A problem taken by phone or in person. The client is picked here by name, number or code (7 Dec 2026, «مفيش اختيار عميل في الفورم»); with none picked,
// the phone number finds the client on the server. Either way the ticket and its resolution land on their file.
export function NewTicketModal({ notify, onClose, onCreated }: { notify: NotifyFn; onClose: () => void; onCreated: () => void }) {
  const [draft, setDraft] = useState({ subject: '', body: '', name: '', phone: '', category: 'client_problem', priority: '' });
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<SubscriberItem[]>([]);
  const [client, setClient] = useState<SubscriberItem | null>(null);
  useEffect(() => {
    if (client || search.trim().length < 2) { setFound([]); return undefined; }
    let cancelled = false;
    const timer = setTimeout(() => {
      pickClients(search.trim()).then(list => { if (!cancelled) setFound(list); }).catch(() => { if (!cancelled) setFound([]); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [search, client]);
  const field = 'w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-200';
  const save = async () => {
    if (!draft.subject.trim() || !draft.body.trim()) { notify('error', 'اكتب عنوان المشكلة وتفاصيلها'); return; }
    setSaving(true);
    try {
      await mysqlAdmin.adminPost('/admin/cs/tickets', {
        subject: draft.subject.trim(), body: draft.body.trim(), name: draft.name.trim(), phone: draft.phone.trim(), ...(client ? { subscriber_id: client.id } : {}),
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
        {client ? (
          <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm">
            <span className="font-bold text-emerald-800">{client.name}{client.clientCode ? ` (${client.clientCode})` : ''}</span>
            <button type="button" onClick={() => { setClient(null); setSearch(''); }} className="text-xs text-slate-500 hover:text-red-600">تغيير</button>
          </div>
        ) : (
          <div>
            <input value={search} onChange={event => setSearch(event.target.value)} placeholder="العميل: ابحث بالاسم أو الرقم أو الكود" className={field} />
            {found.length > 0 && (
              <div className="mt-1 max-h-40 overflow-y-auto rounded-xl border border-slate-200 bg-white">
                {found.map(item => (
                  <button key={item.id} type="button" onClick={() => { setClient(item); setDraft(d => ({ ...d, name: item.name })); }}
                    className="block w-full px-3 py-1.5 text-right text-sm hover:bg-indigo-50">
                    {item.name}{item.clientCode ? ` (${item.clientCode})` : ''}
                  </button>
                ))}
              </div>
            )}
            <p className="mt-1 text-[11px] text-slate-400">مش لاقيه؟ اكتب الاسم والتليفون تحت، والتليفون بيربطها بملفه لو موجود.</p>
          </div>
        )}
        {!client && <div className="grid grid-cols-2 gap-2">
          <input value={draft.name} onChange={event => setDraft(d => ({ ...d, name: event.target.value }))} placeholder="اسم العميل" className={field} />
          <input value={draft.phone} onChange={event => setDraft(d => ({ ...d, phone: event.target.value }))} placeholder="التليفون" dir="ltr" className={field} />
        </div>}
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
