// «مساحات الفروع»: the shapes, the words, a new branch, how a typed key, slug and currency are normalised, how a function or page is ticked and the check before a save.
// Pure, so each is tested (api/tests/branchWorkspacesModelPinned.test.js).
import type { TabKey } from '../../navigation';

export type BranchWorkspace = {
  key: string; slug: string; label: string; type: 'physical' | 'online' | 'hybrid'; is_active: boolean; timezone: string; currency: string; modules: string[]; tabs: TabKey[];
};

export const MODULES = ['clients', 'leads', 'schedule', 'payments', 'installments', 'reports', 'staff'];
export const TAB_OPTIONS: TabKey[] = ['online_clients', 'leads', 'daqqi_schedule', 'orders', 'financial', 'hr'];
// What each function and screen is called, as the menu calls it — the checkboxes showed the codes (16 Nov 2026 full test).
export const MODULE_LABEL: Record<string, string> = {
  clients: 'العملاء', leads: 'العملاء المحتملين', schedule: 'الجدول', payments: 'المدفوعات', installments: 'الأقساط', reports: 'التقارير', staff: 'الموظفين',
};
export const TAB_LABEL: Partial<Record<TabKey, string>> = {
  online_clients: 'عملاء الأونلاين', leads: 'العملاء المحتملون', daqqi_schedule: 'جدول الدقي', orders: 'الطلبات والمدفوعات', financial: 'الحسابات', hr: 'الموارد البشرية',
};
const own = <T,>(map: Partial<Record<string, T>>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined);
export const moduleLabel = (key: string): string => own(MODULE_LABEL, key) || key;
export const tabLabel = (key: string): string => own(TAB_LABEL as Record<string, string>, key) || key;

/** A new branch, keyed by the moment it was added: a physical branch with the three basics switched on. */
export function newBranch(now: number): BranchWorkspace {
  const key = `BRANCH_${now}`;
  return { key, slug: key.toLowerCase().replace(/_/g, '-'), label: 'فرع جديد', type: 'physical', is_active: true, timezone: 'Africa/Cairo', currency: 'EGP', modules: ['clients', 'leads', 'payments'], tabs: ['online_clients', 'leads', 'orders'] };
}

export const normaliseKey = (value: string): string => value.toUpperCase().replace(/\s+/g, '_');
export const normaliseSlug = (value: string): string => value.toLowerCase().replace(/\s+/g, '-');
export const normaliseCurrency = (value: string): string => value.toUpperCase();

/** Ticking or unticking one entry of a list: added once, removed whole, the others untouched. */
export const toggled = <T,>(list: T[], value: T, on: boolean): T[] => (on ? (list.includes(value) ? list : [...list, value]) : list.filter(x => x !== value));

/** What the server answered, as the list the screen holds: anything that is not a list is no list — and the screen must then refuse to save (see canSave). */
export const readBranches = (data: unknown): BranchWorkspace[] | null => (Array.isArray(data) ? data.map(b => ({ ...b, modules: Array.isArray(b?.modules) ? b.modules : [], tabs: Array.isArray(b?.tabs) ? b.tabs : [] })) : null);

/** A list that failed to load is not saved: it would overwrite the real branches with nothing. */
export const canSave = (loaded: boolean, dirty: boolean): boolean => loaded && dirty;

/** The branches that must be fixed before a save: a key or slug used twice (two branches answering to one address), or none. */
export function problems(items: BranchWorkspace[]): string[] {
  const out: string[] = [];
  const dup = (pick: (b: BranchWorkspace) => string, what: string) => {
    const seen = new Set<string>();
    for (const b of items) { const v = pick(b); if (!v) out.push(`${what} فاضي`); else if (seen.has(v)) out.push(`${what} مكرر: ${v}`); seen.add(v); }
  };
  dup(b => b.key, 'المعرّف');
  dup(b => b.slug, 'الرابط المختصر');
  return out;
}

type BranchRow = { branch_key?: string; slug?: string; label?: string; branch_type?: string; timezone?: string; currency?: string; is_active?: number | boolean; internal_only?: number | boolean };

/**
 * The workspace list with every branch of الإعدادات ← الفروع it is missing added after it (6 Dec 2026, U13: the screen held the two branches it was born with
 * while the institute has five). A branch is matched by its key, case and dashes aside; the stopped Tagamoa branch is added switched off; an internal office is not a branch.
 */
export function withMissingBranches(items: BranchWorkspace[], rows: unknown): BranchWorkspace[] {
  if (!Array.isArray(rows)) return items;
  const keyOf = (value: string) => value.toUpperCase().replace(/[\s-]+/g, '_');
  const have = new Set(items.map(item => keyOf(item.key)));
  const added: BranchWorkspace[] = [];
  for (const row of rows as BranchRow[]) {
    const key = keyOf(String(row?.branch_key || ''));
    if (!key || have.has(key) || row.internal_only) continue;
    have.add(key);
    const type = row.branch_type === 'online' || row.branch_type === 'hybrid' ? row.branch_type : 'physical';
    added.push({
      key, slug: String(row.slug || key.toLowerCase().replace(/_/g, '-')), label: String(row.label || key), type,
      is_active: Boolean(row.is_active) && key !== 'TAGAMOA', timezone: String(row.timezone || 'Africa/Cairo'), currency: String(row.currency || 'EGP'),
      modules: ['clients', 'leads', 'payments'], tabs: type === 'online' ? ['online_clients', 'leads', 'orders'] : ['online_clients', 'orders'],
    });
  }
  return added.length ? [...items, ...added] : items;
}
