import { useEffect, useState } from 'react';
import { leadSourceLabel, namedSourceCounts } from '../../../../../shared/leadSourceLabel';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useAccess } from '../../../../hooks/useAccess';
import type { Course, LeadItem, LeadStats, LeadStatus, StaffMember, SubscriberStats } from '../../../../types';

/**
 * الرئيسية's figures from the database.
 *
 * The screen counted its sources, its sales table, its course chart and the
 * lead statuses out of the 500 newest leads and clients it loaded at sign-in —
 * 1.2 MB a sign-in, and wrong past the 500th row (19,956 leads, a source chart
 * summing to 500). Those rows are not loaded for it any more (admin
 * siteLists.ts, 11 Oct 2026). The aggregates it already fetched answer every
 * one of them, over the whole table: leads/stats, subscribers/stats?overview=1.
 */

export type ModalRow = { label: string; sub?: string };

/** «توزيع العملاء حسب المصدر»: the six biggest sources. */
export function sourcesFromStats(bySource: Record<string, number>): [string, number][] {
  return namedSourceCounts(bySource).slice(0, 6);
}

/** «أداء فريق المبيعات»: each rep's leads and how many converted, whole table. */
export function salesFromStats(staff: StaffMember[], byOwner: LeadStats['byOwner']) {
  return staff.filter(member => member.role === 'sales').map(member => {
    const own = byOwner[member.id] || { total: 0, converted: 0 };
    return {
      name: member.name, total: own.total, converted: own.converted,
      rate: own.total > 0 ? Math.round((own.converted / own.total) * 100) : 0,
    };
  });
}

/** «أكثر الكورسات تسجيلاً»: the six courses with the most clients. */
export function enrollmentsFromStats(courses: Course[], byCourse: Record<string, number>) {
  return courses.map(course => ({
    id: course.id,
    title: course.title.length > 26 ? `${course.title.slice(0, 26)}…` : course.title,
    count: byCourse[course.id] || 0,
  })).sort((a, b) => b.count - a.count).slice(0, 6);
}

/** The status counts under «حالة العملاء المحتملين». */
export function statusCounts(stats: LeadStats | null, leads: LeadItem[]) {
  const count = (status: string) => stats ? (stats.byStatus[status] || 0) : leads.filter(lead => lead.status === status).length;
  return { newLeads: count('new'), contactedLeads: count('contacted'), convertedLeads: count('converted') };
}

/**
 * «آخر العملاء المحتملين»: the five newest, asked for alone — five rows, not
 * five hundred — while no screen has loaded the leads. Null means "use the
 * loaded leads", which are newer than this answer once they arrive.
 */
export function useNewestLeads(loaded: LeadItem[], active: boolean): LeadItem[] | null {
  const [rows, setRows] = useState<LeadItem[]>([]);
  const empty = loaded.length === 0;
  // An account without view_leads (the accountant) has no newest leads to draw: the request was a 403 on every overview load.
  const mayRead = useAccess().can('view_leads');
  useEffect(() => {
    if (!active || !empty || !mayRead) return;
    let cancelled = false;
    mysqlAdmin.listLeadsPage(5, 0)
      .then(page => {
        if (cancelled) return;
        setRows((page as unknown as LeadItem[]).map(lead => ({ ...lead, status: (lead.status || 'new').toLowerCase() as LeadStatus })));
      })
      .catch(() => { /* the card says «لا توجد بيانات بعد» */ });
    return () => { cancelled = true; };
  }, [active, empty, mayRead]);
  return empty ? rows : null;
}

/** «الاستشارات» by status and «منشورات المجتمع» as the database counts them (GET /api/admin/overview/content-counts); null until it answers, or when the account may not read them. */
export interface ContentCounts { consultations: { total: number; byStatus: Record<string, number> } | null; communityPosts: number | null }
export function useContentCounts(active: boolean): ContentCounts | null {
  const [counts, setCounts] = useState<ContentCounts | null>(null);
  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    mysqlAdmin.adminGet<ContentCounts>('/admin/overview/content-counts').then(answer => { if (!cancelled) setCounts(answer); }).catch(() => { /* the cards read 0 */ });
    return () => { cancelled = true; };
  }, [active]);
  return counts;
}

/** Fetched when a card is clicked: the list behind it, from the server's own pages. */
export const cardRows = {
  async consultations(): Promise<ModalRow[]> {
    const rows = await mysqlAdmin.adminGet<Array<{ clientName?: string; sessionDate?: string; status?: string }>>('/admin/consultations?limit=50');
    return rows.slice(0, 50).map(row => ({ label: row.clientName || '', sub: `${row.sessionDate || ''} · ${row.status || ''}` }));
  },
  async communityPosts(): Promise<ModalRow[]> {
    const rows = await mysqlAdmin.adminGet<Array<{ author?: string; title?: string; body?: string }>>('/admin/community/posts?limit=30');
    return rows.map(row => ({ label: row.author || 'مجهول', sub: String(row.title || row.body || '').slice(0, 60) }));
  },
  async subscribers(branch?: string): Promise<ModalRow[]> {
    const rows = await mysqlAdmin.listSubscribersPage(50, 0, branch ? { branch } : undefined) as Array<{
      name?: string; email?: string; phone?: string; branch?: string; enrolledCourseIds?: string[];
    }>;
    return rows.map(row => (branch
      ? { label: row.name || row.email || '', sub: row.phone || row.email || '' }
      : { label: row.name || row.email || '', sub: `${row.branch || '—'} · ${(row.enrolledCourseIds || []).length} كورس` }));
  },
  async leads(): Promise<ModalRow[]> {
    const rows = await mysqlAdmin.listLeadsPage(50, 0) as Array<{ name?: string; email?: string; source?: string; status?: string }>;
    return rows.map(row => ({ label: row.name || row.email || '', sub: `${leadSourceLabel(row.source)} · ${String(row.status || '').toLowerCase()}` }));
  },
  // The newest 50 collected payments, from the server's own filtered page (GET /admin/payments/review) — not the newest 100 orders with the paid ones picked out here.
  async paidOrders(): Promise<ModalRow[]> {
    const answer = await mysqlAdmin.adminGet<{ rows: Array<{ subscriberName?: string; amount?: number; currency?: string }> }>('/admin/payments/review?status=paid&page=1&limit=50');
    return (answer.rows || []).map(row => ({
      label: row.subscriberName || '',
      sub: `${Number(row.amount || 0).toLocaleString('ar-EG-u-nu-latn')} ${row.currency || 'EGP'}`,
    }));
  },
};

type OverviewSubscriberStats = SubscriberStats | null;
