import { useEffect, useState } from 'react';
import { offerHours, offerRemainingMs } from '../../shared/siteOffers';

// Countdown for the timed offer, from the moment the marketing team started it
// (offer.timerStartedAt, «ابدأ العداد» in التسويق ← الخصومات) for as many hours
// as they set there (offer.durationHours, 24 unless changed). Both home designs
// (pages/Home.tsx and pages/HomeClassic.tsx) show it; each carried its own copy.
//
// It used to fall back to localStorage when no timestamp was set: the first
// visit wrote "now" into the browser, and any visit more than 24 hours later
// wrote "now" again. That is not a deadline, it is a stopwatch restarting for
// every visitor forever. A countdown nobody set is not shown, and one that has
// run out takes the offer off the page (see offerIsShown).
export function useOfferCountdown(content: Record<string, string | undefined>) {
  const calc = () => {
    const remaining = offerRemainingMs(content);
    if (remaining === null) return null;
    return {
      h: Math.floor(remaining / 3600000),
      m: Math.floor((remaining % 3600000) / 60000),
      s: Math.floor((remaining % 60000) / 1000),
    };
  };
  const startedAt = content['offer.timerStartedAt'] || '';
  const hours = offerHours(content);
  const [time, setTime] = useState(calc);
  useEffect(() => {
    setTime(calc());
    if (!startedAt) return undefined;
    const id = setInterval(() => { if (!document.hidden) setTime(calc()); }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startedAt, hours]);
  return time;
}
