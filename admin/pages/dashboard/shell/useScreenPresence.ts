import { useCallback, useEffect, useRef } from 'react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { useVisibleInterval } from '../../../../shared/useVisibleInterval';

/**
 * «مين فاتح السيستم دلوقتي»: the panel says it is open, with the screen on show, once a minute while the tab is in front (and when it comes back to the
 * front), and at once when the screen changes — which counts, on the server, as something the employee did. Nothing else is sent: no address, no device.
 */
export function useScreenPresence(activeTab: string, enabled: boolean) {
  const beatScreen = useRef<string | null>(null);
  const sendBeat = useCallback(() => {
    // The first beat after the panel mounts counts as «opened» too: every move between screens rebuilds the panel.
    const opened = beatScreen.current !== activeTab;
    beatScreen.current = activeTab;
    void mysqlAdmin.adminPost('/staff/presence', { screen: activeTab, opened }).catch(() => { /* presence is not worth a toast */ });
  }, [activeTab]);
  useVisibleInterval(sendBeat, 60000, enabled);
  useEffect(() => { if (beatScreen.current !== null && beatScreen.current !== activeTab && !document.hidden) sendBeat(); }, [activeTab, sendBeat]);
}
