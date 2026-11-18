import React from 'react';
import { Building2, Layers, MessageCircle } from 'lucide-react';
import type { InboxOrigin } from './inboxModel';

export type OriginCounts = Record<InboxOrigin, { active: number; archived: number }>;

// «مشكلة رفعها موظف» and «مشكلة كتبها العميل» are two different things (19 Nov 2026): one switch, with each kind's
// figure from the database (GET /admin/cs/inbox → originCounts) for the tab that is open.
const KINDS: Array<{ key: '' | InboxOrigin; label: string; hint: string; icon: typeof Layers; on: string }> = [
  { key: '', label: 'الكل', hint: 'العملاء والحالات الداخلية', icon: Layers, on: 'border-slate-400 bg-slate-50 text-slate-800' },
  { key: 'client', label: 'مشاكل العملاء', hint: 'كتبها العميل على الموقع أو من حسابه', icon: MessageCircle, on: 'border-sky-400 bg-sky-50 text-sky-800' },
  { key: 'staff', label: 'حالات داخلية', hint: 'رفعها موظف عن عميل', icon: Building2, on: 'border-amber-400 bg-amber-50 text-amber-900' },
];

export function InboxKindSwitch({ value, onChange, counts, archived, websiteMessages }: {
  value: '' | InboxOrigin;
  onChange: (next: '' | InboxOrigin) => void;
  counts: OriginCounts;
  archived: boolean;
  /** The site's messages not made a ticket yet: they are the clients' too. */
  websiteMessages: number;
}) {
  const figure = (key: '' | InboxOrigin) => {
    const of = (origin: InboxOrigin) => (archived ? counts[origin].archived : counts[origin].active);
    if (key === 'staff') return of('staff');
    if (key === 'client') return of('client') + websiteMessages;
    return of('client') + of('staff') + websiteMessages;
  };
  return (
    <div className="mt-2 grid grid-cols-3 gap-2" role="tablist" aria-label="نوع المشكلة">
      {KINDS.map(({ key, label, hint, icon: Icon, on }) => (
        <button key={key || 'all'} type="button" role="tab" aria-selected={value === key} onClick={() => onChange(key)}
          className={`flex items-center justify-between gap-2 rounded-xl border-2 px-3 py-1.5 text-right transition ${value === key ? on : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'}`}>
          <span className="flex items-center gap-1.5">
            <Icon size={16} />
            <span>
              <span className="block text-xs font-extrabold">{label}</span>
              <span className="hidden text-[10px] font-bold opacity-75 md:block">{hint}</span>
            </span>
          </span>
          <span className="text-lg font-black leading-none">{figure(key)}</span>
        </button>
      ))}
    </div>
  );
}

/** The badge on a row: whose problem it is, at a glance. */
export function OriginBadge({ origin, raisedBy }: { origin: InboxOrigin; raisedBy?: string }) {
  return origin === 'staff' ? (
    <span className="inline-flex items-center gap-0.5 whitespace-nowrap rounded bg-amber-100 px-1.5 text-[10px] font-extrabold text-amber-900">
      <Building2 size={10} /> داخلية{raisedBy ? ` — ${raisedBy}` : ''}
    </span>
  ) : (
    <span className="inline-flex items-center gap-0.5 whitespace-nowrap rounded bg-sky-100 px-1.5 text-[10px] font-extrabold text-sky-800">
      <MessageCircle size={10} /> من العميل
    </span>
  );
}
