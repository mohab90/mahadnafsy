import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useVisibleInterval } from '../../shared/useVisibleInterval';
import { trackPageView } from '../lib/tracking';
import { funnelRoute } from '../lib/funnel';

export const ScrollToTop = () => {
  const { pathname, hash } = useLocation();
  const prevPathnameRef = React.useRef(pathname);
  useEffect(() => {
    const prev = prevPathnameRef.current;
    prevPathnameRef.current = pathname;
    if (prev === pathname) return;
    // A link that names a section goes to that section. react-router does not
    // scroll to a hash on its own, and this used to force 0 regardless — so
    // «سجل بياناتك للتواصل» on /bundles, which points at #register-form, landed
    // the visitor at the top of a long page with the form far below and nothing
    // to say it was there.
    //
    // Looked up after paint, because the target belongs to the page being
    // navigated to and that page has not mounted while this effect runs.
    if (!hash) { window.scrollTo(0, 0); return; }
    const id = decodeURIComponent(hash.slice(1));
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (target) target.scrollIntoView({ behavior: 'smooth' });
      else window.scrollTo(0, 0);
    });
  }, [pathname, hash]);
  return null;
};

// A page view for every route, the landing one included — the tags in
// index.html sent only that first one (lib/tracking.ts).
export const RouteTracker = () => {
  const { pathname, search } = useLocation();
  useEffect(() => { trackPageView(pathname + search); funnelRoute(pathname + search); }, [pathname, search]);
  return null;
};

/** Server keepalive — silently pings /api/health every 5 minutes to prevent Hostinger shared
 *  hosting from suspending the Node.js process between requests */
export const ServerKeepalive: React.FC = () => {
  const API = import.meta.env.VITE_API_URL || '/api';
  // A keepalive for a tab nobody is looking at keeps nothing alive: it was
  // 1,197 health calls a day across the two apps, most from backgrounded tabs.
  useVisibleInterval(() => {
    fetch(`${API}/health`, { method: 'GET', cache: 'no-store' })
      .catch(() => { /* silent — watchdog will restart if truly down */ });
  }, 5 * 60 * 1000);
  return null;
};
