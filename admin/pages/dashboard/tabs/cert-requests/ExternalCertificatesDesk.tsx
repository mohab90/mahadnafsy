// «الشهادات الخارجية» (29 Nov 2026, the owner): one screen, seven tabs — «طلبات جديدة»، «شهادات المخزن»، «الشحن»، «شهادات مُسلّمة»، «مرتجع»، «شهادات قديمة»، «الكل» —
// all in one design. A certificate is in the tab of its status and moves with the buttons on its row (each press kept with who and when). The warehouse sheet's
// certificates («دولي 26»، «محلي 26») are in the same tabs, under the requests. «تواصل» and «دفع» open here, in a window over the list.
import { useCallback, useEffect, useState } from 'react';
import { CreditCard, Loader2, PackageSearch, RefreshCw, ShieldCheck, Star, Truck } from 'lucide-react';
import type { Course } from '../../../../types';
import { cairoDateOnly } from '../../../../../shared/cairoDate';
import { Modal } from '../../../../../shared/ui/Modal';
import { exportToExcel } from '../../../../lib/exportUtils';
import { useCertificateCatalog } from '../../../../lib/certificateCatalog';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { useRememberedState } from '../../../../lib/rememberedState';
import { whatsAppBubbleMounted } from '../../../../lib/whatsappBubbleBus';
import { ClientContactDialog } from '../../../unified-client/ClientContactLog';
import Pager from '../management/Pager';
import { CertDataModal } from '../CertDataModal';
import { CertificatePriceAudit } from '../CertificatePriceAudit';
import { SelectionExportBar, useRowPicker } from '../SelectionExportBar';
import { BulkMoveBar } from './BulkMoveBar';
import { CertEditModal } from './CertEditModal';
import { CertRequestCard } from './CertRequestCard';
import { CertRequestFilters } from './CertRequestFilters';
import { hasAddress, ShippingDialog } from './ShippingDialog';
import ShippingSheetPanel from './ShippingSheetPanel';
import { LinkClientDialog, SheetCertCard, type SheetCert } from './SheetCertCard';
import { useCertRequests } from './useCertRequests';
import {
  CERT_EXPORT_COLUMNS, CERT_TABS, certificateExportRow, hasActiveFilters, MOVE_BUTTONS, STATUS_META, UNPAID, statusFiltersOf, tabOf, type CertRow, type CertStatus, type CertTab,
} from './certRequestModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type Props = {
  notify: NotifyFn; courses: Course[]; canManage: boolean; canDelete: boolean;
  certSearch: string; setCertSearch: (v: string) => void;
  certTypeFilter: string; setCertTypeFilter: (v: string) => void;
  certStatusFilter: string; setCertStatusFilter: (v: string) => void;
};
type TabCounts = { counts: Record<CertTab, number>; sheetCounts: Record<CertTab, number>; wanted?: number };
type SheetPage = { rows: SheetCert[]; total: number; page: number; pages: number };
type Shipping = { kind: 'request'; row: CertRow } | { kind: 'sheet'; row: SheetCert };
type Person = { id: string; name: string };
/** The moves a certificate makes only with its data complete (api/lib/certificateData.js). */
const NEEDS_DATA: CertStatus[] = ['in_progress', 'in_warehouse', 'shipped'];
const SHEET_KINDS = [['all', 'الاتنين'], ['INTERNATIONAL', 'دولي فقط'], ['LOCAL', 'محلي فقط']] as const;

export default function ExternalCertificatesDesk(props: Props) {
  const { notify, courses, canManage, canDelete, certSearch, setCertSearch, certTypeFilter, setCertTypeFilter, certStatusFilter, setCertStatusFilter } = props;
  const [tab, setTab] = useRememberedState<CertTab>('certs.tab', 'new');
  const current = tabOf(tab);
  const [tabCounts, setTabCounts] = useState<TabCounts | null>(null);
  const loadCounts = useCallback(async () => {
    try { setTabCounts(await mysqlAdmin.adminGet<TabCounts>('/admin/certificate-requests/tab-counts')); } catch { /* the tabs show no number */ }
  }, []);
  useEffect(() => { void loadCounts(); }, [loadCounts]);

  // «ويقدر المخزن يعمل فلتر بالمطلوب عشان يجيبه»: both lists of the warehouse tab, only those marked as wanted.
  const [wantedOnly, setWantedOnly] = useRememberedState('certs.wanted', false);
  const wanted = wantedOnly && current.key === 'warehouse';
  const [completing, setCompleting] = useState<CertRow | null>(null);
  const desk = useCertRequests({ notify, tab: current.key, wanted, onMoved: () => void loadCounts(), certSearch, certTypeFilter, certStatusFilter });
  const { rows, loading, busyId, page, setPage, paging, load, editing, setEditing } = desk;
  const certCatalog = useCertificateCatalog();
  const picker = useRowPicker(rows);
  const [addressing, setAddressing] = useState<Shipping | null>(null);

  // The sheet's certificates of this tab, under the requests.
  const [sheet, setSheet] = useState<SheetPage | null>(null);
  const [sheetPage, setSheetPage] = useState(1);
  // 28 Nov 2026, the owner: «زر اظهر دولي فقط او محلي فقط او الاتنين».
  const [sheetKind, setSheetKind] = useRememberedState<'all' | 'INTERNATIONAL' | 'LOCAL'>('certs.sheetKind', 'all');
  const [sheetBusy, setSheetBusy] = useState('');
  const [searchText, setSearchText] = useState(certSearch.trim());
  useEffect(() => { const timer = setTimeout(() => setSearchText(certSearch.trim()), 300); return () => clearTimeout(timer); }, [certSearch]);
  useEffect(() => { setSheetPage(1); }, [tab, searchText, sheetKind, wanted]);
  const loadSheet = useCallback(async () => {
    if (current.sheet === null) { setSheet(null); return; }
    const params = new URLSearchParams({ page: String(sheetPage) });
    if (current.sheet.length) params.set('statuses', current.sheet.join(','));
    if (searchText) params.set('q', searchText);
    if (sheetKind !== 'all') params.set('sheet', sheetKind);
    if (wanted) params.set('wanted', '1');
    try { setSheet(await mysqlAdmin.adminGet<SheetPage>(`/admin/warehouse-certificates?${params}`)); } catch { setSheet(null); }
  }, [current.sheet, sheetPage, searchText, sheetKind, wanted]);
  useEffect(() => { void loadSheet(); }, [loadSheet]);
  const sheetPicker = useRowPicker(sheet?.rows || []);

  const [shipping, setShipping] = useState<Shipping | null>(null);
  const [contact, setContact] = useState<{ person: Person; type: 'call' | 'whatsapp' } | null>(null);
  const [paying, setPaying] = useState<CertRow | null>(null);
  const [linking, setLinking] = useState<SheetCert | null>(null);
  const [auditOpen, setAuditOpen] = useState(false);
  const [companySheet, setCompanySheet] = useState(false);

  const refreshAll = () => { void load(); void loadSheet(); void loadCounts(); };
  // The address is on the certificate: it ships today, with nothing asked — today, not the day of an earlier shipment that came back.
  const knownShipping = (row: { shippingAddress?: string | null; governorate?: string | null }) => ({ address: String(row.shippingAddress), governorate: String(row.governorate), date: cairoDateOnly() });
  const moveRequest = (row: CertRow, status: CertStatus) => {
    // Incomplete: said, and the dialog that completes it opens (the server holds the same line).
    if (NEEDS_DATA.includes(status) && row.missing?.length) { notify('error', `العميل «${row.subscriberName}» ناقص بيانات: ${row.missing.join('، ')} — كمّلها الأول`); setCompleting(row); return; }
    if (status === 'shipped' && !hasAddress(row)) setShipping({ kind: 'request', row }); else void desk.changeStatus(row, status, status === 'shipped' ? knownShipping(row) : undefined);
  };
  const moveSheet = async (row: SheetCert, status: CertStatus, data?: { address: string; governorate: string; date: string }) => {
    if (status === 'shipped' && !data && !hasAddress(row)) { setShipping({ kind: 'sheet', row }); return false; }
    setSheetBusy(row.id);
    try {
      await mysqlAdmin.adminPatch(`/admin/warehouse-certificates/${encodeURIComponent(row.id)}/status`, { status, ...(data ? { shipping: data } : status === 'shipped' ? { shipping: knownShipping(row) } : {}) });
      notify('success', `${row.client?.name || row.clientName}: ${STATUS_META[status].label}`);
      await loadSheet(); void loadCounts();
      return true;
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر تحديث حالة الشهادة'); return false; }
    finally { setSheetBusy(''); }
  };
  const setWanted = async (kind: 'certificate-requests' | 'warehouse-certificates', row: { id: string; wanted?: boolean }) => {
    setSheetBusy(row.id);
    try {
      await mysqlAdmin.adminPatch(`/admin/${kind}/${encodeURIComponent(row.id)}/wanted`, { wanted: !row.wanted });
      notify('success', row.wanted ? 'اتلغى طلبها' : 'اتعلّمت مطلوبة للشحن');
      await (kind === 'certificate-requests' ? load() : loadSheet()); void loadCounts();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر الحفظ'); }
    finally { setSheetBusy(''); }
  };
  // «احددهم كلهم مع بعض في الجهة او احركهم للمخزن او لشركة الشحن»: the same calls the single buttons make; shipping takes the address each one holds.
  const bulkMoves = MOVE_BUTTONS.map(button => ({ stage: button.status, label: button.label }));
  const requestBlocked = (row: CertRow, status: CertStatus) => {
    if (row.status === status) return `هي أصلاً «${STATUS_META[status].label}»`;
    if (UNPAID.includes(row.status)) return 'رسوم الشهادة لسه ما اتدفعتش كاملة';
    const missing = [...(NEEDS_DATA.includes(status) ? row.missing || [] : []), ...(status === 'shipped' && !hasAddress(row) ? ['العنوان والمحافظة'] : [])];
    return missing.length ? `العميل «${row.subscriberName}» ناقص بيانات: ${missing.join('، ')}` : '';
  };
  // «واتساب» opens the chat drawer when there is one; else the chat opens in WhatsApp and the contact log opens here to note it.
  const whatsApp = (person: Person) => { if (!whatsAppBubbleMounted()) setContact({ person, type: 'whatsapp' }); };

  const filterTypes = [...certCatalog.types, ...Object.keys(desk.typeCounts)
    .filter(key => key && !certCatalog.types.some(type => type.key.toLowerCase() === key))
    .map(key => ({ key, label: certCatalog.label(key) }))];
  const downloadExcel = async () => {
    const chosen = picker.chosen.length ? picker.chosen : rows;
    if (!chosen.length) { notify('error', 'مفيش شهادات للتنزيل.'); return; }
    await exportToExcel(chosen.map(row => certificateExportRow(row, certCatalog.label(row.type, row.customName))), CERT_EXPORT_COLUMNS,
      { filename: `certificates-${cairoDateOnly()}`, title: 'الشهادات' });
    notify('success', `تم تنزيل ${chosen.length} شهادة في ملف Excel${picker.chosen.length ? ' (المحدد فقط)' : ' (كل المعروض)'}.`);
  };
  const downloadSheet = async () => {
    const chosen = sheetPicker.chosen.length ? sheetPicker.chosen : sheet?.rows || [];
    await exportToExcel(chosen.map(row => ({
      client: row.client?.name || row.clientName, code: row.client?.clientCode || '', phone: row.client?.phone || row.phone, type: row.certificateType, course: row.course,
      sheet: row.sheet === 'INTERNATIONAL' ? 'دولي 26' : 'محلي 26', status: STATUS_META[row.status]?.label || row.status, governorate: row.governorate, address: row.shippingAddress || row.address,
    })), [
      { header: 'اسم العميل', key: 'client', width: 28 }, { header: 'كود العميل', key: 'code', width: 12 }, { header: 'التليفون', key: 'phone', width: 16 },
      { header: 'نوع الشهادة', key: 'type', width: 20 }, { header: 'الكورس', key: 'course', width: 26 }, { header: 'الشيت', key: 'sheet', width: 10 },
      { header: 'الحالة', key: 'status', width: 14 }, { header: 'المحافظة', key: 'governorate', width: 14 }, { header: 'العنوان', key: 'address', width: 40 },
    ], { filename: `warehouse-certificates-${cairoDateOnly()}`, title: 'شهادات المخزن' });
    notify('success', `تم تنزيل ${chosen.length} شهادة في ملف Excel${sheetPicker.chosen.length ? ' (المحدد فقط)' : ' (كل المعروض)'}.`);
  };
  const saveAddress = async (data: { address: string; governorate: string }) => {
    if (!addressing) return;
    setSheetBusy(addressing.row.id);
    try {
      const path = addressing.kind === 'request' ? 'certificate-requests' : 'warehouse-certificates';
      await mysqlAdmin.adminPatch(`/admin/${path}/${encodeURIComponent(addressing.row.id)}/address`, { address: data.address, governorate: data.governorate });
      notify('success', 'اتسجل العنوان والمحافظة');
      setAddressing(null);
      void load(); void loadSheet();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر حفظ العنوان'); }
    finally { setSheetBusy(''); }
  };
  const shippableOf = (item: Shipping) => (item.kind === 'request' ? item.row
    : { subscriberName: item.row.client?.name || item.row.clientName, shippingAddress: item.row.shippingAddress || item.row.address, governorate: item.row.governorate, shippedAt: item.row.shippedAt });
  const countOfTab = (key: CertTab) => (tabCounts ? (tabCounts.counts[key] || 0) + (tabCounts.sheetCounts[key] || 0) : null);
  const parties = [...new Set(rows.flatMap(row => String(row.collectionParty || '').split('، ')).filter(Boolean))];
  const filtered = hasActiveFilters({ search: certSearch, type: certTypeFilter, status: certStatusFilter, branch: desk.branchFilter, owner: desk.ownerFilter }) || Boolean(desk.doneFilter);

  const wantedButton = (
    <button type="button" aria-pressed={wantedOnly} onClick={() => setWantedOnly(!wantedOnly)} data-testid="wanted-filter"
      className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold ${wantedOnly ? 'bg-red-600 text-white' : 'border border-red-200 text-red-700 hover:bg-red-50'}`}>
      <PackageSearch size={12} /> المطلوب للشحن{tabCounts?.wanted != null ? ` (${tabCounts.wanted.toLocaleString('ar-EG-u-nu-latn')})` : ''}
    </button>
  );
  return (
    <div className="space-y-4" data-testid="external-certificates">
      <div className="flex flex-wrap gap-1 rounded-2xl bg-gray-50 p-1" role="tablist" aria-label="الشهادات الخارجية" data-testid="external-cert-tabs">
        {CERT_TABS.map(item => {
          const count = countOfTab(item.key);
          return (
            <button key={item.key} type="button" role="tab" aria-selected={tab === item.key} onClick={() => setTab(item.key)}
              className={`whitespace-nowrap rounded-xl px-3 py-1.5 text-xs font-bold transition ${tab === item.key ? 'bg-white text-amber-700 shadow-sm ring-1 ring-amber-200' : 'text-gray-600 hover:bg-white/70'}`}>
              {item.label}{count != null && <span className="mr-1 rounded-full bg-gray-200 px-1.5 text-[10px] text-gray-700">{count.toLocaleString('ar-EG-u-nu-latn')}</span>}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 font-bold text-gray-900"><Star size={18} className="text-amber-500" /> {current.label}</h3>
        <div className="flex items-center gap-2">
          <span className="text-sm text-gray-500">{desk.loaded ? `${paging.total.toLocaleString('ar-EG-u-nu-latn')} طلب` : 'جاري التحميل…'}</span>
          {tab === 'shipping' && (
            <button type="button" onClick={() => setCompanySheet(open => !open)} aria-pressed={companySheet}
              className="flex items-center gap-1 rounded-lg border border-cyan-200 bg-cyan-50 px-2.5 py-1 text-xs font-bold text-cyan-800 hover:bg-cyan-100"><Truck size={12} /> شيت شركة الشحن</button>
          )}
          {canManage && (
            <button onClick={() => setAuditOpen(true)} title="مقارنة السعر والمدفوع بالدفعات وقايمة الأسعار"
              className="flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-100"><ShieldCheck size={12} /> مراجعة الأسعار</button>
          )}
          <button onClick={refreshAll} disabled={loading}
            className="flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-50">
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} تحديث
          </button>
        </div>
      </div>
      {tab === 'shipping' && companySheet && <div className="rounded-2xl border border-cyan-100 p-3"><ShippingSheetPanel notify={notify} /></div>}

      <CertRequestFilters
        search={certSearch} onSearch={setCertSearch}
        type={certTypeFilter} onType={setCertTypeFilter} types={filterTypes} typeCounts={desk.typeCounts}
        status={certStatusFilter} onStatus={setCertStatusFilter} everything={desk.everything} countOf={desk.countOf} statusFilters={statusFiltersOf(current.key)}
        branch={desk.branchFilter} onBranch={desk.setBranchFilter} branches={desk.branches}
        owner={desk.ownerFilter} onOwner={desk.setOwnerFilter} owners={desk.owners}
        onClear={() => { setCertSearch(''); setCertTypeFilter('all'); setCertStatusFilter('all'); desk.clearFilters(); }}>
        {/* 19 Nov 2026: who finished paying — counted by the server over every request; in the filters' own row (29 Nov). */}
        {([['fee', 'خلص فلوس الشهادة', desk.finished.fee], ['both', 'خلص الشهادة والكورس', desk.finished.both]] as const).map(([key, label, count]) => (
          <button key={key} type="button" onClick={() => desk.setDoneFilter(desk.doneFilter === key ? '' : key)} aria-pressed={desk.doneFilter === key}
            className={`rounded-lg border whitespace-nowrap px-2 py-1.5 text-[11px] font-bold transition ${desk.doneFilter === key ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'}`}>
            ✓ {label} ({count.toLocaleString('ar-EG-u-nu-latn')})
          </button>
        ))}
      </CertRequestFilters>

      {/* «الفلتر يكون زر»: stands by itself when the sheet's own buttons are not shown */}
      {current.key === 'warehouse' && !(sheet && (sheet.total > 0 || sheetKind !== 'all')) && wantedButton}

      <SelectionExportBar picker={picker} shown={rows.length} onDownload={downloadExcel} notify={notify} />
      <BulkMoveBar picker={picker} moves={bulkMoves} nameOf={row => row.subscriberName} blocked={requestBlocked} notify={notify} onDone={refreshAll}
        move={(row, status) => mysqlAdmin.updateCertificateRequest(row.id, status, undefined, status === 'shipped' ? knownShipping(row) : undefined)} />

      {loading && !rows.length ? (
        <div className="py-16 text-center text-gray-400"><Loader2 size={20} className="mx-auto animate-spin" /></div>
      ) : rows.length === 0 ? (sheet && sheet.total > 0 ? null :
        <div className="py-10 text-center text-gray-400">
          <Star size={30} className="mx-auto mb-2 text-gray-200" />
          <p>{filtered ? 'لا توجد نتائج مطابقة للفلتر' : 'مفيش طلبات في التاب ده'}</p>
        </div>
      ) : (
        <div className="space-y-2">
          <label className="flex items-center gap-2 px-1 text-[11px] font-bold text-gray-500">
            <input type="checkbox" checked={picker.allSelected} onChange={picker.toggleAll} aria-label="تحديد كل الشهادات المعروضة" /> تحديد كل المعروض
          </label>
          {rows.map((row, index) => (
            <CertRequestCard key={row.id} row={row} follows={Boolean(row.subscriberId) && rows[index - 1]?.subscriberId === row.subscriberId} onAddress={() => setAddressing({ kind: 'request', row })} typeLabel={certCatalog.label(row.type, row.customName)}
              chosen={picker.isSelected(row.id)} onToggle={() => picker.toggle(row.id)} busy={busyId === row.id || sheetBusy === row.id} onWanted={() => void setWanted('certificate-requests', row)}
              canManage={canManage} canDelete={canDelete} onMove={status => moveRequest(row, status)}
              onComplete={() => setCompleting(row)} onEdit={() => desk.startEdit(row)} onRemove={() => void desk.remove(row)}
              onContact={() => row.subscriberId && setContact({ person: { id: row.subscriberId, name: row.subscriberName }, type: 'call' })}
              onWhatsApp={() => row.subscriberId && whatsApp({ id: row.subscriberId, name: row.subscriberName })}
              onPay={() => setPaying(row)} />
          ))}
          <Pager page={page} pages={paging.pages} total={paging.total} onPage={setPage} />
        </div>
      )}

      {sheet && (sheet.total > 0 || sheetKind !== 'all') && (
        <section className="space-y-2" data-testid="sheet-certificates">
          <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
            <h4 className="flex items-center gap-2 text-sm font-extrabold text-gray-700">
              من شيت المخزن <span className="rounded-full bg-gray-100 px-2 text-[11px] text-gray-600">{sheet.total.toLocaleString('ar-EG-u-nu-latn')}</span>
            </h4>
            <div className="flex gap-1" role="group" aria-label="الشيت" data-testid="sheet-kind-toggle">
              {SHEET_KINDS.map(([key, label]) => (
                <button key={key} type="button" aria-pressed={sheetKind === key} onClick={() => setSheetKind(key)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${sheetKind === key ? 'bg-amber-500 text-white' : 'border border-gray-200 text-gray-600 hover:bg-gray-50'}`}>{label}</button>
              ))}
              {current.key === 'warehouse' && wantedButton}
            </div>
          </div>
          <SelectionExportBar picker={sheetPicker} shown={sheet.rows.length} onDownload={downloadSheet} notify={notify} />
          <BulkMoveBar picker={sheetPicker} moves={bulkMoves} nameOf={row => row.client?.name || row.clientName} notify={notify} onDone={refreshAll}
            blocked={(row, status) => (row.status === status ? `هي أصلاً «${STATUS_META[status].label}»` : status === 'shipped' && !hasAddress(row) ? `العميل «${row.client?.name || row.clientName}» ناقص بيانات: العنوان والمحافظة` : '')}
            move={(row, status) => mysqlAdmin.adminPatch(`/admin/warehouse-certificates/${encodeURIComponent(row.id)}/status`, { status, ...(status === 'shipped' ? { shipping: knownShipping(row) } : {}) })} />
          {sheet.rows.map((row, index) => (
            <SheetCertCard key={row.id} row={row} follows={Boolean(row.client) && sheet.rows[index - 1]?.client?.id === row.client?.id}
              chosen={sheetPicker.isSelected(row.id)} onToggle={() => sheetPicker.toggle(row.id)} onAddress={() => setAddressing({ kind: 'sheet', row })} onWanted={() => void setWanted('warehouse-certificates', row)} busy={sheetBusy === row.id} onMove={status => void moveSheet(row, status)} onLink={() => setLinking(row)}
              onContact={() => row.client && setContact({ person: { id: row.client.id, name: row.client.name }, type: 'call' })}
              onWhatsApp={() => row.client && whatsApp({ id: row.client.id, name: row.client.name })} />
          ))}
          <Pager page={sheet.page} pages={sheet.pages} total={sheet.total} onPage={setSheetPage} />
        </section>
      )}

      {addressing && <ShippingDialog addressOnly row={shippableOf(addressing)} saving={sheetBusy === addressing.row.id} onClose={() => setAddressing(null)} onSave={data => void saveAddress(data)} />}
      {shipping && (
        <ShippingDialog
          row={shippableOf(shipping)}
          saving={shipping.kind === 'request' ? busyId === shipping.row.id : sheetBusy === shipping.row.id} onClose={() => setShipping(null)}
          onSave={async data => {
            const done = shipping.kind === 'request' ? await desk.changeStatus(shipping.row, 'shipped', data) : await moveSheet(shipping.row, 'shipped', data);
            if (done) setShipping(null);
          }} />
      )}
      {contact && (
        <ClientContactDialog subscriber={contact.person} initialType={contact.type} notify={notify} onClose={() => setContact(null)}
          onSaved={() => { void load(); void loadSheet(); }} />
      )}
      {paying && <PayWindow row={paying} onClose={() => { setPaying(null); refreshAll(); }} />}
      {linking && <LinkClientDialog row={linking} notify={notify} onClose={() => setLinking(null)} onLinked={() => { setLinking(null); void loadSheet(); }} />}
      {auditOpen && <CertificatePriceAudit notify={notify} onClose={() => setAuditOpen(false)} onFixed={() => void load()} />}
      {completing && <CertDataModal row={completing} notify={notify} onClose={() => setCompleting(null)} onSaved={() => { setCompleting(null); void load(); }} />}
      {editing && (
        <CertEditModal row={editing.row} draft={editing.draft} onDraft={draft => setEditing({ row: editing.row, draft })}
          onClose={() => setEditing(null)} onSave={() => void desk.saveEdit()} saving={busyId === editing.row.id}
          types={certCatalog.types} courses={courses} parties={parties} />
      )}
    </div>
  );
}

/**
 * «لما اضغط دفع … يفتح بوب اب في نفس الصفحه»: the client's payment screen for this certificate, opened over the list — the same screen the client's page opens
 * (?pay=cert:<request>), so the payment is recorded exactly as it is there. Closing it reads the list again.
 */
function PayWindow({ row, onClose }: { row: CertRow; onClose: () => void }) {
  const base = (import.meta.env.VITE_ROUTER_BASENAME || '/').replace(/\/$/, '');
  const src = `${base}/client/${encodeURIComponent(row.clientCode || row.subscriberId || '')}?pay=cert:${encodeURIComponent(row.id)}&embed=1`;
  return (
    <Modal open onClose={onClose} size="full" tone="emerald" icon={<CreditCard size={16} />} title={`دفع شهادة — ${row.subscriberName}`} subtitle="سجّل الدفعة واقفل الشباك؛ القايمة بتتحدث لوحدها">
      <iframe title="دفع الشهادة" src={src} className="h-[75vh] w-full rounded-xl border border-gray-200" data-testid="cert-pay-window" />
    </Modal>
  );
}
