// The parts of the broad permissions, read from the server's table (api/constants/finePermissions.js through permissionModel.generated.ts), and how a saved list is
// read and written: a broad key brings its parts, less the ones the list denies with `no:<part>`.
import { FINE_PERMISSIONS_DATA, type FinePermissionKey } from './permissionModel.generated';

export type FinePermission = { key: FinePermissionKey; parent: string; needs: string; label: string; does: string };
export const FINE_PERMISSIONS = FINE_PERMISSIONS_DATA as unknown as readonly FinePermission[];
const FINE = new Map<string, FinePermission>(FINE_PERMISSIONS.map(fine => [fine.key, fine]));
const DENY = 'no:';

/** The broad key this one is a part of, else the key itself. */
export const broadKey = (key: string): string => FINE.get(key)?.parent || key;
export const isPart = (key: string): boolean => FINE.has(key);
export const partsOf = (key: string): FinePermissionKey[] => FINE_PERMISSIONS.filter(fine => fine.parent === key).map(fine => fine.key);
/** Every key followed by its parts: the order the permission screens draw. */
export const withPartsAfter = <T extends string>(keys: readonly T[]): (T | FinePermissionKey)[] => keys.flatMap(key => [key, ...partsOf(key)]);

export const FINE_LABELS = Object.fromEntries(FINE_PERMISSIONS.map(fine => [fine.key, fine.label])) as Record<FinePermissionKey, string>;
export const FINE_NOTES = Object.fromEntries(FINE_PERMISSIONS.map(fine => [fine.key, { does: fine.does }])) as Record<FinePermissionKey, { does: string }>;

/** The list as the account holds it — the server's expandGrid. */
export function expandGrid<T extends string>(list: readonly T[]): T[] {
  const denied = new Set(list.filter(entry => entry.startsWith(DENY)).map(entry => entry.slice(DENY.length)));
  const out = new Set<string>(list);
  for (const key of list) for (const part of partsOf(key)) out.add(part);
  for (const key of denied) out.delete(key);
  return [...out] as T[];
}

/** What the screen shows (every held key ticked) as the list to store: each part left unticked under a ticked broad key is denied by name. */
export function gridToSave(shown: readonly string[]): string[] {
  const keys = new Set(shown.filter(entry => !entry.startsWith(DENY)));
  const denied = FINE_PERMISSIONS.filter(fine => keys.has(fine.parent) && !keys.has(fine.key)).map(fine => DENY + fine.key);
  return [...keys, ...denied];
}

/** The list after one box is pressed: a broad key goes with its parts; a part brings the key its screen opens with. */
export function toggleKey<T extends string>(shown: readonly T[], key: T): T[] {
  const parts = partsOf(key) as string[];
  if (shown.includes(key)) return shown.filter(entry => entry !== key && !parts.includes(entry));
  const door = FINE.get(key)?.needs;
  return [...new Set<string>([...shown, key, ...parts, ...(door ? [door] : [])])] as T[];
}
