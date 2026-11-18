import React from 'react';
import { cairoDateOnly } from '../../../shared/cairoDate';
import { X } from 'lucide-react';
import { mysqlAdmin } from '../../lib/mysqlapi';
import type { LeadItem, LeadStatus, StaffMember, StaffPermission, PaymentItemType } from '../../types';
import {
  ROLE_DEFAULT_PERMISSIONS as MASTER_ROLE_PERMS,
  getDefaultPermsArray,
} from '../../constants/permissions';
import type { TabKey } from './navigation';
import { toDialable } from '../../lib/whatsappLink';
import { confirmDialog } from '../../../shared/ui/confirmDialog';
import { DEFAULT_CERT_TYPES, certificateTypes, type CertPricingMap } from '../../lib/certificateCatalog';
import { CAIRO_TIME_ZONE } from '../../../shared/cairoDate';
import { CertPricingTab } from './CertPricingTab';
import { BranchAddForm, type BranchEntry, type BranchRoom } from './BranchAddForm';
import { TAB_PERMISSION_MAP } from './tabPermissionMap';
import { PERMISSION_LABELS } from './permissionLabels';

const blankLead = (): LeadItem => ({
  id: `l-${Date.now()}`,
  name: '',
  email: '',
  phone: '',
  source: 'Manual',
  status: 'new',
  createdAt: new Date().toLocaleString('ar-EG-u-nu-latn', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: CAIRO_TIME_ZONE}),
  leadType: 'course',
  branch: '' as LeadItem['branch'],
  interestedCourseIds: [],
  communications: [],
  notes: '',
  hidden: false,
});

const blankStaffMember = (): StaffMember => ({
  id: `staff-${Date.now()}`,
  name: '',
  email: '',
  phone: '',
  role: 'sales',
  joinedAt: cairoDateOnly(),
  status: 'active',
  notes: '',
  permissions: [],
});

// ── Subscriber status config ──────────────────────────────────────────────────
type SubStatus = 'active_new' | 'active_paid' | 'active_late' | 'active' | 'paused' | 'blocked' | 'finished' | 'refunded' | 'refund_pending';
const SUB_STATUS_CFG: Record<SubStatus, { label: string; cls: string }> = {
  active_new:  { label: 'نشط جديد',           cls: 'bg-sky-100 text-sky-800' },
  active_paid: { label: 'نشط ودافع',          cls: 'bg-emerald-100 text-emerald-800' },
  active_late: { label: 'نشط متأخر الدفع',    cls: 'bg-amber-100 text-amber-800' },
  active:      { label: 'نشط',                cls: 'bg-green-100 text-green-700' },
  paused:      { label: 'متوقف',              cls: 'bg-gray-100 text-gray-600' },
  blocked:     { label: 'محظور',              cls: 'bg-red-100 text-red-700' },
  finished:    { label: 'منتهي',              cls: 'bg-green-100 text-green-700' },
  refunded:       { label: 'مسترد',              cls: 'bg-red-100 text-red-700' },
  refund_pending:  { label: 'استرداد معلق',      cls: 'bg-orange-100 text-orange-700' },
};
const subStatusBadge = async (s?: string) => {
  const cfg = SUB_STATUS_CFG[(s || 'active') as SubStatus] || SUB_STATUS_CFG.active;
  return <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${cfg.cls}`}>{cfg.label}</span>;
};
// Helper — show first 2 words of a name
const shortName = (n: string) => n.split(/\s+/).slice(0, 2).join(' ');
const crmSourceLabels: Record<string, { label: string; color: string }> = {
  'تسجيل اهتمام': { label: 'تسجيل اهتمام', color: 'bg-blue-100 text-blue-700' },
  'عرض 24 ساعة': { label: 'عرض 24 ساعة', color: 'bg-red-100 text-red-700' },
  'تسجيل دخول': { label: 'تسجيل دخول', color: 'bg-purple-100 text-purple-700' },
  'عميل فيسبوك': { label: 'عميل فيسبوك', color: 'bg-indigo-100 text-indigo-700' },
  'Manual': { label: 'يدوي', color: 'bg-gray-100 text-gray-600' },
};
const crmInterestLabels: Record<string, string> = { low: 'منخفض', medium: 'متوسط', high: 'مرتفع' };
const crmStatusLabels: Record<LeadStatus | string, string> = {
  new:                  'جديد',
  contacted:            'تم التواصل',
  interested:           'مهتم',
  interested_booking:   'مهتم بالحجز',
  interested_followup:  'مهتم ومتابعة',
  postpone_month:       'هيأجل أكثر من شهر',
  not_interested:       'مش مهتم',
  no_answer:            'لا يرد',
  no_answer_wa:         'لا يرد وبعتله واتس',
  no_answer_nowa:       'لا يرد ومفيش واتس',
  wrong_number:         'الرقم غلط/مقفول دائماً',
  with_colleague:       'مع زميل آخر',
  not_interested_hidden:'مش مهتم ومخفي',
  closed:               'مغلق / غير متاح',
  converted:            'تحول لمشترك',
  lost:                 'مفقود',
  other:                'أخرى',
};
const crmStatusColors: Record<LeadStatus | string, string> = {
  new: 'text-blue-700',
  contacted: 'text-amber-700',
  interested: 'text-green-700',
  not_interested: 'text-red-600',
  no_answer: 'text-gray-500',
  closed: 'text-gray-700',
  converted: 'text-emerald-700',
};

// Role default permissions — derived from master constants (admin/constants/permissions.ts)
// getDefaultPermsArray converts '*' (full access) → full list, so this is always StaffPermission[]
const ROLE_DEFAULT_PERMISSIONS: Record<string, StaffPermission[]> = {
  // Pull every known role from the master source automatically
  ...Object.fromEntries(
    Object.keys(MASTER_ROLE_PERMS).map(r => [r, getDefaultPermsArray(r) as StaffPermission[]])
  ),
  // Legacy roles kept for UI backwards-compat (not in master 14-role list)
  expert: ['view_dashboard', 'view_courses'] as StaffPermission[],
  other:  ['view_dashboard'] as StaffPermission[],
};
// Dummy reference to suppress "unused import" lint warnings
void (MASTER_ROLE_PERMS as unknown);
const paymentTypeLabels: Record<PaymentItemType, string> = { course: 'كورس', certificate: 'شهادة', consultation: 'استشارة', book: 'كتاب', carneh: 'كارنيه', other: 'أخرى' };
// Format phone for WhatsApp: prepend Egypt country code for local numbers
// Delegates to the shared rule — this used to build country code "2".
const formatWaPhone = (p: string | null | undefined) => toDialable(p);

// Normalize branch id/value for case-insensitive comparison
// DB stores uppercase ENUM (DAQQI, ONLINE_EGYPT) but admin may configure lowercase (daqqi, online-egypt)
const normBranchId = (v: string | null | undefined): string => v ? v.toUpperCase().replace(/[-\s]/g, '_') : '';

const LEAD_STATUS_CFG: Record<LeadStatus, { label: string; color: string; colColor: string }> = {
  new:                  { label: 'جديد',                  color: 'bg-blue-50 border-blue-200 text-blue-800',         colColor: 'border-t-blue-500' },
  contacted:            { label: 'تم التواصل',            color: 'bg-amber-50 border-amber-200 text-amber-800',       colColor: 'border-t-amber-500' },
  interested:           { label: 'مهتم',                  color: 'bg-emerald-50 border-emerald-200 text-emerald-800', colColor: 'border-t-emerald-500' },
  interested_booking:   { label: 'مهتم بالحجز',          color: 'bg-green-100 border-green-300 text-green-800',      colColor: 'border-t-green-600' },
  interested_followup:  { label: 'مهتم ومتابعة',         color: 'bg-teal-50 border-teal-200 text-teal-800',          colColor: 'border-t-teal-500' },
  postpone_month:       { label: 'هيأجل >شهر',           color: 'bg-yellow-50 border-yellow-200 text-yellow-800',    colColor: 'border-t-yellow-500' },
  not_interested:       { label: 'مش مهتم',               color: 'bg-red-50 border-red-200 text-red-700',             colColor: 'border-t-red-400' },
  no_answer:            { label: 'لا يرد',                color: 'bg-gray-50 border-gray-200 text-gray-700',          colColor: 'border-t-gray-400' },
  no_answer_wa:         { label: 'لا يرد+واتس',          color: 'bg-slate-50 border-slate-200 text-slate-600',       colColor: 'border-t-slate-400' },
  no_answer_nowa:       { label: 'لا يرد-واتس',          color: 'bg-gray-100 border-gray-300 text-gray-600',         colColor: 'border-t-gray-500' },
  wrong_number:         { label: 'رقم غلط/مقفول',        color: 'bg-orange-50 border-orange-200 text-orange-700',    colColor: 'border-t-orange-400' },
  with_colleague:       { label: 'مع زميل آخر',          color: 'bg-purple-50 border-purple-200 text-purple-700',    colColor: 'border-t-purple-500' },
  not_interested_hidden:{ label: 'مش مهتم ومخفي',        color: 'bg-red-100 border-red-300 text-red-800',            colColor: 'border-t-red-600' },
  closed:               { label: 'مغلق',                  color: 'bg-violet-50 border-violet-200 text-violet-700',    colColor: 'border-t-violet-500' },
  converted:            { label: 'تحول لمشترك',          color: 'bg-green-50 border-green-200 text-green-800',       colColor: 'border-t-green-500' },
  lost:                 { label: 'مفقود',                 color: 'bg-red-50 border-red-100 text-red-400',             colColor: 'border-t-red-300' },
  other:                { label: 'أخرى',                  color: 'bg-gray-50 border-gray-200 text-gray-500',          colColor: 'border-t-gray-300' },
};

const _normalizeAr = (s: string) =>
  s.replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase();

const _normClientPhone = (p: string | null | undefined) => (p || '').replace(/\D/g, '');
const _normClientEmail = (e: string) => (e || '').toLowerCase().trim();
const _normalizeClientDate = (d: unknown): string => {
  if (!d) return '';
  if ((d as { toDate?: () => Date }).toDate) return (d as { toDate: () => Date }).toDate().toISOString();
  if ((d as { seconds?: number }).seconds) return new Date((d as { seconds: number }).seconds * 1000).toISOString();
  const p = new Date(d as string);
  return isNaN(p.getTime()) ? '' : p.toISOString();
};

// ──────────────────────────────────────────────────────────────────────────

export {
  PERMISSION_LABELS,
  blankLead,
  blankStaffMember,
  SUB_STATUS_CFG,
  subStatusBadge,
  shortName,
  crmSourceLabels,
  crmInterestLabels,
  crmStatusLabels,
  crmStatusColors,
  ROLE_DEFAULT_PERMISSIONS,
  paymentTypeLabels,
  formatWaPhone,
  normBranchId,
  LEAD_STATUS_CFG,
  CertPricingTab,
  BranchAddForm,
  _normalizeAr,
  _normClientPhone,
  _normClientEmail,
  _normalizeClientDate,
  TAB_PERMISSION_MAP,
};

export type InstituteBranch = BranchEntry;
export type { SubStatus, CertPricingMap, BranchRoom, BranchEntry };
