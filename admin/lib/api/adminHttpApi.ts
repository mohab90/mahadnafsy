// The generic calls and the admin AI helpers. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A } from './transport';
import { API_BASE, getToken } from './base';
import type { AR } from '../apiTypes';

export const adminHttpApi = {
  // ── Generic helpers (for ad-hoc admin endpoints) ──
  /**
   * A file the server writes row by row (api/lib/csvExport.js): the CSV text of the whole table or the days asked for. It throws — «تعذر التصدير» with the reason — when the server
   * refuses, when the download breaks half-way (the server ends it on an error) or when what came back is not a CSV file, so no screen can save an empty or short file as if it were whole.
   */
  adminDownloadCsv: async (path: string): Promise<string> => {
    const headers: Record<string, string> = {};
    const token = getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    let res: Response;
    try { res = await fetch(`${API_BASE}${path}`, { headers, credentials: 'include', cache: 'no-store' }); }
    catch { throw new Error('تعذر التصدير: لا يوجد اتصال بالخادم.'); }
    if (!res.ok) {
      const body = await res.json().catch(() => ({} as { error?: string }));
      throw new Error(`تعذر التصدير: ${res.status === 403 ? 'ليس لديك صلاحية على هذا التصدير' : (body.error || `HTTP ${res.status}`)}`);
    }
    if (!(res.headers.get('content-type') || '').toLowerCase().includes('text/csv')) throw new Error('تعذر التصدير: رد الخادم ليس ملف CSV.');
    try { return await res.text(); }
    catch { throw new Error('تعذر التصدير: انقطع التحميل قبل اكتمال الملف — لم يتم إنشاء ملف.'); }
  },
  adminGet: <T = AR>(path: string) => apiFetch<T>(path, {}, A),
  adminPost: <T = AR>(path: string, body: AR) => apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) }, A),
  adminPatch: <T = AR>(path: string, body: AR) => apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) }, A),
  adminPut: <T = AR>(path: string, body: unknown) => apiFetch<T>(path, { method: 'PUT', body: JSON.stringify(body) }, A),
  adminDelete: <T = AR>(path: string) => apiFetch<T>(path, { method: 'DELETE' }, A),
  getPushPublicKey:        ()              => apiFetch<{ ok: boolean; enabled: boolean; publicKey: string | null }>('/push/vapid-public-key'),
  /** «اسأل AI»: the assistant that reads the system through functions on the server (api/routes/admin-ai-agent.js). */
  askAdminAi: (body: { messages: Array<{ role: 'user' | 'assistant'; content: string }> }) =>
    apiFetch<{ text: string; toolsUsed?: string[] }>('/admin/ai/ask', { method: 'POST', body: JSON.stringify(body) }, A),
  generateAdminAi: (body: { systemPrompt?: string; messages: Array<{ role: 'user' | 'assistant'; content: string }>; maxTokens?: number }) =>
    apiFetch<{ text: string }>('/admin/ai/generate', { method: 'POST', body: JSON.stringify(body) }, A).catch((error: unknown) => {
      // A POST is not asked again, so the page's own wait running out is the end of it: said as a sentence, not as «signal is aborted».
      if (error instanceof DOMException && error.name === 'AbortError') throw new Error('الذكاء الاصطناعي اتأخر في الرد أكتر من اللازم — اطلب نص أقصر أو قسّم الطلب لأجزاء وجرّب تاني');
      throw error;
    }),
  // ── Refresh Token ──
  refreshToken: () => apiFetch<{ ok: boolean }>('/auth/refresh', { method: 'POST', body: '{}' }, A),
};
