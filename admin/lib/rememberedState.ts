import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';

// A list screen's filters outlive the page: opening a client from the list and coming back (the browser's back or the app's) finds the same search, filters and page — not a
// fresh list (16 Nov 2026, the owner). The value is kept in sessionStorage under a key the screen names, per browser tab, gone when the tab closes.
const PREFIX = 'mahad:ui:';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const browserStore = (): Store | null => { try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; } };

/** What was remembered under `key`, or `fallback` when nothing was, it cannot be read, or it is no longer the same kind of value (a string where a list is). */
export function readRemembered<T>(key: string, fallback: T, store: Store | null = browserStore()): T {
  if (!store) return fallback;
  try {
    const raw = store.getItem(PREFIX + key);
    if (raw === null) return fallback;
    const value = JSON.parse(raw) as T;
    if (Array.isArray(fallback) !== Array.isArray(value) || typeof value !== typeof fallback) return fallback;
    return value;
  } catch { return fallback; }
}

/** Remembers `value` under `key`; a value equal to the fallback is forgotten, so nothing piles up for a screen nobody filtered. */
export function writeRemembered<T>(key: string, value: T, fallback: T, store: Store | null = browserStore()): void {
  if (!store) return;
  try {
    if (JSON.stringify(value) === JSON.stringify(fallback)) store.removeItem(PREFIX + key);
    else store.setItem(PREFIX + key, JSON.stringify(value));
  } catch { /* storage full or blocked: the screen just does not remember */ }
}

/** The page to draw: the one remembered when it was turned under these same filters, else the first. */
export function pageUnder(kept: { page?: unknown; filters?: unknown } | null | undefined, filtersKey: string, first = 0): number {
  const page = Number(kept?.page);
  return kept?.filters === filtersKey && Number.isInteger(page) && page >= first ? page : first;
}

/**
 * A list's page, remembered for the browser tab under `key` together with the filters it was turned under (`filtersKey`, any string naming them).
 * Saving, opening a client and coming back, or any address change rebuilds the screen (App.tsx keys it on the path): the page was plain state, so it came
 * back as page one (19 Nov 2026, the owner: «لو انا داخل علي صفحه 5 بيرجعني لصفحه واحد»). It goes back to `first` only when the filters really change —
 * never because the screen was drawn again.
 */
export function useRememberedPage(key: string, filtersKey: string, first = 0): [number, (page: number) => void] {
  const [kept, setKept] = useRememberedState<{ page: number; filters: string }>(key, { page: first, filters: filtersKey });
  const page = pageUnder(kept, filtersKey, first);
  const setPage = useCallback((next: number) => setKept({ page: next, filters: filtersKey }), [setKept, filtersKey]);
  return [page, setPage];
}

/** useState that remembers its value for the browser tab under `key`. */
export function useRememberedState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => readRemembered(key, initial));
  const set: Dispatch<SetStateAction<T>> = useCallback(next => {
    setValue(previous => {
      const resolved = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next;
      writeRemembered(key, resolved, initial);
      return resolved;
    });
    // `initial` is a literal at each call site; the key names the state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return [value, set];
}
