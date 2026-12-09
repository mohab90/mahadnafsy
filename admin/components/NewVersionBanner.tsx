import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useVisibleInterval } from '../../shared/useVisibleInterval';

/** The built script this tab runs, e.g. /assets/index-3f9a.js (the dev server's /index.tsx is not a build, so nothing is compared there). */
const builtScript = (html: string | null) => (html?.match(/<script[^>]+type="module"[^>]+src="([^"]*\/assets\/[^"]+\.js)"/) || [])[1] || null;

/**
 * «فيه نسخة جديدة»: the staff keep the panel open for days, so a release's fixes reached a tab only when it was reloaded — on 9 Dec 2026, hours after a
 * release, 88 refusals came from screens the release had already mended. Every 5 minutes (while the tab is in front) the panel's page is read again; when
 * it names another build, a bar asks for a reload. It never reloads by itself: a form being filled in is not thrown away.
 */
export function NewVersionBanner() {
  const [running] = useState(() => builtScript(document.documentElement.outerHTML));
  const [newer, setNewer] = useState(false);
  useVisibleInterval(async () => {
    if (!running || newer) return;
    try {
      const res = await fetch(`${window.location.origin}/`, { cache: 'no-store', credentials: 'same-origin' });
      const latest = res.ok ? builtScript(await res.text()) : null;
      if (latest && latest !== running) setNewer(true);
    } catch { /* offline: asked again on the next tick */ }
  }, 5 * 60 * 1000, Boolean(running) && !newer);
  if (!newer) return null;
  return (
    <div className="sticky top-0 z-[100] flex flex-wrap items-center justify-center gap-3 bg-primary-600 px-4 py-2 text-sm font-bold text-white shadow" dir="rtl" role="status">
      <span>فيه نسخة جديدة من اللوحة — حدّث الصفحة عشان تاخد آخر التصليحات (احفظ اللي بتكتبه الأول)</span>
      <button type="button" onClick={() => window.location.reload()} className="flex items-center gap-1 rounded-lg bg-white/20 px-3 py-1 hover:bg-white/30">
        <RefreshCw size={14} /> حدّث دلوقتي
      </button>
    </div>
  );
}
