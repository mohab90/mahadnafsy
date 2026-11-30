import { useCallback, useEffect, useRef } from 'react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { getPreview } from '../../../lib/previewMode';
import { useVisibleInterval } from '../../../../shared/useVisibleInterval';

/**
 * «مين فاتح السيستم دلوقتي»: the panel says it is open, with the screen on show, once a minute while the tab is in front (and when it comes back to the
 * front), and at once when the screen changes — which counts, on the server, as something the employee did. Nothing else is sent: no address, no device.
 */
// The panel is rebuilt on every move between screens, and an old address passes through two or three screens on its way: each sent a beat, all at once.
// Beats closer than this are one beat — the last screen's (29 Nov 2026, the speed sweep).
const BEAT_GAP_MS = 1500;
let lastBeatAt = 0;
let pendingBeat: ReturnType<typeof setTimeout> | null = null;
function postBeat(body: { screen: string; opened: boolean }) {
  const send = () => { lastBeatAt = Date.now(); void mysqlAdmin.adminPost('/staff/presence', body).catch(() => { /* presence is not worth a toast */ }); };
  if (pendingBeat) { clearTimeout(pendingBeat); pendingBeat = null; }
  const wait = BEAT_GAP_MS - (Date.now() - lastBeatAt);
  if (wait <= 0) send(); else pendingBeat = setTimeout(() => { pendingBeat = null; send(); }, wait);
}

// A preview of somebody's account reads only: the server refuses its beat like any write, and it is not that employee who is here (1 Dec 2026: 62 refusals in two days).
export function useScreenPresence(activeTab: string, wanted: boolean) {
  const enabled = wanted && !getPreview();
  const beatScreen = useRef<string | null>(null);
  const sendBeat = useCallback(() => {
    // The first beat after the panel mounts counts as «opened» too: every move between screens rebuilds the panel.
    const opened = beatScreen.current !== activeTab;
    beatScreen.current = activeTab;
    postBeat({ screen: activeTab, opened });
  }, [activeTab]);
  useVisibleInterval(sendBeat, 60000, enabled);
  useEffect(() => { if (beatScreen.current !== null && beatScreen.current !== activeTab && !document.hidden) sendBeat(); }, [activeTab, sendBeat]);
}
