import { Fragment, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Languages, Plus, Printer, RefreshCw, Ruler, Search } from 'lucide-react';
import { cairoDateOnly } from '../../../../shared/cairoDate';
import Pager from './management/Pager';
import { branchLabels } from '../../unified-client/constants';
import { exportToExcel } from '../../../lib/exportUtils';
import { SelectionExportBar, useRowPicker } from './SelectionExportBar';
import { CertificateEditModal } from './CertificateEditModal';
import { FormLayoutModal } from './FormLayoutModal';
import { AddInstituteCertificateModal } from './AddInstituteCertificateModal';
import { InstituteCertificateRow } from './institute-certificates/InstituteCertificateRow';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { BulkMoveBar } from './cert-requests/BulkMoveBar';
import { EXPORT_COLUMNS, STAGES, exportRow, isDokkiRow, movesOf, type Row, type Stage } from './institute-certificates/instituteCertificateRules';
import { useInstituteCertificates, type Scope } from './institute-certificates/useInstituteCertificates';
import { roundPrintUrl } from './daqqi/roundCertificatesModel';
import { hasAddress, ShippingDialog } from './cert-requests/ShippingDialog';

// «تاب في صفحه الشهادات اسمه شهادات المعهد ودا بيكون اتوماتك ومجاني لاي عميل خلص
// فلوسه او 90 % من فلوسه … نقدر نطلع منها نسخه pdf ونعملها شير للعميل او نعملها
// طباعه وبردو يمشي في خطوات اتشحنت او في الفرع … لو العميل عمل تحميل للشهاده pdf
// من الموقع يظهر» (8 Oct 2026). The certificates themselves are issued by the
// server every hour (api/lib/instituteCertificates.js); this follows each one.
// «شهادات المعهد للدقي» (25 Nov 2026, «محتاجها تظهر بنفس طريقه عرض شهادات معهد الاونلاين لكن كل مجموعه عملاء قبلهم رقم الروند بتاعتهم … زر الطباعه موجود
// مباشر»): the same list for the Dokki clients (scope 'dokki'), ordered round by round by the server, each round's clients under a header with its number, its
// course, how many and a print of the whole round; every row keeps its own print buttons.
type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

export default function InstituteCertificatesPanel({ notify, scope = 'online', stage: fixedStage = '' }: { notify: NotifyFn; scope?: Scope; /** A tab of one stage. */ stage?: Stage | '' }) {
  const navigate = useNavigate();
  const dokki = scope === 'dokki';
  const data = useInstituteCertificates(notify, scope, fixedStage);
  const { rows, loading, syncing, busy, counts, branches, rounds, page, setPage, paging, filters } = data;
  const { query, setQuery, stage, setStage, branch, setBranch, downloaded, setDownloaded, printed, setPrinted, round, setRound } = filters;
  const roundCount = new Map(rounds.map(item => [item.id, item.shown]));
  const [editing, setEditing] = useState<Row | null>(null);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [shipping, setShipping] = useState<Row | null>(null);
  const [addressing, setAddressing] = useState<Row | null>(null);
  // The address is on the certificate: it ships today, with nothing asked.
  const ship = (row: Row) => (hasAddress(row) ? void data.move(row, 'SHIPPED', { address: String(row.shippingAddress), governorate: String(row.governorate), date: cairoDateOnly() }) : setShipping(row));

  const shown = rows;
  const bulkMoves = ((dokki ? ['AT_BRANCH', 'DELIVERED'] : scope === 'all' ? ['SHIPPED', 'AT_BRANCH', 'DELIVERED', 'RETURNED'] : ['SHIPPED', 'DELIVERED', 'RETURNED']) as Stage[])
    .filter(key => key !== fixedStage).map(key => ({ stage: key, label: STAGES[key].label }));
  const picker = useRowPicker(shown);
  const downloadExcel = async () => {
    const chosen = picker.chosen.length ? picker.chosen : shown;
    if (!chosen.length) { notify('error', 'مفيش شهادات للتنزيل.'); return; }
    await exportToExcel(chosen.map(exportRow), EXPORT_COLUMNS, { filename: `${dokki ? 'dokki-' : ''}institute-certificates-${cairoDateOnly()}`, title: dokki ? 'شهادات المعهد للدقي' : 'شهادات معهد الأونلاين' });
    notify('success', `تم تنزيل ${chosen.length} شهادة في ملف Excel${picker.chosen.length ? ' (المحدد فقط)' : ' (كل المعروض)'}.`);
  };
  const selectCls = 'rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs font-bold text-gray-700';

  return (
    <div className="space-y-3" dir="rtl">
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        {dokki
          ? 'شهادات عملاء الدقي، كل روند لوحده تحت رقمه واسم الكورس. شهادة عميل الدقي بتطلع لما فرع الدقي يطلبها. زر الطباعة جنب كل عميل، وزر «طباعة الروند كله» جنب رقم الروند.'
          : 'شهادة المعهد مجانية وبتطلع لوحدها لأي عميل دفع 90% أو أكتر من الكورس (كل ساعة، أو من «تحديث القائمة»). نفس الشهادة اللي العميل بيشوفها ويحمّلها من حسابه على الموقع.'}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث بالاسم أو التليفون أو الكود أو الكورس"
            className="w-full rounded-lg border border-gray-200 bg-white py-1.5 pr-9 pl-3 text-xs outline-none focus:ring-2 focus:ring-amber-200" />
        </div>
        {!fixedStage && <select value={stage} onChange={event => setStage(event.target.value)} className={selectCls} aria-label="الحالة">
          <option value="">كل الحالات ({counts.all || 0})</option>
          {(Object.keys(STAGES) as Stage[]).map(key => <option key={key} value={key}>{STAGES[key].label} ({counts[key] || 0})</option>)}
        </select>}
        <select value={downloaded} onChange={event => setDownloaded(event.target.value)} className={selectCls} aria-label="التحميل">
          <option value="">التحميل من الموقع</option>
          <option value="yes">العميل حمّلها ({counts.downloaded || 0})</option>
          <option value="no">لسه محمّلهاش</option>
        </select>
        <select value={printed} onChange={event => setPrinted(event.target.value)} className={selectCls} aria-label="الطباعة">
          <option value="">الطباعة في المعهد</option>
          <option value="yes">اتطبعت ({counts.printed || 0})</option>
          <option value="no">لسه ما اتطبعتش</option>
        </select>
        {dokki ? (
          <select value={round} onChange={event => setRound(event.target.value)} className={`${selectCls} max-w-[260px]`} aria-label="الروند" data-testid="dokki-round-filter">
            <option value="">كل الرواندات ({counts.all || 0})</option>
            {rounds.map(item => (
              <option key={item.id} value={item.id}>{item.id === 'none' ? 'من غير روند' : `روند ${item.code}${item.courseTitle ? ` — ${item.courseTitle}` : ''}`} ({item.count})</option>
            ))}
          </select>
        ) : (
          <select value={branch} onChange={event => setBranch(event.target.value)} className={selectCls} aria-label="الفرع">
            <option value="">كل الفروع</option>
            {branches.map(key => <option key={key} value={key}>{branchLabels[key] || key}</option>)}
          </select>
        )}
        {/* The hourly sweep and the desk's own «add» are the online clients' way; a Dokki client's certificate comes from the branch's request. */}
        {!dokki && (
          <>
            <button onClick={() => void data.sync()} disabled={syncing} className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50">
              <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} /> تحديث القائمة
            </button>
            <button onClick={() => setAdding(true)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700">
              <Plus size={12} /> إضافة شهادة
            </button>
          </>
        )}
        {rows.some(row => !row.printed?.name) && (
          <button onClick={() => void data.autoNames()} disabled={data.naming} data-testid="auto-names"
            title="السيستم يترجم الاسم العربي لإنجليزي للعملاء اللي في الصفحة دي ومالهمش اسم إنجليزي — وعليه علامة «ترجمة تلقائية» لحد ما موظف يصححه"
            className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-bold text-violet-700 hover:bg-violet-100 disabled:opacity-50">
            <Languages size={12} /> ترجمة الأسماء الناقصة
          </button>
        )}
        <button onClick={() => setLayoutOpen(true)} className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100">
          <Ruler size={12} /> مقاسات النموذج
        </button>
      </div>

      <SelectionExportBar picker={picker} shown={shown.length} onDownload={downloadExcel} notify={notify} />
      {/* «يتعمل تحديد جماعي للشهادات سواء للفرع او للشحن» (30 Nov 2026) */}
      <BulkMoveBar picker={picker} moves={bulkMoves} nameOf={row => row.subscriberName} notify={notify} onDone={() => void data.load()}
        blocked={(row, next) => (row.status === next ? `هي أصلاً «${STAGES[next].label}»` : !movesOf(row).includes(next) ? (isDokkiRow(row) ? 'شهادة الدقي: في الفرع أو العميل استلم' : 'شهادة الأونلاين: في الشحن أو العميل استلم أو مرتجع')
          : next === 'SHIPPED' && !hasAddress(row) ? `العميل «${row.subscriberName}» ناقص بيانات: العنوان والمحافظة` : '')}
        move={(row, next) => mysqlAdmin.adminPatch(`/admin/institute-certificates/${encodeURIComponent(row.id)}/status`, { status: next, ...(next === 'SHIPPED' ? { shipping: { address: row.shippingAddress, governorate: row.governorate, date: cairoDateOnly() } } : {}) })} />

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-gray-200 bg-white py-14 text-center text-sm text-gray-400">
          {loading ? 'جاري التحميل…' : 'مفيش شهادات بالفلاتر دي.'}
        </div>
      ) : (
        // Five columns that fit the screen — the table used to be nine, wider than the page, and the
        // buttons at its far end were out of sight («بتظهر جزء منها … زر طباعة مش شغال»).
        <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
          <table className="w-full table-fixed text-xs">
            <colgroup>
              <col className="w-9" />
              <col className="w-[22%]" />
              <col />
              <col className="w-[17%]" />
              <col className="w-[200px]" />
            </colgroup>
            <thead className="bg-gray-50 text-gray-500">
              <tr>
                <th className="px-2 py-2 text-center">
                  <input type="checkbox" checked={picker.allSelected} onChange={picker.toggleAll} aria-label="تحديد كل الشهادات المعروضة" />
                </th>
                {['العميل', 'الشهادة (بالإنجليزي)', 'الحالة', 'إجراءات'].map(title => (
                  <th key={title} className={`px-2 py-2 font-bold ${title === 'إجراءات' ? 'text-center' : 'text-right'}`}>{title}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, 1000).map((row, index) => (
                <Fragment key={row.id}>
                  {dokki && (index === 0 || shown[index - 1].round?.id !== row.round?.id) && (
                    <tr className="border-t-2 border-amber-300 bg-amber-50" data-testid="dokki-round-header">
                      <td colSpan={5} className="px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-sm font-bold text-amber-900">
                            {row.round ? <>روند {row.round.code}{row.round.courseTitle ? <span className="font-normal text-amber-800"> — {row.round.courseTitle}</span> : null}</> : 'عملاء من غير روند دقي متسجّل'}
                            <span className="mr-2 rounded-full bg-white px-2 py-0.5 text-[11px] text-amber-800">{roundCount.get(row.round?.id || 'none') ?? ''} شهادة</span>
                          </div>
                          {row.round && (
                            <a href={roundPrintUrl(row.round.id)} target="_blank" rel="noreferrer" title="كل شهادات الروند اللي اتصدرت في ملف واحد، شهادة في كل صفحة"
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-900">
                              <Printer size={12} /> طباعة الروند كله
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                  <InstituteCertificateRow row={row} follows={index > 0 && shown[index - 1].subscriberId === row.subscriberId && (!dokki || shown[index - 1].round?.id === row.round?.id)} selected={picker.isSelected(row.id)} busy={busy === row.id}
                    onToggle={() => picker.toggle(row.id)} onMove={next => void data.move(row, next)} onShip={() => ship(row)} onAddress={() => setAddressing(row)} onPrinted={mode => void data.markPrinted(row, mode)}
                    onEdit={() => setEditing(row)} onOpenClient={() => navigate(`/client/${row.clientCode || row.subscriberId}`)} />
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} pages={paging.pages} total={paging.total} onPage={setPage} />
      {layoutOpen && <FormLayoutModal sampleCode={rows.find(row => !row.missing?.length)?.code} notify={notify} onClose={() => setLayoutOpen(false)} />}
      {addressing && (
        <ShippingDialog addressOnly row={addressing} saving={busy === addressing.id} onClose={() => setAddressing(null)}
          onSave={async kept => { if (await data.keepAddress(addressing, kept)) setAddressing(null); }} />
      )}
      {shipping && (
        <ShippingDialog row={shipping} saving={busy === shipping.id} onClose={() => setShipping(null)}
          onSave={async sent => { if (await data.move(shipping, 'SHIPPED', sent)) setShipping(null); }} />
      )}
      {adding && <AddInstituteCertificateModal notify={notify} onClose={() => setAdding(false)} onChanged={() => void data.load()} />}
      {editing && (
        <CertificateEditModal row={{ ...editing, courseTitle: editing.courseTitle }} notify={notify} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void data.load(); }} />
      )}
    </div>
  );
}
