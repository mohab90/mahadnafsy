// «سجل النظام»: the words of the log, the filters and the query they make, the rows of the CSV, the name of a download and what the content backup holds.
// Pure, so each is tested (api/tests/activityLogModelPinned.test.js).
import type { ActivityLogItem } from '../../../../types';
import { cairoDateTime } from '../../../../../shared/cairoDate';

export const ACTION_LABELS: Record<string, string> = {
  create: 'إضافة',
  update: 'تحديث',
  delete: 'حذف',
  login: 'دخول',
  logout: 'خروج',
  bulk: 'إجراء جماعي',
  run: 'تشغيل',
  course_removed: 'مسح كورس',
  course_transferred: 'تحويل كورس',
  refund_created: 'طلب استرداد',
  refund_requested: 'طلب استرداد',
  refund_approved: 'استرداد',
  refund_rejected: 'رفض استرداد',
  refund_handling: 'معالجة استرداد',
  certificate_status: 'حالة شهادة',
  certificate_edited: 'تعديل شهادة',
};

export const ACTION_CLASS: Record<string, string> = {
  create: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  update: 'bg-blue-50 text-blue-700 border-blue-200',
  delete: 'bg-red-50 text-red-700 border-red-200',
  login: 'bg-purple-50 text-purple-700 border-purple-200',
  logout: 'bg-gray-50 text-gray-700 border-gray-200',
};

/** The action in words; an action the log does not have a word for reads «إجراء», never its code. */
export const actionLabel = (action: string | undefined): string => (action && Object.prototype.hasOwnProperty.call(ACTION_LABELS, action) ? ACTION_LABELS[action] : 'إجراء');
export const actionClass = (action: string | undefined): string => (action && Object.prototype.hasOwnProperty.call(ACTION_CLASS, action) ? ACTION_CLASS[action] : 'border-gray-200 bg-gray-50 text-gray-700');

// The server's names for them (api/lib/activityDescribe.js).
export const DEPARTMENTS = ['الإدارة', 'الأونلاين', 'المبيعات', 'المبيعات والتحصيل', 'التحصيل', 'خدمة العملاء', 'فرع الدقي', 'الحسابات', 'الموارد البشرية', 'التدريب', 'الاستشارات'];
export const SECTIONS = ['العملاء المحتملين', 'العملاء', 'الحسابات والمدفوعات', 'الشهادات', 'الاستردادات', 'الاستشارات', 'الدقي', 'الموظفين', 'الكورسات', 'محتوى الموقع', 'الإعدادات', 'الدعم وخدمة العملاء', 'التقارير والذكاء الاصطناعي', 'عام'];
export const PAGE = 200;

export type LogRow = ActivityLogItem & { details?: string | null; department?: string; sentence?: string; facts?: { label: string; value: string }[] };
export type Filters = { q: string; actor: string; department: string; section: string; from: string; to: string };
export const NO_FILTERS: Filters = { q: '', actor: '', department: '', section: '', from: '', to: '' };

export const anyFilter = (filters: Filters): boolean => Object.values(filters).some(Boolean);

/** The query of one page of the log: the page size, where it starts, and only the filters that are set. */
export function logQuery(filters: Filters, offset: number): URLSearchParams {
  const params = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
  (Object.entries(filters) as [keyof Filters, string][]).forEach(([key, value]) => { if (value) params.set(key, value); });
  return params;
}

/** The rows after a page arrives: the first page replaces them, a later one is added after them; a full page means there may be more. */
export function withPage(prev: LogRow[], page: unknown, offset: number): { rows: LogRow[]; hasMore: boolean } {
  const list = Array.isArray(page) ? (page as LogRow[]) : [];
  return { rows: offset ? [...prev, ...list] : list, hasMore: list.length === PAGE };
}

/** The people the «المسئول» filter offers: the owner, then every named employee. */
// «who»: each employee by their staff id, the owner as «owner» — the server matches the account, never a name a line happened to keep (17 Dec 2026).
export type ActorOption = { value: string; label: string };
export const actorOptions = (staff: Array<{ id?: string | null; name?: string | null }>): ActorOption[] => [
  { value: 'owner', label: 'المالك' },
  ...staff.filter(member => member.id && member.name).map(member => ({ value: String(member.id), label: String(member.name) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'ar')),
];

/** «2026-11-18-14-05»: the stamp in the name of a download. */
export const exportStamp = (now: Date): string => now.toISOString().slice(0, 16).replace(/[:T]/g, '-');

export const CSV_HEADER = ['التوقيت', 'المسئول', 'القسم', 'الجزء', 'الإجراء', 'التفاصيل', 'بيانات الطلب'];
/** The rows on screen as CSV rows: when, who, department, part, action, what was done, and what was sent with it. */
export const csvRowsOf = (rows: LogRow[]): string[][] => rows.map(row => [
  cairoDateTime(row.at), row.actorName || row.actor || '', row.department || '', row.section || '',
  actionLabel(row.action), row.sentence || row.label || '', (row.facts || []).map(fact => `${fact.label}: ${fact.value}`).join(' · '),
]);

/**
 * The catalogue and the site's content only. The clients, leads and payments are tables of tens of thousands of rows: they are the three buttons beside it,
 * which the server writes in full — this file used to hold the newest 500 clients, 500 leads and 2,000 orders under the name «full backup».
 */
export function contentBackup(parts: Record<string, unknown>, now: Date) {
  return { _meta: { createdAt: now.toISOString(), version: '2.0', excludes: ['subscribers', 'leads', 'orders', 'payments'] }, ...parts };
}

export const FULL_EXPORTS = [
  ['subscribers', 'clients', 'كل العملاء'],
  ['leads', 'leads', 'كل الليدز'],
  ['payments', 'payments', 'كل المدفوعات'],
] as const;
