// The signed-in employee’s own profile and preferences. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A } from './transport';
import type { AR } from '../apiTypes';

export const accountsApi = {
  updateMyProfile:         (data: { name?: string; phone?: string; image?: string | null }) => apiFetch<AR>('/staff/me', { method: 'PATCH', body: JSON.stringify(data) }, A),
  requestMyEmailChange:    (newEmail: string, currentPassword: string) => apiFetch<{ ok: boolean; sentTo: string }>('/staff/me/email/request', { method: 'POST', body: JSON.stringify({ newEmail, currentPassword }) }, A),
  confirmMyEmailChange:    (newEmail: string, code: string) => apiFetch<{ ok: boolean; email: string; signInAgain?: boolean }>('/staff/me/email/confirm', { method: 'POST', body: JSON.stringify({ newEmail, code }) }, A),
  setMyPhoto:              (dataUrl: string) => apiFetch<{ ok: boolean; image: string }>('/staff/me/photo', { method: 'POST', body: JSON.stringify({ dataUrl }) }, A),
  removeMyPhoto:           () => apiFetch<{ ok: boolean }>('/staff/me/photo', { method: 'POST', body: JSON.stringify({ remove: true }) }, A),
  getMyPreferences:        ()             => apiFetch<{ waNumber?: string; waTemplates?: { id: string; title: string; body: string }[]; customTags?: string[] }>('/staff/me/preferences', {}, A),
  saveMyPreferences:       (data: { waNumber?: string; waTemplates?: { id: string; title: string; body: string }[]; customTags?: string[] }) => apiFetch<AR>('/staff/me/preferences', { method: 'PUT', body: JSON.stringify(data) }, A),
};
