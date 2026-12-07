import React from 'react';
import { Modal } from '../../../shared/ui/Modal';
import { Search } from 'lucide-react';
import type { NavigateFunction } from 'react-router-dom';
import type { LeadItem, SubscriberItem } from '../../types';
import type { PaymentDraft } from '../../components/PaymentModal';
import { createClientPaymentDraft } from '../../lib/clientActionDrafts';
import { currencyForBranch } from '../../lib/branchCurrency';
import { realCourseIds } from './tabs/leads/leadCourseLabel';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { fetchClientsByIds } from './useClientsByIds';
import { normalizeLeads } from '../../context/site-data-hooks/crmRows';
import { useTuckOnScroll } from '../../hooks/useTuckOnScroll';
import { ClientLookupList, type LookupRow } from './ClientLookupResults';
import { QUICK_BOOKING_EVENT, type QuickBookingPreset } from '../../lib/quickBookingEvent';

type DashboardQuickBookingProps = {
  open: boolean;
  search: string;
  leads: LeadItem[];
  subscribers: SubscriberItem[];
  setOpen: (open: boolean) => void;
  setSearch: (value: string) => void;
  setLeadPayRow: (lead: LeadItem) => void;
  setLeadPayDraft: React.Dispatch<React.SetStateAction<PaymentDraft>>;
  setSubPayRow: (subscriber: SubscriberItem) => void;
  setSubPayDraft: React.Dispatch<React.SetStateAction<PaymentDraft>>;
  navigate: NavigateFunction;
};

export function DashboardQuickBooking({
  open,
  search,
  leads,
  subscribers,
  setOpen,
  setSearch,
  setLeadPayRow,
  setLeadPayDraft,
  setSubPayRow,
  setSubPayDraft,
  navigate,
}: DashboardQuickBookingProps) {
  const [preset, setPreset] = React.useState<QuickBookingPreset | null>(null);
  const close = () => { setOpen(false); setPreset(null); };
  const tuck = useTuckOnScroll();
  React.useEffect(() => {
    const onOpen = (event: Event) => {
      setPreset((event as CustomEvent<QuickBookingPreset>).detail || null);
      setSearch('');
      setOpen(true);
    };
    window.addEventListener(QUICK_BOOKING_EVENT, onOpen);
    return () => window.removeEventListener(QUICK_BOOKING_EVENT, onOpen);
  }, [setOpen, setSearch]);

  return (
    <>
      {/* A small round button with only the magnifier («خلي زر البحث أصغر وفقط علامه البحث»). */}
      {!open && (
        <button
          onClick={() => {
            setOpen(true);
            setSearch('');
          }}
          aria-label="بحث في كل العملاء"
          className={`fixed bottom-4 left-4 z-40 flex h-10 w-10 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg transition hover:bg-emerald-700 active:scale-95 md:bottom-6 md:left-6 ${tuck}`}
          title="بحث في كل العملاء — وحجز جديد / تسجيل دفعة"
        >
          <Search size={17} />
        </button>
      )}

      {open && (
        <QuickBookingModal
          preset={preset}
          search={search}
          leads={leads}
          subscribers={subscribers}
          onClose={close}
          setSearch={setSearch}
          setLeadPayRow={setLeadPayRow}
          setLeadPayDraft={setLeadPayDraft}
          setSubPayRow={setSubPayRow}
          setSubPayDraft={setSubPayDraft}
          navigate={navigate}
        />
      )}
    </>
  );
}

function QuickBookingModal({
  preset,
  search,
  leads,
  subscribers,
  onClose,
  setSearch,
  setLeadPayRow,
  setLeadPayDraft,
  setSubPayRow,
  setSubPayDraft,
  navigate,
}: Omit<DashboardQuickBookingProps, 'open' | 'setOpen'> & { onClose: () => void; preset: QuickBookingPreset | null }) {
  // A book or a carnet: its own item with its own price, not the client's course (PaymentModal's isItem).
  const asItem = <T extends PaymentDraft>(draft: T): T => (preset ? { ...draft, paymentType: preset.paymentType, bookingType: 'new_booking', courseId: '' } : draft);
  // «بحث»: one list for everyone in the system, from the second letter, whoever owns them
  // (ClientLookupList). «حجز / دفع» books in place, the person read from the server; one the server does not
  // answer for opens their file on the payment screen (?pay=now).
  const q = search.trim();
  const ownLead = new Map(leads.map(lead => [lead.id, lead]));
  const ownSubscriber = new Map(subscribers.map(subscriber => [subscriber.id, subscriber]));

  const openFile = (row: LookupRow) => { onClose(); navigate(`/client/${row.clientCode || row.id}`); };
  // The person is read from the server by id when the session does not hold them (no list of clients or leads is downloaded for this window).
  const pay = async (row: LookupRow) => {
    const lead = row.kind === 'lead'
      ? ownLead.get(row.id) ?? normalizeLeads(await mysqlAdmin.listLeadsByIds([row.id]).catch(() => []))[0]
      : undefined;
    const subscriber = row.kind === 'subscriber'
      ? ownSubscriber.get(row.id) ?? (await fetchClientsByIds([row.id]).catch(() => []))[0]
      : undefined;
    if (lead) {
      onClose();
      setLeadPayRow(lead);
      setLeadPayDraft(asItem(createClientPaymentDraft({
        courseId: realCourseIds(lead.interestedCourseIds)[0] || lead.enrolledCourseId || '',
        currency: currencyForBranch(lead.branch),
        branch: lead.branch || '',
        email: lead.email || '',
      })));
    } else if (subscriber) {
      onClose();
      setSubPayRow(subscriber);
      setSubPayDraft(createClientPaymentDraft({
        currency: currencyForBranch(subscriber.branch),
        courseId: subscriber.enrolledCourseIds?.[0] || '',
      }));
      setSubPayDraft((previous) => asItem({ ...previous, bookingType: (subscriber.enrolledCourseIds || []).length > 0 ? 'installment' : 'new_booking' }));
    } else {
      onClose();
      navigate(`/client/${row.clientCode || row.id}?pay=now`);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={preset ? `حجز ودفع ${preset.title}` : 'بحث'}
      subtitle={preset ? `اختار العميل، وبعدها سجّل ${preset.title} ودفعته. الشحن بيتسجل من «طلبات إضافية» بعد كده` : 'كل العملاء — بالاسم أو رقم الهاتف أو الكود'}
      icon={<div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center"><Search size={20} className="text-emerald-600" /></div>}
      size="lg"
      align="sheet"
    >
      <div className="px-6 pt-5 pb-3">
        <div className="relative">
          <Search size={18} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-emerald-500" />
          <input
            autoFocus
            type="text"
            placeholder="اسم العميل / رقم الهاتف / الإيميل..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="w-full border border-gray-200 rounded-xl px-4 py-3 pr-10 text-base focus:outline-none focus:ring-2 focus:ring-emerald-300"
          />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
          <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-amber-800">ليد</span>
          <span className="rounded-full border border-blue-300 bg-blue-100 px-2 py-0.5 text-blue-800">مشترك أونلاين</span>
          <span className="rounded-full border border-violet-300 bg-violet-100 px-2 py-0.5 text-violet-800">مشترك الدقي</span>
        </div>
      </div>

      <div className="px-4 pb-5 max-h-[26rem] overflow-y-auto">
        <ClientLookupList query={q} onPay={pay} onOpen={openFile} />
      </div>
    </Modal>
  );
}
