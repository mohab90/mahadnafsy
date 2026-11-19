import React, { useState } from 'react';
import { Building2, ExternalLink, NotebookPen, Save } from 'lucide-react';
import { BRANCH_LABEL, PRIORITY_META, fmtDate, type InboxItem, type TicketReply } from './inboxModel';
import { phoneShown } from '../../../../../shared/phoneDisplay';

// A problem an employee raised is an internal case, not a chat with the client (19 Nov 2026): who raised it, about which
// client, who holds it, and the staff's notes — which the client never sees. Reaching the client is the contact buttons.
export function InternalCasePanel({ item, notes, loading, closed, busy, contact, onOpenClient, onSaveNote }: {
  item: InboxItem;
  notes: TicketReply[];
  loading: boolean;
  closed: boolean;
  busy: boolean;
  contact: React.ReactNode;
  onOpenClient: (() => void) | null;
  onSaveNote: (text: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState('');
  const fact = (label: string, value: React.ReactNode) => (
    <div className="rounded-lg bg-white px-2.5 py-1.5">
      <p className="text-[10px] font-bold text-amber-700">{label}</p>
      <div className="text-xs font-extrabold text-slate-800">{value}</div>
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3">
        <p className="mb-2 flex items-center gap-1.5 text-sm font-extrabold text-amber-900">
          <Building2 size={16} /> حالة داخلية — رفعها موظف، ومش محادثة مع العميل
        </p>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
          {fact('رفعها', item.raisedBy || '—')}
          {fact('عن العميل', (
            <span className="flex flex-wrap items-center gap-1">
              {item.person}
              {item.clientCode && <span className="text-[10px] text-slate-400">{item.clientCode}</span>}
              {onOpenClient && (
                <button type="button" onClick={onOpenClient} className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 hover:underline">
                  <ExternalLink size={10} /> الملف
                </button>
              )}
            </span>
          ))}
          {fact('المسئول عنها', item.assigneeName || 'لسه محدش استلمها')}
          {fact('الأولوية', <span className={PRIORITY_META[item.priority]?.cls}>{PRIORITY_META[item.priority]?.label || item.priority}</span>)}
          {fact('الفرع', item.branch ? (BRANCH_LABEL[item.branch.toUpperCase()] || item.branch) : '—')}
          {fact('اتفتحت', fmtDate(item.createdAt))}
        </div>
        {item.phone && <p className="mt-2 text-[11px] font-bold text-amber-800">تليفون العميل: <span dir="ltr">{phoneShown(item.phone)}</span></p>}
      </div>

      <div className="space-y-2">
        <p className="flex items-center gap-1 text-xs font-bold text-slate-500"><NotebookPen size={13} /> الملاحظات الداخلية</p>
        {loading ? (
          <p className="py-3 text-center text-sm text-slate-400">جاري التحميل…</p>
        ) : notes.length === 0 ? (
          <p className="text-xs text-slate-400">مفيش ملاحظات لسه.</p>
        ) : (
          <ol className="space-y-2 border-r-2 border-amber-200 pr-3">
            {notes.map(note => (
              <li key={note.id} className="rounded-lg border border-slate-200 bg-white p-2.5 text-sm">
                <p className="mb-1 flex flex-wrap items-center gap-1 text-[10px] font-bold text-slate-400">
                  {note.author} · {fmtDate(note.at)}
                  {!note.internal && <span className="rounded bg-sky-50 px-1 text-sky-700">{note.isStaff ? 'اتبعتت للعميل' : 'من العميل'}</span>}
                </p>
                <p className="whitespace-pre-wrap text-slate-800">{note.text}</p>
              </li>
            ))}
          </ol>
        )}
        {!closed && (
          <div className="flex items-end gap-2 pt-1">
            <textarea value={draft} onChange={event => setDraft(event.target.value)} rows={2} placeholder="اكتب ملاحظة داخلية — مش بتوصل للعميل"
              className="flex-1 resize-none rounded-xl border border-amber-200 bg-amber-50/40 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-amber-200" />
            <button type="button" disabled={busy || !draft.trim()} onClick={() => void onSaveNote(draft.trim()).then(saved => { if (saved) setDraft(''); })}
              className="inline-flex items-center gap-1 rounded-xl bg-amber-600 px-3 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-50">
              <Save size={14} /> حفظ الملاحظة
            </button>
          </div>
        )}
        {!closed && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
            <p className="mb-1.5 text-[11px] font-bold text-slate-500">محتاج تكلم العميل نفسه؟</p>
            <div className="flex flex-wrap gap-2">{contact}</div>
          </div>
        )}
      </div>
    </div>
  );
}
