import { useCallback, useRef } from 'react';

/** The gap the pinned top bar keeps above itself (Tailwind's top-3). */
const TOP_GAP = 12;
/** The CSS variable the date bars read for where they pin: right under the top bar, whatever height it has (one row on a desktop, two on a phone). */
export const STICKY_BAR_VAR = '--dash-nav-bottom';

/**
 * A ref for the pinned top bar's own row. It publishes where that row ends, so a report's date bar can pin directly beneath it with no gap — a fixed offset left a
 * gap or a overlap whenever the bar was a different height.
 */
export function useStickyBarOffset() {
  const observer = useRef<ResizeObserver | null>(null);
  return useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node) return;
    const publish = () => document.documentElement.style.setProperty(STICKY_BAR_VAR, `${TOP_GAP + node.getBoundingClientRect().height}px`);
    publish();
    if (typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver(publish);
    observer.current.observe(node);
  }, []);
}
