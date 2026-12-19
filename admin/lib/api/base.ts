// The pieces every API call shares: where the API is, the stored token, the wording of a refusal and how long a request may take.
import { PERMISSION_LABELS, type PermissionKey } from '../../constants/permissions';

/** «Permission denied: manage_financial» is what the server says; the person reading it needs to know what it means and whom to ask. */
export function arabicRefusal(message: unknown): string {
  const text = String(message || '');
  const match = /^Permission denied: (?:one of )?([a-z_]+(?:, [a-z_]+)*)/i.exec(text);
  if (!match) return text || 'مفيش صلاحية للإجراء ده';
  const labels = match[1].split(', ').map(key => PERMISSION_LABELS[key as PermissionKey]).filter(Boolean).map(label => `«${label}»`);
  return `مفيش عندك صلاحية${labels.length ? ` ${labels.join(' أو ')}` : ''} — كلّم الإدارة تفعّلها لحسابك`;
}

// Relative by default — always targets whatever origin actually served the page
// (Nginx-proxied in every real deploy). A hardcoded absolute production URL here
// would silently point a misconfigured dev/staging build at real prod data.
export const API_BASE = import.meta.env.VITE_API_URL || '/api';

export function getToken(): string | null {
  return localStorage.getItem('mahad-token');
}

// Was unbounded (no timeout at all — a stuck connection hung forever) with up to
// 2 retries and 3-5s backoff between each. Admin loads the heaviest pages (full
// leads/subscribers tables), so this compounded worst — added a bound + shortened
// the retry storm the same way as the client (see client/lib/mysqlapi.ts).
export const REQUEST_TIMEOUT_MS = 15_000; // admin payloads are larger than client's, allow more
