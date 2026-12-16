import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from '../../../../../shared/ui/Modal';

import type { LeadItem, LeadStatus } from '../../../../types';
import { LEAD_STATUS_CFG } from './LeadSubcomponents';
import { toDialable } from '../../../../../shared/links/whatsappLink';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import LeadOutcomeButtons from './LeadOutcomeButtons';
import { announceCrmChanged } from '../../../../lib/crmChanged';
import { phoneShown, telHref } from '../../../../../shared/phoneDisplay';

/**
 * «متابعات السيلز» — the one follow-up drawer.
 *
 * There were two, opened from the leads tab and from the dashboard, and they
 * did not agree about whose follow-ups you see:
 *
 *   the leads tab   scoped on isSalesOnly, so a collection officer, support and
 *                   reception saw every rep's follow-ups
 *   the dashboard   scoped on isNonAdminStaff to the staff copy of the leads — the
 *                   server-scoped list — and returned an empty array when
 *                   currentStaff was null, which it was for ten roles of
 *                   sixteen until GET /api/admin/staff stopped being the only
 *                   way a screen could learn who it was talking to
 *
 * Neither scoped it in the browser any more: the drawer asks the server (GET /admin/leads/followups-panel), which
 * narrows by the same rule as every other lead route (leadScope). It used to filter the person's whole list of
 * leads — for an employee, every lead in their scope, downloaded at sign-in just so this drawer could count three
 * groups. The counts are the true ones; the rows are the first hundred of each group.
 */
type Props = {
  open: boolean;
  isSalesOnly: boolean;
  onClose: () => void;
  onShowOverdue: () => void;
  onShowToday: () => void;
};

/** GET /admin/leads/followups-panel */
type FollowupsPanel = {
  openTotal: number;
  overdueCount: number;
  todayCount: number;
  noFollowupCount: number;
  overdue: LeadItem[];
  today: LeadItem[];
  noFollowup: LeadItem[];
};

const NO_FOLLOWUPS: FollowupsPanel = { openTotal: 0, overdueCount: 0, todayCount: 0, noFollowupCount: 0, overdue: [], today: [], noFollowup: [] };

// Delegates to the shared rule — this used to build country code "2".
const formatWaPhone = (phone: string) => toDialable(phone);

// «زر تواصل جمب زر واتس اب … لما اضغط علي اسم العميل او الايقونه اللى جمب اسمه
// يفتح صفحه العميل» (8 Oct 2026). تواصل opens the pipeline card's one-tap
// outcomes — the call, the status and the next follow-up in one request.
function LeadNotificationRow({
  lead,
  badge,
  isSalesOnly,
  onOpenClient,
}: {
  lead: LeadItem;
  badge: ReactNode;
  isSalesOnly: boolean;
  onOpenClient: (lead: LeadItem) => void;
}) {
  const [contacting, setContacting] = useState(false);
  const [recorded, setRecorded] = useState(false);
  const daysSince = lead.nextFollowUpDate
    ? Math.floor((Date.now() - new Date(lead.nextFollowUpDate).getTime()) / 86_400_000)
    : null;

  return (
    <div className="p-3 rounded-xl border border-gray-100 hover:bg-gray-50 transition space-y-2">
    <div className="flex items-center gap-3">
      <button type="button" onClick={() => onOpenClient(lead)} title="فتح صفحة العميل"
        className="w-9 h-9 rounded-full bg-primary-100 text-primary-700 hover:bg-primary-200 flex items-center justify-center font-bold text-sm flex-shrink-0 transition">
        {lead.name.charAt(0)}
      </button>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-0.5 flex-wrap">
          <button type="button" onClick={() => onOpenClient(lead)} title="فتح صفحة العميل"
            className="font-bold text-gray-800 text-sm hover:text-primary-700 hover:underline text-right">{lead.name}</button>
          {badge}
          {lead.assignedSalesName && !isSalesOnly && (
            <span className="text-[10px] text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded-full">👤 {lead.assignedSalesName}</span>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-gray-500 flex-wrap">
          {lead.phone && <a href={telHref(lead.phone)} className="text-blue-600 hover:underline" dir="ltr">{phoneShown(lead.phone)}</a>}
          {lead.nextFollowUpDate && daysSince !== null && daysSince > 0 && (
            <span className="text-red-500 font-bold">متأخر {daysSince} يوم</span>
          )}
          {lead.lastContactNote && <span className="truncate max-w-[160px] text-gray-400 italic">{lead.lastContactNote}</span>}
        </div>
      </div>
      <div className="flex items-center gap-1 flex-shrink-0">
        {recorded && <span className="text-[10px] font-bold text-emerald-600">✓ اتسجل</span>}
        <button type="button" onClick={() => setContacting(open => !open)}
          className={`h-7 px-2.5 rounded-full text-[11px] font-bold border transition ${contacting ? 'bg-primary-600 text-white border-primary-600' : 'bg-white text-primary-700 border-primary-200 hover:bg-primary-50'}`}>
          تواصل
        </button>
        {lead.phone && (
          <a href={`https://wa.me/${formatWaPhone(lead.phone)}`} target="_blank" rel="noopener noreferrer"
            className="w-7 h-7 rounded-full bg-green-500 hover:bg-green-600 text-white text-xs font-bold flex items-center justify-center">W</a>
        )}
      </div>
    </div>
      {contacting && (
        <LeadOutcomeButtons lead={lead} onRecorded={() => { setRecorded(true); setContacting(false); announceCrmChanged(); }} />
      )}
    </div>
  );
}

export function LeadSalesNotificationsPanel({
  open,
  isSalesOnly,
  onClose,
  onShowOverdue,
  onShowToday,
}: Props) {
  const navigate = useNavigate();
  const [panel, setPanel] = useState<FollowupsPanel | null>(null);
  const [failed, setFailed] = useState(false);
  // Asked for each time the drawer opens, so it shows what is left after a contact made in the meantime.
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setFailed(false);
    mysqlAdmin.adminGet<FollowupsPanel>('/admin/leads/followups-panel').then(
      answer => { if (alive) setPanel(answer); },
      () => { if (alive) setFailed(true); },
    );
    return () => { alive = false; };
  }, [open]);
  if (!open) return null;
  const openClient = (lead: LeadItem) => {
    onClose();
    navigate(`/client/${lead.clientCode || lead.id}`);
  };

  const { overdue, today: todayLeads, noFollowup } = panel ?? NO_FOLLOWUPS;
  const { openTotal, overdueCount, todayCount, noFollowupCount } = panel ?? NO_FOLLOWUPS;

  return (
    <Modal
      open
      onClose={onClose}
      title="🔔 متابعات السيلز"
      subtitle={`${isSalesOnly ? 'عندك' : 'عند السيلز'} ${openTotal} عميل مفتوح — المطلوب منهم دلوقتي ${overdueCount + todayCount + noFollowupCount}`}
      align="drawer"
      bodyClassName="p-0"
    >

        <div className="grid grid-cols-3 gap-0 border-b border-gray-100">
          {[
            { label: 'متأخرة', val: overdueCount, color: overdueCount > 0 ? 'text-red-600 bg-red-50' : 'text-gray-400 bg-gray-50' },
            { label: 'اليوم', val: todayCount, color: todayCount > 0 ? 'text-amber-600 bg-amber-50' : 'text-gray-400 bg-gray-50' },
            { label: 'بدون موعد', val: noFollowupCount, color: noFollowupCount > 0 ? 'text-violet-600 bg-violet-50' : 'text-gray-400 bg-gray-50' },
          ].map(c => (
            <div key={c.label} className={`${c.color} py-3 text-center`}>
              <div className="text-2xl font-extrabold">{c.val}</div>
              <div className="text-[11px] font-medium opacity-80">{c.label}</div>
            </div>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {overdue.length > 0 && (
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className="text-xs font-bold text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full">⚠️ متأخرة ({overdueCount})</span>
              </div>
              <div className="space-y-2">
                {overdue.map(lead => (
                  <LeadNotificationRow key={lead.id} lead={lead} isSalesOnly={isSalesOnly} onOpenClient={openClient} badge={
                    <span className="text-[10px] font-bold bg-red-100 text-red-700 px-1.5 py-0.5 rounded-full">
                      📅 {lead.nextFollowUpDate}
                    </span>
                  } />
                ))}
              </div>
            </div>
          )}

          {todayLeads.length > 0 && (
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className="text-xs font-bold text-amber-600 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">📅 متابعات اليوم ({todayCount})</span>
              </div>
              <div className="space-y-2">
                {todayLeads.map(lead => (
                  <LeadNotificationRow key={lead.id} lead={lead} isSalesOnly={isSalesOnly} onOpenClient={openClient} badge={
                    <span className="text-[10px] font-bold bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full">اليوم</span>
                  } />
                ))}
              </div>
            </div>
          )}

          {noFollowup.length > 0 && (
            <div>
              <div className="flex items-center gap-2 mb-2">
                <span className="text-xs font-bold text-violet-600 bg-violet-50 border border-violet-200 px-2 py-0.5 rounded-full">🕐 بدون موعد متابعة ({noFollowupCount})</span>
              </div>
              <div className="space-y-2">
                {noFollowup.slice(0, 20).map(lead => (
                  <LeadNotificationRow key={lead.id} lead={lead} isSalesOnly={isSalesOnly} onOpenClient={openClient} badge={
                    <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                      lead.status === 'interested' ? 'bg-emerald-100 text-emerald-700'
                        : lead.status === 'contacted' ? 'bg-amber-100 text-amber-700'
                        : 'bg-blue-100 text-blue-700'
                    }`}>
                      {LEAD_STATUS_CFG[lead.status as LeadStatus]?.label || lead.status}
                    </span>
                  } />
                ))}
                {noFollowupCount > 20 && (
                  <p className="text-xs text-gray-400 text-center pt-1">+{noFollowupCount - 20} عميل آخر</p>
                )}
              </div>
            </div>
          )}

          {failed && !panel && (
            <p className="text-center py-20 text-sm font-bold text-red-600">تعذّر تحميل المتابعات — أغلق وافتح تاني.</p>
          )}

          {!failed && !panel && (
            <p className="text-center py-20 text-sm font-bold text-gray-400">جاري التحميل…</p>
          )}

          {panel && overdueCount === 0 && todayCount === 0 && noFollowupCount === 0 && (
            <div className="text-center py-20">
              <div className="text-5xl mb-3">✅</div>
              <p className="text-gray-500 font-bold">مفيش متابعة متأخرة ولا النهارده</p>
              <p className="text-gray-400 text-sm mt-1">{openTotal > 0 ? `باقي ${openTotal} عميل مفتوح ميعاد متابعتهم لسه جاي` : 'مفيش عملاء مفتوحين دلوقتي'}</p>
            </div>
          )}
        </div>

        <div className="border-t border-gray-200 px-5 py-4 bg-gray-50 space-y-2">
          <div className="flex gap-2">
            <button
              onClick={onShowOverdue}
              disabled={overdueCount === 0}
              className="flex-1 py-2 bg-red-500 hover:bg-red-600 text-white text-sm font-bold rounded-xl disabled:opacity-40 transition"
            >عرض المتأخرة في الجدول</button>
            <button
              onClick={onShowToday}
              disabled={todayCount === 0}
              className="flex-1 py-2 bg-amber-500 hover:bg-amber-600 text-white text-sm font-bold rounded-xl disabled:opacity-40 transition"
            >عرض اليوم</button>
          </div>
        </div>
    </Modal>
  );
}
