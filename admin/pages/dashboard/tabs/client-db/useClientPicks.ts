import { useRef, useState } from 'react';
import { rowKeyOf, type ClientRow } from './clientDbRules';

/**
 * The rows ticked in «قاعدة العملاء». What was ticked on other pages stays ticked: the export and the copied numbers read these rows, not only the
 * page on screen. `keys` is what the page draws its boxes from; `picked()` is the rows themselves.
 */
export function useClientPicks(pageRows: ClientRow[]) {
  const [keys, setKeys] = useState<Set<string>>(new Set());
  const rowsByKey = useRef(new Map<string, ClientRow>());
  const pageKeys = pageRows.map(rowKeyOf);

  const clear = () => { setKeys(new Set()); rowsByKey.current.clear(); };
  const toggle = (key: string) => {
    const row = pageRows.find(c => rowKeyOf(c) === key);
    setKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) { next.delete(key); rowsByKey.current.delete(key); } else { next.add(key); if (row) rowsByKey.current.set(key, row); }
      return next;
    });
  };
  const allOfPagePicked = pageKeys.length > 0 && pageKeys.every(k => keys.has(k));
  const togglePage = () => {
    if (allOfPagePicked) {
      setKeys(prev => {
        const next = new Set(prev);
        pageKeys.forEach(k => { next.delete(k); rowsByKey.current.delete(k); });
        return next;
      });
    } else {
      setKeys(prev => {
        const next = new Set(prev);
        pageRows.forEach(row => { next.add(rowKeyOf(row)); rowsByKey.current.set(rowKeyOf(row), row); });
        return next;
      });
    }
  };
  return { keys, clear, toggle, togglePage, allOfPagePicked, picked: () => [...rowsByKey.current.values()] };
}
