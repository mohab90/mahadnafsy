import { useEffect, useState } from 'react';

/** Under this many pixels from the top the buttons always show; a move smaller than STEP is a finger's tremble, not a scroll. */
const TOP = 80;
const STEP = 8;

/** Whether the floating buttons are tucked away after a scroll from lastY to y: down hides them, up or near the top brings them back, a tremble changes nothing. */
export function nextTucked(tucked: boolean, lastY: number, y: number): boolean {
  if (y < TOP) return false;
  if (y > lastY + STEP) return true;
  if (y < lastY - STEP) return false;
  return tucked;
}

/**
 * The floating buttons at the bottom-left of the admin («بحث في كل العملاء», «واتسابي») sat over the corner of the last card on a phone — over the «…» of a lead's card
 * while scrolling the list (6 Dec 2026 report, U16). They step aside while the page scrolls down and come back on the way up, as a phone browser's own bars do.
 * Returns the classes to add: none from md up, where they clear the content column.
 */
export function useTuckOnScroll(): string {
  const [tucked, setTucked] = useState(false);
  useEffect(() => {
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      setTucked(current => nextTucked(current, lastY, y));
      if (Math.abs(y - lastY) > STEP || y < TOP) lastY = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return tucked ? 'max-md:pointer-events-none max-md:translate-y-24 max-md:opacity-0' : '';
}
