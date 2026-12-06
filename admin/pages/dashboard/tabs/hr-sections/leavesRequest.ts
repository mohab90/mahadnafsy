import { mysqlAdmin } from '../../../../lib/mysqlapi';

const inFlight = new Map<string, Promise<unknown>>();

/**
 * The leaves list, one request at a time per question: «الطلبات والإجازات» opens its requests inbox and its leaves panel together, both on the waiting leaves, and each
 * asked the server for them (6 Dec 2026 report, U14). A second asker while the first is on its way shares its answer.
 */
export function getLeaves<T>(query: string): Promise<T> {
  const path = `/admin/hr/leaves${query}`;
  let pending = inFlight.get(path);
  if (!pending) {
    pending = mysqlAdmin.adminGet<T>(path).finally(() => inFlight.delete(path));
    inFlight.set(path, pending);
  }
  return pending as Promise<T>;
}
