// «حالة الحساب» of a client on the site, and «ابعت رابط تفعيل تاني» (9 Dec 2026): one piece for the online clients' table and the client's file, so the two
// say the same thing. The status comes from the server (api/lib/clientSiteAccount.js); the button renews the link and sends it on WhatsApp, once a day.
import { useState } from 'react';
import { mysqlAdmin } from '../lib/mysqlapi';

type Status = 'active' | 'link_sent' | 'link_expired' | 'none';

const LOOK: Record<Status, { label: string; tone: string }> = {
  active: { label: '✓ فعّل حسابه', tone: 'bg-emerald-100 text-emerald-700' },
  link_sent: { label: '✉ الرابط اتبعت', tone: 'bg-sky-100 text-sky-700' },
  link_expired: { label: '⌛ الرابط انتهى', tone: 'bg-amber-100 text-amber-700' },
  none: { label: '— ماتفعّلش', tone: 'bg-gray-100 text-gray-500' },
};

export default function SiteAccountBadge({ subscriberId, status, notify, compact = false }: {
  subscriberId: string;
  status?: Status;
  notify?: (type: 'success' | 'error' | 'info', message: string) => void;
  compact?: boolean;
}) {
  const [shown, setShown] = useState<Status | undefined>(status);
  const [sending, setSending] = useState(false);
  // Said beside the button where the screen has no toast to say it with.
  const [said, setSaid] = useState('');
  const now = shown ?? status;
  if (!now) return null;
  const send = async () => {
    setSending(true);
    try {
      await mysqlAdmin.resendActivationLink(subscriberId);
      setShown('link_sent');
      const text = 'رابط التفعيل اتبعت للعميل على الواتساب';
      if (notify) notify('success', text); else setSaid(text);
    } catch (error) {
      const text = error instanceof Error ? error.message : 'الرابط ما اتبعتش';
      if (notify) notify('error', text); else setSaid(text);
    } finally { setSending(false); }
  };
  return (
    <span className={`inline-flex items-center gap-1 ${compact ? 'mt-0.5' : ''}`}>
      <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold ${LOOK[now].tone}`}>{LOOK[now].label}</span>
      {now !== 'active' && (
        <button type="button" onClick={send} disabled={sending} title="يجدد رابط التفعيل ويبعته للعميل على الواتساب (مرة في اليوم)"
          className="rounded-full border border-primary-200 px-1.5 py-0.5 text-[9px] font-bold text-primary-700 hover:bg-primary-50 disabled:opacity-50">
          {sending ? '…' : now === 'none' ? 'ابعت رابط تفعيل' : 'ابعت الرابط تاني'}
        </button>
      )}
      {said && <span className="text-[10px] font-bold opacity-80">{said}</span>}
    </span>
  );
}
