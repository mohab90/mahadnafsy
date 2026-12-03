import { useState } from 'react';
import type { Course } from '../../../types';
import ExtraRequestsPanel from './ExtraRequestsPanel';
import InstituteCertificatesPanel from './InstituteCertificatesPanel';
import DokkiCertificateRequestsPanel from './DokkiCertificateRequestsPanel';
import { useSiteData } from '../../../context/SiteDataContext';
import { useCanDelete } from '../../../hooks/useCanDelete';
import { useRememberedState } from '../../../lib/rememberedState';
import { canManageCertificates } from './cert-requests/certRequestModel';
import ExternalCertificatesDesk from './cert-requests/ExternalCertificatesDesk';
import ShippingSheetPanel from './cert-requests/ShippingSheetPanel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

interface Props {
  notify: NotifyFn;
  courses: Course[];
  certSearch: string;
  setCertSearch: (v: string) => void;
  certTypeFilter: string;
  setCertTypeFilter: (v: string) => void;
  certStatusFilter: string;
  setCertStatusFilter: (v: string) => void;
  /** The pricing panel, passed in as an element so this screen stays unaware of
   *  how prices are stored — it only decides where the panel sits. Only the
   *  people who can save prices are given one. */
  pricing?: React.ReactNode;
  initialTab?: 'requests' | 'pricing';
}

// 29 Nov 2026, the owner: the certificates section is «الشهادات الخارجية» (its seven tabs inside: طلبات جديدة، شهادات المخزن، الشحن، مُسلّمة، مرتجع، قديمة، الكل),
// «شهادات المعهد» (الكل، أونلاين، الدقي), «طلبات إضافية» and the prices. [key, the label, the full name on hover].
type InnerTab = 'external' | 'institute' | 'extras' | 'shipping' | 'pricing';
const INNER_TABS = [
  ['external', 'الشهادات الخارجية', undefined], ['institute', 'شهادات المعهد', undefined], ['extras', 'طلبات إضافية', undefined],
  ['shipping', 'الشحن', 'الشحن: كل الشهادات والكارنيهات والكتب والدولي، بالدفعات وشركات الشحن'], ['pricing', 'الأسعار', 'الأسعار: شهادات وكارنيهات وكتب'],
] as const;
// 3 Dec 2026, the owner: «اعملي تاب فوق جمب الاسعار اسمها الشحن تجمع فيها كل شغل الشحن» — the one shipping sheet (ShippingSheetPanel), the same one the external desk opens.
// The keys of the tabs before 29 Nov 2026, so a remembered key or a link lands on the tab that holds it now.
const MOVED: Record<string, InnerTab> = { requests: 'external', old: 'external', warehouse_sheet: 'external', dokki: 'institute' };

/** The tab a link or a remembered key opens: a tab that moved opens the one that holds it now; pricing for someone who cannot see it, and anything else, opens the first. */
export function startingTab(wanted: string | undefined, canSeePricing: boolean): InnerTab {
  const key = (wanted && MOVED[wanted]) || wanted;
  const known = INNER_TABS.some(([tab]) => tab === key) && (key !== 'pricing' || canSeePricing);
  return known ? key as InnerTab : 'external';
}

type InstituteScope = 'all' | 'online' | 'dokki' | 'shipped' | 'delivered' | 'returned';
const INSTITUTE_TABS: Array<[InstituteScope, string]> = [['all', 'الكل'], ['online', 'أونلاين'], ['dokki', 'الدقي'], ['shipped', 'الشحن'], ['delivered', 'شهادات مُسلّمة'], ['returned', 'مرتجع']];
const STAGE_OF = { shipped: 'SHIPPED', delivered: 'DELIVERED', returned: 'RETURNED' } as const;

/** The certificates section of the dashboard. */
export default function CertRequestsTab({
  notify, courses, certSearch, setCertSearch, certTypeFilter, setCertTypeFilter,
  certStatusFilter, setCertStatusFilter, pricing, initialTab = 'requests',
}: Props) {
  const { isAdmin, currentStaff } = useSiteData();
  const canManage = canManageCertificates(isAdmin, currentStaff?.role);
  // Editing a certificate stays the managers'; deleting one is the owner's list's (12 Oct 2026).
  const canDelete = useCanDelete();
  const [innerTab, setInnerTab] = useState<InnerTab>(() => startingTab(initialTab, Boolean(pricing)));
  const [institute, setInstitute] = useRememberedState<InstituteScope>('certs.instituteScope', 'all');

  return (
    <article className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm space-y-4">
      {/* 24 Nov 2026, the owner: the desk's tabs on ONE line at desktop width — small, never broken inside a label; on a phone they wrap into rows. */}
      <div className="flex flex-wrap lg:flex-nowrap gap-1 border-b border-gray-200 pb-2 -mt-1" data-testid="cert-desk-tabs">
        {INNER_TABS.filter(([key]) => key !== 'pricing' || pricing).map(([key, label, full]) => (
          <button key={key} onClick={() => setInnerTab(key)} title={full}
            className={`shrink-0 whitespace-nowrap px-2.5 py-1.5 rounded-lg text-xs font-bold transition ${innerTab === key ? 'bg-amber-500 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>
            {label}
          </button>
        ))}
      </div>

      {innerTab === 'external' ? (
        <ExternalCertificatesDesk notify={notify} courses={courses} canManage={canManage} canDelete={canDelete}
          certSearch={certSearch} setCertSearch={setCertSearch} certTypeFilter={certTypeFilter} setCertTypeFilter={setCertTypeFilter}
          certStatusFilter={certStatusFilter} setCertStatusFilter={setCertStatusFilter} />
      ) : innerTab === 'institute' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1 rounded-2xl bg-gray-50 p-1" role="tablist" aria-label="شهادات المعهد" data-testid="institute-cert-tabs">
            {INSTITUTE_TABS.map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={institute === key} onClick={() => setInstitute(key)}
                className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition ${institute === key ? 'bg-white text-amber-700 shadow-sm ring-1 ring-amber-200' : 'text-gray-600 hover:bg-white/70'}`}>{label}</button>
            ))}
          </div>
          {/* 25 Nov 2026: the Dokki clients' certificates round by round, and the branch's requests to move step by step under them. */}
          {institute === 'dokki'
            ? <div className="space-y-6"><InstituteCertificatesPanel notify={notify} scope="dokki" /><DokkiCertificateRequestsPanel notify={notify} mode="service" /></div>
            : institute === 'all' || institute === 'online' ? <InstituteCertificatesPanel key={institute} notify={notify} scope={institute} />
              : <InstituteCertificatesPanel key={institute} notify={notify} scope="all" stage={STAGE_OF[institute]} />}
        </div>
      ) : innerTab === 'extras' ? <ExtraRequestsPanel notify={notify} /> : innerTab === 'shipping' ? <ShippingSheetPanel notify={notify} /> : pricing && innerTab === 'pricing' ? pricing : null}
    </article>
  );
}
