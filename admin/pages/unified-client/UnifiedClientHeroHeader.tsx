import {
  ArrowRight,
  CalendarCheck2,
  CalendarDays,
  CheckCircle,
  Copy,
  Edit2,
  Mail,
  MessageSquare,
  Phone,
  Shield,
  Home,
  Trash2,
} from 'lucide-react';

import type { BranchType, LeadItem, SubscriberItem } from '../../types';
import { branchLabels, clientStanding, normBranchKey, statusLabels } from './constants';
import { toDialable } from '../../../shared/links/whatsappLink';
import { useCanDelete } from '../../hooks/useCanDelete';
import { rejectedPaymentOf, rejectedPaymentTitle } from '../../lib/rejectedPayment';
import SiteAccountBadge from '../../components/SiteAccountBadge';
import { leadStatusLabel } from '../../../shared/leadStatuses';

type Props = {
  lead?: LeadItem;
  subscriber?: SubscriberItem;
  linkedSub?: SubscriberItem;
  isSub: boolean;
  clientName: string;
  clientPhone: string;
  clientEmail: string;
  clientCode: string;
  clientBranch?: BranchType;
  codeCopied: boolean;
  allCommsCount: number;
  heroPaidEGP: number;
  settlementLabel: string;
  heroCourseCount: number;
  lastCommDate: string | null;
  canManageCourseAccess: boolean;
  isAdmin: boolean;
  onDashboard: () => void;
  onList: () => void;
  onCopyClientLink: () => void;
  onConvertLead: () => void;
  onOpenLinkedSubscriber: () => void;
  onAddCommunication: () => void;
  onOpenInstallmentPlan: () => void;
  onOpenAccess: () => void;
  /** A Dokki client is seated in a round where an online client is given access (5 Dec 2026): set when the client is Dokki's and the viewer runs the Dokki desk. */
  onSeat?: () => void;
  onEdit: () => void;
  onToggleSubscriberStatus: () => void;
  onDeleteClient: () => void;
};

export function UnifiedClientHeroHeader({
  lead,
  subscriber,
  linkedSub,
  isSub,
  clientName,
  clientPhone,
  clientEmail,
  clientCode,
  clientBranch,
  codeCopied,
  allCommsCount,
  heroPaidEGP,
  settlementLabel,
  heroCourseCount,
  lastCommDate,
  canManageCourseAccess,
  isAdmin,
  onDashboard,
  onList,
  onCopyClientLink,
  onConvertLead,
  onOpenLinkedSubscriber,
  onAddCommunication,
  onOpenInstallmentPlan,
  onOpenAccess,
  onSeat,
  onEdit,
  onToggleSubscriberStatus,
  onDeleteClient,
}: Props) {
  // The owner's list, not the role — hooks/useCanDelete.ts (12 Oct 2026).
  const canDelete = useCanDelete();
  return (
    <div className="bg-gradient-to-br from-slate-800 via-slate-750 to-slate-900 text-white shadow-xl">
      <div className="max-w-7xl mx-auto px-4 pt-4 pb-5">
        <div className="flex items-center gap-2 text-slate-400 text-xs mb-4 flex-wrap">
          <button onClick={onDashboard} className="hover:text-white flex items-center gap-1 transition-colors" title="الرجوع للصفحة اللي كنت فيها">
            <ArrowRight size={13} /> رجوع
          </button>
          <span className="text-slate-600">/</span>
          <button onClick={onList} className="hover:text-white transition-colors">
            {isSub ? 'المشتركون' : 'العملاء المحتملون'}
          </button>
          <span className="text-slate-600">/</span>
          <span className="text-slate-200 font-semibold">{clientName}</span>
          <button
            onClick={onCopyClientLink}
            className="flex items-center gap-1 px-2 py-0.5 bg-slate-700 text-slate-300 border border-slate-600 rounded-full text-[10px] font-mono hover:bg-slate-600 transition-colors"
          >
            <Copy size={8} /> {clientCode.slice(0, 12)}
            {codeCopied && <span className="text-green-400 font-bold mr-1">✓</span>}
          </button>
        </div>

        <div className="flex items-start gap-4 mb-5">
          <div className={`w-16 h-16 rounded-2xl flex items-center justify-center font-black text-3xl shadow-lg flex-shrink-0 ${isSub ? 'bg-gradient-to-br from-emerald-400 to-emerald-600' : 'bg-gradient-to-br from-blue-400 to-blue-600'}`}>
            {clientName.charAt(0)}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-2xl font-extrabold text-white leading-tight">{clientName}</h1>
              {isSub ? (
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${clientStanding(subscriber!).active ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/20 text-amber-300 border-amber-500/30'}`}>
                  {`● ${clientStanding(subscriber!).label}`}
                </span>
              ) : lead && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border bg-slate-600/50 text-slate-300 border-slate-500/30">
                  {statusLabels[lead.status] || leadStatusLabel(lead.status)}
                </span>
              )}
              {(() => {
                const rejected = isSub ? rejectedPaymentOf(subscriber) : null;
                return rejected && (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border bg-red-500/20 text-red-300 border-red-500/40" title={rejectedPaymentTitle(rejected)}>
                    ❌ دفعته اترفضت
                  </span>
                );
              })()}
              {/* «حالة الحساب» on the site and «ابعت رابط تفعيل» (9 Dec 2026), as the online clients' table shows it. */}
              {isSub && subscriber && <SiteAccountBadge key={subscriber.id} subscriberId={subscriber.id} status={subscriber.siteAccount} />}
              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-medium border ${isSub ? 'bg-emerald-900/40 text-emerald-300 border-emerald-700/30' : 'bg-blue-900/40 text-blue-300 border-blue-700/30'}`}>
                {isSub ? 'مشترك' : 'عميل محتمل'}
              </span>
              {/* A file is not a paying client: no course and no confirmed money is said (9 Dec 2026 report, item 43). */}
              {isSub && subscriber && heroCourseCount === 0 && heroPaidEGP === 0 && !(subscriber.paymentHistory || []).some(p => !p.status || p.status === 'paid') && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border bg-amber-500/20 text-amber-200 border-amber-500/40">
                  {(subscriber.paymentHistory || []).some(p => p.status === 'pending') ? 'دفعته مستنية مراجعة' : 'مفيش دفعة مؤكدة'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 mt-1.5 flex-wrap text-slate-400 text-xs">
              {clientPhone && <span className="flex items-center gap-1"><Phone size={11} /> {clientPhone}</span>}
              {clientEmail && <span className="flex items-center gap-1 truncate max-w-[200px]"><Mail size={11} /> {clientEmail}</span>}
              {clientBranch && <span className="flex items-center gap-1">📍 {branchLabels[normBranchKey(clientBranch)] || clientBranch}</span>}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
          <div className="bg-white/10 backdrop-blur-sm rounded-xl px-3 py-2.5 border border-white/10">
            <p className="text-2xl font-extrabold text-white">{allCommsCount}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">رسالة / تواصل</p>
          </div>
          <div className="bg-white/10 backdrop-blur-sm rounded-xl px-3 py-2.5 border border-white/10">
            <p className="text-2xl font-extrabold text-emerald-300">{heroPaidEGP > 0 ? heroPaidEGP.toLocaleString('ar-EG-u-nu-latn') : '—'}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">{settlementLabel} مدفوع</p>
          </div>
          <div className="bg-white/10 backdrop-blur-sm rounded-xl px-3 py-2.5 border border-white/10">
            <p className="text-2xl font-extrabold text-blue-300">{heroCourseCount}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">كورس مسجّل</p>
          </div>
          <div className="bg-white/10 backdrop-blur-sm rounded-xl px-3 py-2.5 border border-white/10">
            <p className="text-sm font-extrabold text-slate-200 truncate">{lastCommDate ?? 'لا يوجد'}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">آخر تواصل</p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* WhatsApp only. The tel: button was removed by request — the desk
              contacts clients on WhatsApp, and a dead dial link on a desktop
              browser was doing nothing useful beside it. */}
          {clientPhone && (
            <a href={`https://wa.me/${toDialable(clientPhone)}`} target="_blank" rel="noopener noreferrer"
              className="px-4 py-2 bg-green-500 hover:bg-green-400 text-white rounded-xl text-sm font-bold flex items-center gap-1.5 transition-colors shadow-sm">
              <MessageSquare size={14} /> واتس أب
            </a>
          )}
          {lead && lead.status !== 'converted' ? (
            <button onClick={onConvertLead}
              className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-white rounded-xl text-sm font-bold flex items-center gap-1.5 transition-colors shadow-sm">
              <CalendarCheck2 size={14} /> حجز
            </button>
          ) : lead && lead.status === 'converted' && linkedSub ? (
            <button onClick={onOpenLinkedSubscriber}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-sm font-bold flex items-center gap-1.5 transition-colors">
              <CheckCircle size={14} /> ملف المشترك
            </button>
          ) : null}
          <button onClick={onAddCommunication}
            className="px-3 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-sm font-bold flex items-center gap-1.5 transition-colors shadow-sm">
            <Phone size={14} /> تواصل
          </button>
          {isSub && (
            <button onClick={onOpenInstallmentPlan}
              className="px-3 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-sm font-bold flex items-center gap-1.5 transition-colors shadow-sm">
              <CalendarDays size={14} /> أقساط
            </button>
          )}
          {onSeat ? (
            <button onClick={onSeat}
              className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-sm font-bold flex items-center gap-1.5 transition-colors border border-indigo-500/30 shadow-sm">
              <Home size={14} /> تسكين
            </button>
          ) : canManageCourseAccess && isSub && (
            <button onClick={onOpenAccess}
              className="px-3 py-2 bg-violet-600 hover:bg-violet-500 text-white rounded-xl text-sm font-bold flex items-center gap-1.5 transition-colors border border-violet-500/30 shadow-sm">
              <Shield size={14} /> صلاحية
            </button>
          )}
          <button onClick={onEdit}
            className="px-3 py-2 bg-white/15 hover:bg-white/25 text-white border border-white/20 rounded-xl text-sm font-medium flex items-center gap-1.5 transition-colors">
            <Edit2 size={14} /> تعديل
          </button>
          {isSub && isAdmin && (
            <button
              onClick={onToggleSubscriberStatus}
              className="px-3 py-2 bg-amber-600/80 hover:bg-amber-500 text-white rounded-xl text-sm font-medium transition-colors border border-amber-500/30">
              {clientStanding(subscriber!).active ? 'إيقاف' : 'تفعيل'}
            </button>
          )}
          {isAdmin && canDelete && (
            <button
              onClick={onDeleteClient}
              className="px-3 py-2 bg-red-600/80 hover:bg-red-500 text-white rounded-xl text-sm font-medium flex items-center gap-1.5 transition-colors border border-red-500/30">
              <Trash2 size={14} /> حذف
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
