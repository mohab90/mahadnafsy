import { useCallback, useState } from 'react';
import { BarChart3, LogOut, Loader2, MessageCircle } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { NotifyFn } from '../../../../types';
import { useVisibleInterval } from '../../../../../shared/useVisibleInterval';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import type { WhatsAppOpenRequest } from '../../../../lib/whatsappBubbleBus';
import ChatsView from './web/ChatsView';
import LinkPanel from './web/LinkPanel';
import StatsPanel from './web/StatsPanel';
import { API, errorText, type WaState } from './web/waTypes';

/**
 * «واتساب»: the rep's own WhatsApp inside the system (api/lib/whatsappWeb.js).
 * Linked once by scanning a QR code from the phone, like WhatsApp Web; then the
 * chats, sending and the message count all live here.
 */

/**
 * `embedded`: inside the floating «واتسابي» drawer (pages/dashboard/WhatsAppBubble.tsx) —
 * it fills the drawer instead of the page and shows the list OR the chat, never both side by side.
 */
export default function WhatsAppWebTab({ notify, embedded = false, openTarget = null }: { notify: NotifyFn; embedded?: boolean; openTarget?: WhatsAppOpenRequest | null }) {
  const [state, setState] = useState<WaState | null>(null);
  const [busy, setBusy] = useState(false);
  const [showStats, setShowStats] = useState(false);

  const loadState = useCallback(async () => {
    try { setState(await mysqlAdmin.adminGet<WaState>(`${API}/state`)); } catch (error) { notify('error', errorText(error)); }
  }, [notify]);

  // Fast while a QR is on screen or the link is coming up; slow once settled.
  const waiting = !state || ['connecting', 'linking', 'reconnecting'].includes(state.status);
  useVisibleInterval(loadState, waiting ? 2000 : 15000);

  const connect = async () => {
    setBusy(true);
    try {
      setState(s => (s ? { ...s, status: 'connecting', qr: null } : s));
      await mysqlAdmin.adminPost(`${API}/connect`, {});
      await loadState();
    }
    catch (error) { notify('error', errorText(error)); }
    finally { setBusy(false); }
  };
  const logout = async () => {
    if (!await confirmDialog('فصل الواتساب عن السيستم؟ هتحتاج تمسح الكود تاني عشان ترجّعه.')) return;
    setBusy(true);
    try { await mysqlAdmin.adminPost(`${API}/logout`, {}); await loadState(); notify('success', 'اتفصل الربط'); }
    catch (error) { notify('error', errorText(error)); }
    finally { setBusy(false); }
  };

  if (!state) {
    return <div className="flex justify-center py-20"><Loader2 className="animate-spin text-green-600" size={28} /></div>;
  }

  return (
    <div className={embedded ? 'flex h-full min-h-0 flex-col gap-3 p-3' : 'space-y-4'} dir="rtl">
      {embedded && (
        <div className="flex items-center gap-2 rounded-xl border border-gray-100 bg-white px-3 py-2 text-xs shadow-sm">
          <span className={`h-2 w-2 shrink-0 rounded-full ${state.status === 'connected' ? 'bg-green-500' : 'bg-amber-400'}`} />
          <span className="min-w-0 flex-1 truncate text-gray-600">
            {state.status === 'connected' ? <>مربوط على <span dir="ltr" className="font-semibold">+{state.phone}</span></> : state.status === 'reconnecting' ? 'بيرجع يتصل…' : 'مش مربوط'}
          </span>
          {state.status === 'connected' && <span className="shrink-0 text-green-700">النهارده <b>{state.sentToday ?? 0}</b>/{state.dailyLimit}</span>}
          <button type="button" onClick={() => setShowStats(v => !v)} title="عدّاد الرسايل" aria-label="عدّاد الرسايل" className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100"><BarChart3 size={16} /></button>
          {state.status === 'connected' && <button type="button" onClick={logout} disabled={busy} title="فصل الربط" aria-label="فصل الربط" className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 disabled:opacity-50"><LogOut size={16} /></button>}
        </div>
      )}
      {!embedded && <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-50 text-green-600"><MessageCircle size={22} /></div>
        <div className="min-w-0 flex-1">
          <div className="font-bold text-gray-800">واتساب</div>
          <div className="text-xs text-gray-500">
            {state.status === 'connected'
              ? <>مربوط على <span dir="ltr" className="font-semibold">+{state.phone}</span>{state.name ? ` · ${state.name}` : ''}</>
              : state.status === 'reconnecting' ? 'بيرجع يتصل…' : 'مش مربوط'}
          </div>
        </div>
        {state.status === 'connected' && (
          <div className="rounded-xl bg-green-50 px-3 py-1.5 text-sm text-green-700">
            رسايل النهارده: <span className="font-bold">{state.sentToday ?? 0}</span>
            <span className="text-xs text-green-600/70"> / {state.dailyLimit}</span>
          </div>
        )}
        <button type="button" onClick={() => setShowStats(v => !v)}
          className="flex items-center gap-1.5 rounded-xl border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50">
          <BarChart3 size={15} /> عدّاد الرسايل
        </button>
        {state.status === 'connected' && (
          <button type="button" onClick={logout} disabled={busy}
            className="flex items-center gap-1.5 rounded-xl border border-red-100 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50">
            <LogOut size={15} /> فصل الربط
          </button>
        )}
      </div>}

      {showStats && <StatsPanel notify={notify} />}

      {state.status === 'connected' || state.status === 'reconnecting'
        ? <ChatsView notify={notify} onSent={loadState} disabled={state.status !== 'connected'} embedded={embedded} openTarget={openTarget} />
        : <LinkPanel state={state} busy={busy} onConnect={connect} />}
    </div>
  );
}
