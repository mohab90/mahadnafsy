import Pager from './management/Pager';
import { useState } from 'react';
import { Loader2, RefreshCw, ShieldCheck, Star } from 'lucide-react';
import type { Course } from '../../../types';
import { cairoDateOnly } from '../../../../shared/cairoDate';
import { exportToExcel } from '../../../lib/exportUtils';
import { useCertificateCatalog } from '../../../lib/certificateCatalog';
import ExtraRequestsPanel from './ExtraRequestsPanel';
import InstituteCertificatesPanel from './InstituteCertificatesPanel';
import DokkiCertificateRequestsPanel from './DokkiCertificateRequestsPanel';
import { CertDataModal } from './CertDataModal';
import { CertificatePriceAudit } from './CertificatePriceAudit';
import { useSiteData } from '../../../context/SiteDataContext';
import { useCanDelete } from '../../../hooks/useCanDelete';
import { SelectionExportBar, useRowPicker } from './SelectionExportBar';
import { CERT_EXPORT_COLUMNS, CERT_REQUESTS_LIMIT, canManageCertificates, certificateExportRow, hasActiveFilters, type CertRow } from './cert-requests/certRequestModel';
import { useCertRequests } from './cert-requests/useCertRequests';
import { CertRequestFilters } from './cert-requests/CertRequestFilters';
import { CertRequestCard } from './cert-requests/CertRequestCard';
import { CertEditModal } from './cert-requests/CertEditModal';
import { ShippingDialog } from './cert-requests/ShippingDialog';
import ShippingSheetPanel from './cert-requests/ShippingSheetPanel';
import WarehouseSheetPanel from './cert-requests/WarehouseSheetPanel';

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

type InnerTab = 'requests' | 'old' | 'institute' | 'dokki' | 'extras' | 'shipping' | 'warehouse_sheet' | 'pricing';
// [key, the label on the tab, the full name on hover]: the pricing tab's long name moved to its hover so the row stays on one line.
const INNER_TABS = [
  ['requests', 'طلبات الشهادات الخارجية', undefined], ['institute', 'شهادات معهد الأونلاين', undefined], ['dokki', 'شهادات المعهد للدقي', undefined],
  ['extras', 'طلبات إضافية', undefined], ['shipping', 'شركة الشحن', undefined],
  // 28 Nov 2026, the owner: «تاب جديد اسمها شهادات المخزن» — the warehouse sheet («دولي 26», «محلي 26»), each certificate tied to its client.
  ['warehouse_sheet', 'شهادات المخزن', 'شهادات المخزن: دولي 26 ومحلي 26'], ['old', 'شهادات إضافية قديمة', undefined],
  ['pricing', 'الأسعار', 'الأسعار: شهادات وكارنيهات وكتب'],
] as const;

/** The tab a link or a remembered key opens: a tab that no longer exists, or pricing for someone who cannot see it, opens the first one. */
export function startingTab(wanted: string | undefined, canSeePricing: boolean): InnerTab {
  const known = INNER_TABS.some(([key]) => key === wanted) && (wanted !== 'pricing' || canSeePricing);
  return known ? wanted as InnerTab : 'requests';
}

/**
 * The certificates desk: every request with its client, branch, owner, money,
 * where it was paid and what the desk noted, moved step by step to the client —
 * «اتسلمت لشركة الشحن» then «العميل استلمها» or «حصل مرتجع».
 */
export default function CertRequestsTab({
  notify, courses, certSearch, setCertSearch, certTypeFilter, setCertTypeFilter,
  certStatusFilter, setCertStatusFilter, pricing, initialTab = 'requests',
}: Props) {
  const { isAdmin, currentStaff } = useSiteData();
  const canManage = canManageCertificates(isAdmin, currentStaff?.role);
  // Editing a certificate stays the managers'; deleting one is the owner's
  // list's: «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان» (12 Oct 2026).
  const canDelete = useCanDelete();
  const [innerTab, setInnerTab] = useState<InnerTab>(() => startingTab(initialTab, Boolean(pricing)));
  const certCatalog = useCertificateCatalog();
  const [completing, setCompleting] = useState<CertRow | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [shipping, setShipping] = useState<CertRow | null>(null);
  const desk = useCertRequests({ notify, innerTab, certSearch, certTypeFilter, certStatusFilter });
  const { rows, loading, busyId, page, setPage, paging, era, load, editing, setEditing } = desk;

  // The type filter offers the types on the price list and any other type a request of this era carries (a type taken off the list still has its requests).
  const filterTypes = [...certCatalog.types, ...Object.keys(desk.typeCounts)
    .filter(key => key && !certCatalog.types.some(type => type.key.toLowerCase() === key))
    .map(key => ({ key, label: certCatalog.label(key) }))];
  const picker = useRowPicker(rows);
  const downloadExcel = async () => {
    const chosen = picker.chosen.length ? picker.chosen : rows;
    if (!chosen.length) { notify('error', 'مفيش شهادات للتنزيل.'); return; }
    await exportToExcel(
      chosen.map(row => certificateExportRow(row, certCatalog.label(row.type, row.customName))),
      CERT_EXPORT_COLUMNS,
      { filename: `certificates-${cairoDateOnly()}`, title: 'الشهادات' },
    );
    notify('success', `تم تنزيل ${chosen.length} شهادة في ملف Excel${picker.chosen.length ? ' (المحدد فقط)' : ' (كل المعروض)'}.`);
  };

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

      {innerTab === 'shipping' ? <ShippingSheetPanel notify={notify} /> : innerTab === 'warehouse_sheet' ? <WarehouseSheetPanel notify={notify} /> : innerTab === 'institute' ? <InstituteCertificatesPanel notify={notify} /> : innerTab === 'dokki' ? (
        // 25 Nov 2026: the Dokki clients' certificates in the online list's design, round by round; the branch's requests to move step by step under it.
        <div className="space-y-6"><InstituteCertificatesPanel notify={notify} scope="dokki" /><DokkiCertificateRequestsPanel notify={notify} mode="service" /></div>
      ) : innerTab === 'extras' ? <ExtraRequestsPanel notify={notify} /> : pricing && innerTab === 'pricing' ? pricing : (<>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-bold text-gray-900 flex items-center gap-2">
            <Star size={18} className="text-amber-500" /> طلبات الشهادات
          </h3>
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-500">{paging.total} طلب{era === 'old' ? ' قديم (قبل 1 أكتوبر)' : ''}</span>
            {canManage && (
              <button onClick={() => setAuditOpen(true)} title="مقارنة السعر والمدفوع بالدفعات وقايمة الأسعار"
                className="flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-100">
                <ShieldCheck size={12} /> مراجعة الأسعار
              </button>
            )}
            <button onClick={() => void load()} disabled={loading}
              className="flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-50">
              {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} تحديث
            </button>
          </div>
        </div>

        <CertRequestFilters
          search={certSearch} onSearch={setCertSearch}
          type={certTypeFilter} onType={setCertTypeFilter} types={filterTypes} typeCounts={desk.typeCounts}
          status={certStatusFilter} onStatus={setCertStatusFilter} everything={desk.everything} countOf={desk.countOf}
          branch={desk.branchFilter} onBranch={desk.setBranchFilter} branches={desk.branches}
          owner={desk.ownerFilter} onOwner={desk.setOwnerFilter} owners={desk.owners}
          party={desk.partyFilter} onParty={desk.setPartyFilter} parties={desk.parties}
          onClear={() => { setCertSearch(''); setCertTypeFilter('all'); setCertStatusFilter('all'); desk.clearFilters(); }} />

        {/* 19 Nov 2026: who finished paying — counted by the server over every request. */}
        <div className="flex flex-wrap items-center gap-2">
          {/* 23 Nov 2026: «فلتر المخزن» — the certificates that are in the warehouse. */}
          <button type="button" onClick={() => setCertStatusFilter(certStatusFilter === 'in_warehouse' ? 'all' : 'in_warehouse')} aria-pressed={certStatusFilter === 'in_warehouse'} data-testid="warehouse-filter"
            className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${certStatusFilter === 'in_warehouse' ? 'border-slate-700 bg-slate-700 text-white' : 'border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100'}`}>
            فلتر المخزن ({desk.countOf(['in_warehouse']).toLocaleString('ar-EG-u-nu-latn')})
          </button>
          {([['fee', 'خلص فلوس الشهادة', desk.finished.fee], ['both', 'خلص الشهادة والكورس', desk.finished.both]] as const).map(([key, label, count]) => (
            <button key={key} type="button" onClick={() => desk.setDoneFilter(desk.doneFilter === key ? '' : key)} aria-pressed={desk.doneFilter === key}
              className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${desk.doneFilter === key ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'}`}>
              ✓ {label} ({count.toLocaleString('ar-EG-u-nu-latn')})
            </button>
          ))}
        </div>

        <SelectionExportBar picker={picker} shown={rows.length} onDownload={downloadExcel} notify={notify} />

        {rows.length >= CERT_REQUESTS_LIMIT && (
          <div role="alert" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            الشاشة بتعرض أحدث {CERT_REQUESTS_LIMIT.toLocaleString('ar-EG-u-nu-latn')} طلب بس — فيه طلبات أقدم مش ظاهرة هنا ولا في الأرقام والتصدير.
          </div>
        )}
        {loading && !rows.length ? (
          <div className="py-16 text-center text-gray-400"><Loader2 size={20} className="mx-auto animate-spin" /></div>
        ) : rows.length === 0 ? (
          <div className="py-16 text-center text-gray-400">
            <Star size={36} className="mx-auto mb-3 text-gray-200" />
            <p>{hasActiveFilters({ search: certSearch, type: certTypeFilter, status: certStatusFilter, branch: desk.branchFilter, owner: desk.ownerFilter, party: desk.partyFilter }) || desk.doneFilter ? 'لا توجد نتائج مطابقة للفلتر' : 'لا توجد طلبات شهادات بعد'}</p>
          </div>
        ) : (
          <div className="space-y-2">
            <label className="flex items-center gap-2 px-1 text-[11px] font-bold text-gray-500">
              <input type="checkbox" checked={picker.allSelected} onChange={picker.toggleAll} aria-label="تحديد كل الشهادات المعروضة" />
              تحديد كل المعروض
            </label>
            {rows.map(row => (
              <CertRequestCard key={row.id} row={row} typeLabel={certCatalog.label(row.type, row.customName)}
                chosen={picker.isSelected(row.id)} onToggle={() => picker.toggle(row.id)} busy={busyId === row.id}
                canManage={canManage} canDelete={canDelete}
                onStatus={status => void desk.changeStatus(row, status)}
                onWarehouse={() => void desk.changeStatus(row, 'in_warehouse')} onShip={() => setShipping(row)}
                onComplete={() => setCompleting(row)} onEdit={() => desk.startEdit(row)} onRemove={() => void desk.remove(row)} />
            ))}
            <Pager page={page} pages={paging.pages} total={paging.total} onPage={setPage} />
          </div>
        )}
      </>)}

      {shipping && (
        <ShippingDialog row={shipping} saving={busyId === shipping.id} onClose={() => setShipping(null)}
          onSave={async data => { if (await desk.changeStatus(shipping, 'shipped', data)) setShipping(null); }} />
      )}
      {auditOpen && <CertificatePriceAudit notify={notify} onClose={() => setAuditOpen(false)} onFixed={() => void load()} />}
      {completing && (
        <CertDataModal row={completing} notify={notify} onClose={() => setCompleting(null)}
          onSaved={() => { setCompleting(null); void load(); }} />
      )}
      {editing && (
        <CertEditModal row={editing.row} draft={editing.draft} onDraft={draft => setEditing({ row: editing.row, draft })}
          onClose={() => setEditing(null)} onSave={() => void desk.saveEdit()} saving={busyId === editing.row.id}
          types={certCatalog.types} courses={courses} parties={desk.parties} />
      )}
    </article>
  );
}
