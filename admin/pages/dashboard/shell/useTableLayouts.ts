// The column widths the management approved, applied to every table of the screen in the dashboard (lib/tableLayoutsDom.ts) — and, for the management only,
// the means to change them. The layouts are fetched once per page load and shared by every screen; a failed fetch leaves every table as it was drawn.
import { useEffect } from 'react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { installTableLayouts } from '../../../lib/tableLayoutsDom';
import { readLayouts, type TableLayouts } from '../../../lib/tableLayoutModel';

export const DASHBOARD_CONTENT_ID = 'dashboard-content';

let loaded: TableLayouts | null = null;
let loading: Promise<TableLayouts> | null = null;
const load = (): Promise<TableLayouts> => {
  if (loaded) return Promise.resolve(loaded);
  loading = loading || mysqlAdmin.getTableLayouts().then(raw => (loaded = readLayouts(raw))).catch(() => { loading = null; return {} as TableLayouts; });
  return loading;
};

export function useTableLayouts(tabKey: string, canManage: boolean, ready: boolean): void {
  useEffect(() => {
    const root = document.getElementById(DASHBOARD_CONTENT_ID);
    if (!ready || !root) return undefined;
    let current: TableLayouts = loaded || {};
    const controller = installTableLayouts({
      root, tabKey, canManage, layouts: current,
      save: async (id, columns) => {
        await mysqlAdmin.saveTableLayout(id, columns);
        loaded = current = { ...current, [id]: columns };
      },
      reset: async id => {
        await mysqlAdmin.resetTableLayout(id);
        const next = { ...current };
        delete next[id];
        loaded = current = next;
      },
    });
    let stopped = false;
    if (!loaded) load().then(layouts => { if (!stopped) { current = layouts; controller.setLayouts(layouts); } });
    return () => { stopped = true; controller.dispose(); };
  }, [tabKey, canManage, ready]);
}
