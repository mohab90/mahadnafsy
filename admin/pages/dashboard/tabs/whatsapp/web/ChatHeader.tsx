import { ExternalLink, Flame, UserCheck, UserPlus, UserRound, X } from 'lucide-react';
import type { NotifyFn } from '../../../../../types';
import { WhatsAppContextCard, type WaContext } from '../../../../../components/WhatsAppContextCard';
import { LeadStatusControl } from '../../../../../components/WhatsAppChatTools';
import { HEADER_ICON, INTEREST_STYLE, chatTitle, type Chat, type Interest } from './waTypes';

type Registering = { name: string; branch: string };

type Props = {
  active: Chat | null;
  newPhone: string | null;
  setNewPhone: (value: string) => void;
  interest: Interest | null;
  context: WaContext | null;
  setContext: (update: (current: WaContext | null) => WaContext | null) => void;
  registering: Registering | null;
  setRegistering: (value: Registering | null) => void;
  canRegisterLead: boolean;
  branches: { id: string; label: string }[];
  notify: NotifyFn;
  onBack: () => void;
  onOpenProfile: (chat: Chat) => void;
  onHandOver: () => void;
  onRegister: () => void;
};

/** Over the thread: who the chat is with (or the number being typed for a new one), the interest, the CRM card, and the «الرقم ده مش في الداتا» strip. */
export default function ChatHeader(props: Props) {
  const { active, newPhone, setNewPhone, interest, context, setContext, registering, setRegistering, canRegisterLead, branches, notify, onBack, onOpenProfile, onHandOver, onRegister } = props;
  return (
    <>
      <header className="flex items-center gap-3 border-b border-gray-100 px-4 py-3">
        <button type="button" className="text-sm text-gray-500 md:hidden" onClick={onBack}>رجوع</button>
        {active ? (<>
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-500"><UserRound size={20} /></div>
          <div className="min-w-0 flex-1">
            {active.leadId || active.subscriberId
              ? <button type="button" onClick={() => onOpenProfile(active)} className="font-bold text-primary-700 hover:underline">{chatTitle(active)}</button>
              : <span className="font-bold text-gray-800">{chatTitle(active)}</span>}
            {active.phone && <div dir="ltr" className="text-right text-xs text-gray-400">+{active.phone}</div>}
          </div>
          {interest && (
            <span title={interest.reasons.join(' · ')}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${INTEREST_STYLE[interest.level]}`}>
              <Flame size={12} /> {interest.label}
            </span>
          )}
          {context?.lead && context.lead.status !== 'converted' && !context.subscriber && (
            <LeadStatusControl leadId={context.lead.id} status={context.lead.status} notify={notify}
              onChanged={next => setContext(current => (current && current.lead ? { ...current, lead: { ...current.lead, status: next } } : current))} />
          )}
          {(active.leadId || active.subscriberId) && (
            <button type="button" onClick={() => onOpenProfile(active)} title="افتح ملف العميل" aria-label="افتح ملف العميل" className={HEADER_ICON}><ExternalLink size={18} /></button>
          )}
          <button type="button" onClick={onHandOver} title="حوّل المحادثة لزميل" aria-label="حوّل المحادثة لزميل" className={HEADER_ICON}><UserCheck size={18} /></button>
          {canRegisterLead && !active.leadId && !active.subscriberId && !registering && (
            <button type="button" onClick={() => setRegistering({ name: active.crmName || active.name || '', branch: '' })}
              title="سجّله عميل محتمل" aria-label="سجّله عميل محتمل" className={HEADER_ICON}><UserPlus size={18} /></button>
          )}
        </>) : (
          <input autoFocus value={newPhone || ''} onChange={e => setNewPhone(e.target.value)} placeholder="رقم الموبايل — مثلاً 01012345678 أو 9665…"
            dir="ltr" className="flex-1 rounded-xl border border-gray-200 px-3 py-2 text-sm focus:border-green-400 focus:outline-none" />
        )}
      </header>
      {context && (context.subscriber || context.lead) && (
        <div className="border-b border-green-100 bg-green-50/40 px-3 py-2"><WhatsAppContextCard context={context} /></div>
      )}
      {active && !active.leadId && !active.subscriberId && !(context && (context.subscriber || context.lead)) && (
        <div className="flex flex-wrap items-center gap-2 border-b border-amber-100 bg-amber-50 px-4 py-2 text-xs text-amber-900">
          <span className="font-bold">الرقم ده مش في الداتا.</span>
          {registering ? (<>
            <input value={registering.name} onChange={e => setRegistering({ ...registering, name: e.target.value })} placeholder="الاسم"
              className="rounded-lg border border-amber-200 bg-white px-2 py-1 text-xs" />
            <select value={registering.branch} onChange={e => setRegistering({ ...registering, branch: e.target.value })}
              className="rounded-lg border border-amber-200 bg-white px-2 py-1 text-xs" aria-label="الفرع">
              <option value="">الفرع</option>
              {branches.map(branch => <option key={branch.id} value={branch.id}>{branch.label}</option>)}
            </select>
            <button type="button" onClick={onRegister} disabled={!registering.name.trim()}
              className="rounded-lg bg-primary-600 px-3 py-1 font-bold text-white disabled:opacity-40">سجّل</button>
            <button type="button" onClick={() => setRegistering(null)} className="text-amber-700"><X size={14} /></button>
          </>) : <span>{interest && interest.level !== 'lost' ? `بيبان ${interest.label} — سجّله عشان ميضيعش.` : 'سجّله عشان يبقى ليه متابعة.'}</span>}
        </div>
      )}
    </>
  );
}
