import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle, Send, X } from 'lucide-react';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { Modal } from '../../../shared/ui/Modal';
import { hasPermission } from '../../constants/permissions';
import { toDialable } from '../../lib/whatsappLink';
import type { StaffMember } from '../../types';
import type { TabKey } from './navigation';

/**
 * «ابعت واتساب» beside the search button: a number and a message, sent from the
 * employee's OWN linked WhatsApp (the «واتسابي» session, /api/staff/whatsapp-web).
 * Not linked yet → says so and points to «واتسابي», where the QR is scanned.
 */
type WaState = { status: string; phone: string | null; sentToday?: number; dailyLimit?: number };
const API = '/staff/whatsapp-web';

export function canUseQuickWhatsApp(isAdmin: boolean, staff: StaffMember | null | undefined): boolean {
  return isAdmin || hasPermission(staff ?? null, 'manage_inbox');
}

export function QuickWhatsApp({ className, setActiveTab }: { className: string; setActiveTab: (tab: TabKey) => void }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<WaState | null>(null);
  const [phone, setPhone] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setMessage(null);
    setState(null);
    mysqlAdmin.adminGet<WaState>(`${API}/state`).then(next => { if (!cancelled) setState(next); }).catch(() => { if (!cancelled) setState({ status: 'error', phone: null }); });
    return () => { cancelled = true; };
  }, [open]);

  const linked = state?.status === 'connected';
  const dialable = toDialable(phone);
  const close = () => setOpen(false);

  const send = async () => {
    if (!dialable) { setMessage({ ok: false, text: 'اكتب رقم صحيح بكود الدولة (مثال 01012345678)' }); return; }
    if (!text.trim()) { setMessage({ ok: false, text: 'اكتب الرسالة الأول' }); return; }
    setBusy(true);
    setMessage(null);
    try {
      await mysqlAdmin.adminPost(`${API}/send`, { phone: dialable, text: text.trim() });
      setMessage({ ok: true, text: 'اتبعتت من واتسابك ✓' });
      setText('');
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : 'الإرسال فشل' });
    } finally {
      setBusy(false);
    }
  };

  const gotoLink = () => { close(); setActiveTab('whatsapp_web'); };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className} title="ابعت واتساب من رقمك" aria-label="ابعت واتساب">
        <MessageCircle size={15} />
      </button>
      {open && createPortal(<Modal open={open} onClose={close} hideClose layer="top" size="md" bodyClassName="p-0">
        <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
          <MessageCircle size={18} className="text-emerald-600" />
          <h3 className="flex-1 text-sm font-bold text-gray-800">ابعت واتساب من رقمك</h3>
          <button type="button" onClick={close} className="rounded-lg p-1 text-gray-400 hover:bg-gray-100" aria-label="إغلاق"><X size={16} /></button>
        </div>
        <div className="space-y-3 p-4" dir="rtl">
          {!state && <p className="py-4 text-center text-xs text-gray-400">بنشوف واتسابك...</p>}
          {state && !linked && (
            <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
              <p>واتسابك مش مربوط بالسيستم — اربطه الأول بمسح الكود من تليفونك.</p>
              <button type="button" onClick={gotoLink} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700">افتح «واتسابي» واربط الرقم</button>
            </div>
          )}
          {linked && (
            <>
              <p className="text-[11px] text-gray-500">هيتبعت من رقمك {state?.phone ? `+${state.phone}` : ''}{state?.dailyLimit ? ` · اتبعت النهاردة ${state.sentToday ?? 0} من ${state.dailyLimit}` : ''}</p>
              <label className="block text-xs font-bold text-gray-600">الرقم
                <input value={phone} onChange={event => setPhone(event.target.value)} dir="ltr" inputMode="tel" placeholder="01012345678"
                  className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:border-emerald-400" />
              </label>
              <label className="block text-xs font-bold text-gray-600">الرسالة
                <textarea value={text} onChange={event => setText(event.target.value)} rows={4} maxLength={4000}
                  className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2 text-sm outline-none focus:border-emerald-400" />
              </label>
              <button type="button" disabled={busy} onClick={send}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                <Send size={14} />{busy ? 'بيتبعت...' : 'ابعت'}
              </button>
            </>
          )}
          {message && <p className={`text-xs font-bold ${message.ok ? 'text-emerald-700' : 'text-red-600'}`}>{message.text}</p>}
        </div>
      </Modal>, document.body)}
    </>
  );
}
