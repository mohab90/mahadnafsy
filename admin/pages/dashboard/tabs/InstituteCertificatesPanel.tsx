import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, RefreshCw, Ruler, Search } from 'lucide-react';
import { cairoDateOnly } from '../../../../shared/cairoDate';
import Pager from './management/Pager';
import { branchLabels } from '../../unified-client/constants';
import { exportToExcel } from '../../../lib/exportUtils';
import { SelectionExportBar, useRowPicker } from './SelectionExportBar';
import { CertificateEditModal } from './CertificateEditModal';
import { FormLayoutModal } from './FormLayoutModal';
import { AddInstituteCertificateModal } from './AddInstituteCertificateModal';
import { InstituteCertificateRow } from './institute-certificates/InstituteCertificateRow';
import { EXPORT_COLUMNS, STAGES, exportRow, type Row, type Stage } from './institute-certificates/instituteCertificateRules';
import { useInstituteCertificates } from './institute-certificates/useInstituteCertificates';
import { ShippingDialog } from './cert-requests/ShippingDialog';

// «تاب في صفحه الشهادات اسمه شهادات المعهد ودا بيكون اتوماتك ومجاني لاي عميل خلص
// فلوسه او 90 % من فلوسه … نقدر نطلع منها نسخه pdf ونعملها شير للعميل او نعملها
// طباعه وبردو يمشي في خطوات اتشحنت او في الفرع … لو العميل عمل تحميل للشهاده pdf
// من الموقع يظهر» (8 Oct 2026). The certificates themselves are issued by the
// server every hour (api/lib/instituteCertificates.js); this follows each one.
type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

export default function InstituteCertificatesPanel({ notify }: { notify: NotifyFn }) {
  const navigate = useNavigate();
  const data = useInstituteCertificates(notify);
  const { rows, loading, syncing, busy, counts, branches, page, setPage, paging, filters } = data;
  const { query, setQuery, stage, setStage, branch, setBranch, downloaded, setDownloaded, printed, setPrinted } = filters;
  const [editing, setEditing] = useState<Row | null>(null);
  const [layoutOpen, setLayoutOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [shipping, setShipping] = useState<Row | null>(null);

  const shown = rows;
  const picker = useRowPicker(shown);
  const downloadExcel = async () => {
    const chosen = picker.chosen.length ? picker.chosen : shown;
    if (!chosen.length) { notify('error', 'مفيش شهادات للتنزيل.'); return; }
    await exportToExcel(chosen.map(exportRow), EXPORT_COLUMNS, { filename: `institute-certificates-${cairoDateOnly()}`, title: 'شهادات معهد الأونلاين' });
    notify('success', `تم تنزيل ${chosen.length} شهادة في ملف Excel${picker.chosen.length ? ' (المحدد فقط)' : ' (كل المعروض)'}.`);
  };
  const selectCls = 'rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs font-bold text-gray-700';

  return (
    <div className="space-y-3" dir="rtl">
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        شهادة المعهد مجانية وبتطلع لوحدها لأي عميل دفع 90% أو أكتر من الكورس (كل ساعة، أو من «تحديث القائمة»). نفس الشهادة اللي العميل بيشوفها ويحمّلها من حسابه على الموقع.
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={query} onChange={event => setQuery(event.target.value)} placeholder="ابحث بالاسم أو التليفون أو الكود أو الكورس"
            className="w-full rounded-lg border border-gray-200 bg-white py-1.5 pr-9 pl-3 text-xs outline-none focus:ring-2 focus:ring-amber-200" />
        </div>
        <select value={stage} onChange={event => setStage(event.target.value)} className={selectCls} aria-label="الحالة">
          <option value="">كل الحالات ({counts.all || 0})</option>
          {(Object.keys(STAGES) as Stage[]).map(key => <option key={key} value={key}>{STAGES[key].label} ({counts[key] || 0})</option>)}
        </select>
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
        <select value={branch} onChange={event => setBranch(event.target.value)} className={selectCls} aria-label="الفرع">
          <option value="">كل الفروع</option>
          {branches.map(key => <option key={key} value={key}>{branchLabels[key] || key}</option>)}
        </select>
        <button onClick={() => void data.sync()} disabled={syncing} className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50">
          <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} /> تحديث القائمة
        </button>
        <button onClick={() => setAdding(true)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700">
          <Plus size={12} /> إضافة شهادة
        </button>
        <button onClick={() => setLayoutOpen(true)} className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100">
          <Ruler size={12} /> مقاسات النموذج
        </button>
      </div>

      <SelectionExportBar picker={picker} shown={shown.length} onDownload={downloadExcel} notify={notify} />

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
              {shown.slice(0, 1000).map(row => (
                <InstituteCertificateRow key={row.id} row={row} selected={picker.isSelected(row.id)} busy={busy === row.id}
                  onToggle={() => picker.toggle(row.id)} onMove={next => void data.move(row, next)} onShip={() => setShipping(row)} onPrinted={mode => void data.markPrinted(row, mode)}
                  onEdit={() => setEditing(row)} onOpenClient={() => navigate(`/client/${row.clientCode || row.subscriberId}`)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} pages={paging.pages} total={paging.total} onPage={setPage} />
      {layoutOpen && <FormLayoutModal sampleCode={rows.find(row => !row.missing?.length)?.code} notify={notify} onClose={() => setLayoutOpen(false)} />}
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
