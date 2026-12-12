import { useState } from 'react';
import { Mail, MessageCircle, Phone, UserRoundPen } from 'lucide-react';
import { Modal } from '../../../../shared/ui/Modal';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { useSiteData } from '../../../context/SiteDataContext';
import { useCanEditClientIdentity } from '../../../lib/clientIdentity';
import { hasPermission, type PermissionKey, type RoleKey } from '../../../constants/permissions';
import { toDialable } from '../../../../shared/links/whatsappLink';
import { openWhatsAppBubble } from '../../../lib/whatsappBubbleBus';
import { TicketContactForm, type ContactValues } from './ticket-contact/TicketContactForm';
import { NEXT_LABEL, contactUrl, type Channel } from './ticket-contact/ticketContactRules';

// «زر التواصل … كان ايه سبب المشكلة الحقيقي عمل ايه؟ يختار من قايمة: المشكلة انتهت ولا لسه فى تواصل
// تانى ولا هيرجع للادارة ولا هيسترد» (15 Oct 2026). Calling, WhatsApp or e-mail opens the channel, then asks what
// happened, the real cause, what was done or said — and what comes next, which is then done: the
// problem is closed with its solution, a new contact is set for a date (it shows in the owner's
// follow-ups), it goes back to the administration, or it is sent to the accounts as a refund.
// A client with no number — a visitor, or a file without one — is no longer a client with no buttons:
// the number can be typed here (and is saved on the client's file), or the client is written to.

export function TicketContactButtons({ ticketId, subscriberId, personName, phone, email, size = 13, onLogged, onError }: {
  ticketId: string;
  subscriberId?: string;
  personName?: string;
  phone?: string;
  email?: string;
  size?: number;
  onLogged: (summary: string) => void;
  onError: (text: string) => void;
}) {
  const { isAdmin, currentStaff } = useSiteData();
  const canEditIdentity = useCanEditClientIdentity();
  const canEditClient = canEditIdentity && (isAdmin || (currentStaff ? hasPermission(currentStaff as unknown as { role: RoleKey; permissions?: PermissionKey[] }, 'manage_subscribers') : false));
  const [channel, setChannel] = useState<Channel | null>(null);
  const [saving, setSaving] = useState(false);
  // The number typed here when the file has none.
  const [typed, setTyped] = useState('');
  const [typing, setTyping] = useState(false);
  const [savedPhone, setSavedPhone] = useState('');

  const number = savedPhone || phone || '';
  const dialable = toDialable(number);
  const mail = String(email || '').trim();
  const start = (picked: Channel) => {
    setChannel(picked);
    // The phone, WhatsApp or mail opens on its own; the form waits for what was said.
    const url = contactUrl(picked, number, dialable, mail);
    // WhatsApp opens in the drawer over this page when the account has one (lib/whatsappBubbleBus.ts).
    if (picked === 'whatsapp' && number && openWhatsAppBubble({ phone: number })) return;
    if (url) window.open(url, picked === 'whatsapp' ? '_blank' : '_self', 'noopener');
  };

  const saveNumber = async () => {
    const value = typed.trim();
    if (!toDialable(value)) { onError('الرقم ده مش صحيح — اكتب رقم موبايل كامل'); return; }
    setSaving(true);
    try {
      // On the client's file when there is one, so the next person has it too — if this account may edit clients (manage_subscribers);
      // the sales rep and the accountant who reach this screen through the inbox were refused with «Permission denied», so for them
      // the number is kept for this contact only.
      if (subscriberId && canEditClient) await mysqlAdmin.saveSubscriber({ id: subscriberId, name: personName || '', phone: value, changedFields: ['phone'] });
      setSavedPhone(value); setTyping(false); setTyped('');
    } catch (error) {
      onError(error instanceof Error ? error.message : 'تعذر حفظ الرقم');
    } finally { setSaving(false); }
  };

  const save = async ({ outcome, cause, said, next: effectiveNext, nextDate, kind }: ContactValues) => {
    if (!channel) return;
    setSaving(true);
    try {
      await mysqlAdmin.adminPost(`/admin/tickets/${encodeURIComponent(ticketId)}/contact`, {
        channel, outcome, said, cause, next: effectiveNext, nextDate: effectiveNext === 'follow_up' ? nextDate : undefined,
      });
      // The step chosen is then taken, through the same routes the ticket's own buttons use.
      // The contact is already on record by now, so a failure here closes the form
      // (a retry would log the contact twice) and says plainly which step did not
      // happen — it used to read like the whole thing had failed, or, worse, like
      // the ticket had been escalated when it had not.
      const summary = `${said}${cause ? ` (السبب: ${cause})` : ''}`;
      try {
        if (effectiveNext === 'resolved') {
          await mysqlAdmin.adminPut(`/admin/tickets/${encodeURIComponent(ticketId)}/status`, { status: 'resolved', closed_reason: summary });
        } else if (effectiveNext === 'escalate') {
          await mysqlAdmin.adminPost(`/admin/tickets/${encodeURIComponent(ticketId)}/escalate`, { reason: summary, kind });
        } else if (effectiveNext === 'refund') {
          await mysqlAdmin.adminPut(`/admin/tickets/${encodeURIComponent(ticketId)}/route`, { category: 'refund' });
        }
      } catch (error) {
        setChannel(null);
        const why = error instanceof Error && error.message ? ` (${error.message})` : '';
        onError(`اتسجل التواصل، لكن «${NEXT_LABEL[effectiveNext]}» ما اتنفذش${why} — نفّذها من أزرار التذكرة`);
        return;
      }
      setChannel(null);
      onLogged(`اتسجل التواصل — ${NEXT_LABEL[effectiveNext]}${effectiveNext === 'follow_up' ? ` (${nextDate})` : ''}`);
    } catch (error) {
      onError(error instanceof Error ? error.message : 'تعذر تسجيل التواصل');
    } finally { setSaving(false); }
  };

  const base = 'inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold text-white';
  return (
    <>
      {dialable && (
        <>
          <button type="button" onClick={e => { e.stopPropagation(); start('call'); }} className={`${base} bg-sky-600 hover:bg-sky-700`} title="اتصال بالعميل"><Phone size={size} /> تواصل</button>
          <button type="button" onClick={e => { e.stopPropagation(); start('whatsapp'); }} className={`${base} bg-green-600 hover:bg-green-700`} title="واتساب"><MessageCircle size={size} /> واتس</button>
        </>
      )}
      {mail && (
        <button type="button" onClick={e => { e.stopPropagation(); start('email'); }} className={`${base} bg-slate-600 hover:bg-slate-700`} title={`إيميل: ${mail}`}><Mail size={size} /> إيميل</button>
      )}
      {!dialable && (
        typing ? (
          <span className="inline-flex items-center gap-1" onClick={e => e.stopPropagation()}>
            <input value={typed} onChange={e => setTyped(e.target.value)} dir="ltr" inputMode="tel" placeholder="01xxxxxxxxx" autoFocus
              className="w-36 rounded-lg border border-slate-300 px-2 py-1.5 font-mono text-xs" />
            <button type="button" disabled={saving} onClick={() => void saveNumber()} className={`${base} bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50`}>{saving ? '…' : 'حفظ'}</button>
            <button type="button" onClick={() => setTyping(false)} className="text-xs font-bold text-slate-500">إلغاء</button>
          </span>
        ) : (
          <button type="button" onClick={e => { e.stopPropagation(); setTyping(true); }} className={`${base} bg-amber-600 hover:bg-amber-700`}
            title="مفيش رقم تليفون للعميل ده"><UserRoundPen size={size} /> {subscriberId ? 'ضيف رقم العميل' : 'اكتب رقم العميل'}</button>
        )
      )}
      {channel && <TicketContactForm key={channel} channel={channel} saving={saving} onSubmit={values => void save(values)} onClose={() => setChannel(null)} />}
    </>
  );
}
