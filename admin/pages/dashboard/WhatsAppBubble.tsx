import { Suspense, useEffect, useState } from 'react';
import { Loader2, MessageCircle, X } from 'lucide-react';
import { useAccess } from '../../hooks/useAccess';
import type { NotifyFn } from '../../types';
import { WhatsAppWebTab } from './lazyTabs';
import { useTuckOnScroll } from '../../hooks/useTuckOnScroll';
import { listenForWhatsAppRequests, type WhatsAppOpenRequest } from '../../lib/whatsappBubbleBus';

/**
 * «واتسابي» from any screen: a round WhatsApp-green bubble right above the round search button
 * (DashboardQuickBooking, same size and corner), opening the employee's OWN linked WhatsApp in a
 * drawer over the page — the conversations, a chat, sending, and the QR to link when it is not
 * linked yet. It is the «واتسابي» screen itself (tabs/whatsapp/WhatsAppWebTab, `embedded`), so there is one
 * API and one set of rules. Closing only hides the drawer: the page was never left, and the chat that was
 * open is still open the next time. Shown to whoever may open «واتسابي» (lib/access.ts canOpenTab).
 *
 * Every «واتساب» button for a client or an employee opens THIS drawer with that chat ready (lib/whatsappBubbleBus.ts),
 * not the «واتسابي» page. It opens at once: the screen's code is fetched while the browser is idle, the frame shows
 * before anything is loaded, and the chats are asked for only when the drawer is first opened.
 */
export function WhatsAppBubble({ notify }: { notify: NotifyFn }) {
  const { canOpenTab } = useAccess();
  const allowed = canOpenTab('whatsapp_web');
  const [open, setOpen] = useState(false);
  const tuck = useTuckOnScroll();
  // Mounted at the first opening and kept, so a closed drawer keeps the open chat and the typed draft.
  const [everOpened, setEverOpened] = useState(false);
  // The chat a «واتساب» button asked for (a new number each time, so the same chat can be asked for twice).
  const [request, setRequest] = useState<WhatsAppOpenRequest | null>(null);

  useEffect(() => {
    if (!allowed) return undefined;
    const warm = () => { void import('./tabs/whatsapp/WhatsAppWebTab'); };
    const idle = (window as unknown as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
    const handle = idle ? idle(warm) : window.setTimeout(warm, 1500);
    return () => { if (!idle) window.clearTimeout(handle); };
  }, [allowed]);

  useEffect(() => {
    if (!allowed) return undefined;
    return listenForWhatsAppRequests(next => { setRequest(next); setEverOpened(true); setOpen(true); });
  }, [allowed]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!allowed) return null;

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => { setEverOpened(true); setOpen(true); }}
          aria-label="واتسابي"
          title="واتسابي — محادثاتك من غير ما تسيب الصفحة"
          data-testid="whatsapp-bubble"
          className={`fixed bottom-16 left-4 z-40 flex h-10 w-10 items-center justify-center rounded-full bg-[#25D366] text-white shadow-lg transition hover:bg-[#1ebe5b] active:scale-95 md:bottom-[4.5rem] md:left-6 ${tuck}`}
        >
          <MessageCircle size={18} />
        </button>
      )}
      {everOpened && (
        <div className={open ? '' : 'hidden'} data-testid="whatsapp-drawer">
          <div className="fixed inset-0 z-[47] bg-black/30" onClick={() => setOpen(false)} aria-hidden="true" />
          <aside role="dialog" aria-label="واتسابي" className="fixed inset-y-0 left-0 z-[48] flex w-full max-w-[940px] flex-col bg-gray-50 shadow-2xl">
            <div className="flex items-center gap-2 bg-[#25D366] px-4 py-2.5 text-white">
              <MessageCircle size={18} />
              <h2 className="flex-1 text-sm font-bold">واتسابي</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label="إغلاق" className="rounded-lg p-1 hover:bg-white/20"><X size={18} /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <Suspense fallback={<div className="flex justify-center py-20"><Loader2 className="animate-spin text-green-600" size={28} /></div>}>
                <WhatsAppWebTab notify={notify} embedded openTarget={request} />
              </Suspense>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
