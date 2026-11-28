// Certificates and extra requests (carnets, books, attestations). Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A, patch, del, put } from './transport';
import type { ExtraRequestRow, AR } from '../apiTypes';

export const certificatesApi = {
  revokeCourseCompletion: (id: string, reason: string) =>
    apiFetch<AR>(`/admin/completions/${encodeURIComponent(id)}/revoke`, {
      method: 'POST', body: JSON.stringify({ reason }),
    }, A),
  reissueCourseCompletion: (id: string, reason: string) =>
    apiFetch<AR>(`/admin/completions/${encodeURIComponent(id)}/reissue`, {
      method: 'POST', body: JSON.stringify({ reason }),
    }, A),
  listAllCertificateRequests: (limit = 3000) => apiFetch<AR[]>(`/admin/certificate-requests?limit=${limit}`, {}, A),
  // Carnets, books and extra attestations a client paid for («طلبات إضافية»).
  listExtraRequests: (limit = 2000) => apiFetch<ExtraRequestRow[]>(`/admin/extra-requests?limit=${limit}`, {}, A),
  /** «زر تعديل للشهادات» — the name, type, course, money, box and notes of one request. */
  updateCertificateDetails: (id: string, body: AR) => put(`/admin/certificate-requests/${encodeURIComponent(id)}/details`, body),
  updateCertificateRequest: (id: string | number, status: string, notes?: string, shipping?: { address: string; governorate: string; date: string }) =>
    patch(`/admin/certificate-requests/${id}`, { status, notes, ...(shipping ? { shipping } : {}) }),
  /** «شركة الشحن»: the sheet of certificates sent to shipping (the server filters, counts and pages; `all=1` is the whole match for the export). */
  getShippingSheet: (query: Record<string, string>) => apiFetch<AR>(`/admin/certificate-requests/shipping?${new URLSearchParams(query)}`, {}, A),
  /** «شهادات المخزن»: the warehouse sheet's certificates with the client each is tied to (sheet = all | INTERNATIONAL | LOCAL; match; q; page; all=1 for the export). */
  getWarehouseCertificates: (query: Record<string, string>) => apiFetch<AR>(`/admin/warehouse-certificates?${new URLSearchParams(query)}`, {}, A),
  deleteCertificateRequest: (id: string | number) => del(`/admin/certificate-requests/${id}`),
};
