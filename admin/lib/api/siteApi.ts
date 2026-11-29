// Site settings and content, community, discounts, promo codes, table layouts. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A, post, del, put } from './transport';
import type { AR, SectionTabsWire } from '../apiTypes';

// Set when /admin/content has answered 403 for this signed-in account (see getContent below).
let adminContentRefused = false;
// The public content, asked once by whoever needs it first in the same few seconds (the panel's loader and the employee's own data both read it at sign-in).
let contentRequest: { at: number; request: Promise<AR> } | null = null;
const publicContent = (): Promise<AR> => {
  if (!contentRequest || Date.now() - contentRequest.at > 10_000) {
    const request = apiFetch<AR>('/content');
    contentRequest = { at: Date.now(), request };
    request.catch(() => { contentRequest = null; });
  }
  return contentRequest.request.then(content => structuredClone(content));
};

export const siteApi = {
  getSettings:             ()             => apiFetch<AR>('/admin/settings', {}, A),
  // The admin route needs manage_content, which no role holds, so a staff
  // account gets 403 and would otherwise run with no content at all. The public
  // route returns the same object to anonymous callers, so this loses nothing —
  // and a caller that already knows it is not an admin goes there directly
  // rather than collecting the 403 first.
  getContent:              async (admin = true) => {
    // Once the admin route has refused this account (a 403 on 75% of its calls in the production log), the public one is asked directly.
    if (!admin || adminContentRefused) return publicContent();
    try {
      return await apiFetch<AR>('/admin/content', {}, A);
    } catch (error) {
      if (error instanceof Error && /permission|403|صلاحية/i.test(error.message)) adminContentRefused = true;
      return await publicContent();
    }
  },
  getDiscounts:            ()             => apiFetch<AR[]>('/admin/discounts', {}, A),
  // ── Community ──
  saveCommunityPost:          (o: AR) => post('/admin/community/posts', o),
  deleteCommunityPost:        (id: string) => del(`/admin/community/posts/${id}`),
  saveCommunityLibraryItem:   (o: AR) => post('/admin/community/library', o),
  deleteCommunityLibraryItem: (id: string) => del(`/admin/community/library/${id}`),
  saveCommunityVideo:         (o: AR) => post('/admin/community/videos', o),
  deleteCommunityVideo:       (id: string) => del(`/admin/community/videos/${id}`),
  saveCommunityEvent:         (o: AR) => post('/admin/community/events', o),
  deleteCommunityEvent:       (id: string) => del(`/admin/community/events/${id}`),
  // ── Settings / Content / Discounts / Notifications ──
  saveSettings:      (data: AR) => put('/admin/settings', data),
  saveContent:       (data: AR) => put('/admin/content', data),
  // Partial update. PUT is refused when the payload would drop existing keys,
  // so anything short of the complete document has to come through here.
  patchContent:      (data: AR) => apiFetch<{ ok: boolean }>('/admin/content', { method: 'PATCH', body: JSON.stringify(data) }, true),
  saveDiscounts:     (data: unknown[]) => put('/admin/discounts', data),
  // ── Staff-built tabs inside العملاء المحتملين / الأونلاين / الدقي ──
  getSectionTabs: () => apiFetch<SectionTabsWire>('/admin/section-tabs', {}, A),
  saveSectionTabs: (data: SectionTabsWire) =>
    apiFetch<SectionTabsWire>('/admin/section-tabs', { method: 'PUT', body: JSON.stringify(data) }, A),
  // ── Column widths of the tables, approved by the management for everybody ──
  getTableLayouts: () => apiFetch<Record<string, Record<string, number>>>('/staff/table-layouts', {}, A),
  saveTableLayout: (tableId: string, columns: Record<string, number>) =>
    apiFetch<Record<string, Record<string, number>>>(`/admin/table-layouts/${encodeURIComponent(tableId)}`, { method: 'PUT', body: JSON.stringify({ columns }) }, A),
  resetTableLayout: (tableId: string) =>
    apiFetch<{ ok: boolean }>(`/admin/table-layouts/${encodeURIComponent(tableId)}`, { method: 'DELETE' }, A),
  // ── Promo Codes ──
  listPromoCodes: () => apiFetch<AR[]>('/admin/promo-codes', {}, A),
  createPromoCode: (data: AR) => apiFetch<{ ok: boolean; id: string }>('/admin/promo-codes', { method: 'POST', body: JSON.stringify(data) }, A),
  updatePromoCode: (id: string, data: AR) => apiFetch<{ ok: boolean }>(`/admin/promo-codes/${id}`, { method: 'PATCH', body: JSON.stringify(data) }, A),
  deletePromoCode: (id: string) => apiFetch<{ ok: boolean }>(`/admin/promo-codes/${id}`, { method: 'DELETE' }, A),
};
