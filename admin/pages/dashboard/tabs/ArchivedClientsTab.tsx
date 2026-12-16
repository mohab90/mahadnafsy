import { useCallback, useEffect, useState } from 'react';
import { Archive, RotateCcw, Search, AlertCircle, Trash2 } from 'lucide-react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { confirmDialog } from '../../../../shared/ui/confirmDialog';
import { promptDialog } from '../../../../shared/ui/promptDialog';
import { useSiteData } from '../../../context/SiteDataContext';
import { useCanDelete } from '../../../hooks/useCanDelete';
import { phoneShown } from '../../../../shared/phoneDisplay';

// Deleting a customer archives them — payments, orders and enrolments are all
// kept — and the screen says "تمت أرشفة العميل". But every list in the system
// filters archived rows out, so there was nowhere to see what had been archived
// and no way to undo it: a customer archived by mistake could only be recovered
// by editing the database. This is that missing screen.

type Notify = (type: 'success' | 'error' | 'info', text: string) => void;

type ArchivedClient = {
  id: string;
  client_code?: string;
  name?: string;
  email?: string;
  phone?: string;
  branch?: string;
  deleted_at?: string;
  created_at?: string;
  total_paid?: number;
  archived_by?: string | null;
};

const fmtDate = (value?: string) => (value ? String(value).slice(0, 10) : '—');

export default function ArchivedClientsTab({ notify }: { notify: Notify }) {
  const [rows, setRows] = useState<ArchivedClient[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  // «مسح نهائي بعد الارشفه صلاحيه للادمن فقط» (16 Dec 2026): an admin who is also on the delete list; the server asks both again.
  const { isAdmin } = useSiteData();
  const canDelete = useCanDelete();
  const canPurge = isAdmin && canDelete;

  const load = useCallback(async (q: string) => {
    setLoading(true);
    try {
      const data = await mysqlAdmin.adminGet<ArchivedClient[]>(
        `/admin/subscribers/archived${q ? `?q=${encodeURIComponent(q)}` : ''}`
      );
      setRows(Array.isArray(data) ? data : []);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تحميل أرشيف العملاء');
    } finally { setLoading(false); }
  }, [notify]);

  useEffect(() => { load(query); }, [load, query]);

  const restore = async (row: ArchivedClient) => {
    if (!await confirmDialog({
      title: 'استعادة العميل',
      message: [
        `${row.name || 'هذا العميل'} هيرجع لقائمة العملاء النشطين.`,
        'هيتعاد تفعيل حسابه ودخوله للموقع.',
      ].join('\n'),
      confirmLabel: 'استعادة',
      tone: 'normal',
    })) return;
    setBusy(row.id);
    try {
      const result = await mysqlAdmin.adminPost<{ ok: boolean; message?: string }>(
        `/admin/subscribers/${encodeURIComponent(row.id)}/restore`, {}
      );
      notify('success', result?.message || 'تمت استعادة العميل');
      await load(query);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر استعادة العميل');
    } finally { setBusy(''); }
  };

  const purge = async (row: ArchivedClient) => {
    const code = String(row.client_code || row.id);
    if (!await confirmDialog({
      title: 'مسح نهائي',
      message: [
        `${row.name || 'هذا العميل'} هيتمسح نهائيًا ومش هيرجع تاني.`,
        'اسمه وتليفونه وإيميله وكل بياناته بتتمسح، والفلوس اللي دفعها بتفضل في الخزن والتقارير من غير اسم.',
      ].join('\n'),
      confirmLabel: 'كمّل',
    })) return;
    const reason = await promptDialog({ title: 'سبب المسح النهائي', message: 'اكتب السبب — بيتسجل باسمك.', placeholder: 'مثلًا: عميل مكرر / بيانات تجربة', confirmLabel: 'التالي' });
    if (!reason || !reason.trim()) return;
    const confirm = await promptDialog({ title: 'تأكيد المسح النهائي', message: `اكتب كود العميل ${code} للتأكيد.`, placeholder: code, confirmLabel: 'امسح نهائيًا' });
    if (!confirm || !confirm.trim()) return;
    setBusy(row.id);
    try {
      const result = await mysqlAdmin.adminPost<{ ok: boolean; message?: string }>(
        `/admin/subscribers/${encodeURIComponent(row.id)}/purge`, { reason: reason.trim(), confirm: confirm.trim() }
      );
      notify('success', result?.message || 'اتمسح العميل نهائيًا');
      await load(query);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذّر المسح النهائي');
    } finally { setBusy(''); }
  };

  return (
    <div className="space-y-5" dir="rtl">
      <div className="rounded-2xl bg-gradient-to-l from-slate-700 to-slate-500 p-5 text-white">
        <h2 className="flex items-center gap-2 text-xl font-black"><Archive size={22} /> أرشيف العملاء</h2>
        <p className="mt-1 text-sm text-slate-200">
          العملاء الذين تم حذفهم. لم يُفقد شيء — المدفوعات والطلبات والاشتراكات محفوظة كما هي، ويمكن استعادة أي عميل بضغطة واحدة.
        </p>
      </div>

      <form
        onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); }}
        className="flex flex-wrap items-center gap-2"
      >
        <div className="relative flex-1 min-w-[220px]">
          <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="ابحث بالاسم أو الكود أو البريد أو الهاتف"
            className="w-full rounded-xl border border-gray-200 py-2 pr-9 pl-3 text-sm"
          />
        </div>
        <button type="submit" className="rounded-xl bg-slate-700 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800">بحث</button>
        {query && (
          <button type="button" onClick={() => { setSearch(''); setQuery(''); }}
            className="rounded-xl border border-gray-200 px-4 py-2 text-sm font-bold text-gray-500 hover:bg-gray-50">
            إلغاء البحث
          </button>
        )}
      </form>

      {loading ? (
        <div className="py-16 text-center text-gray-400">
          <span className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-gray-300 border-t-slate-600" />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-4 text-sm text-emerald-700 flex items-center gap-2">
          <AlertCircle size={16} />
          {query ? 'لا يوجد عميل مؤرشف مطابق لبحثك.' : 'الأرشيف فارغ — لم يتم حذف أي عميل.'}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-gray-500">
              <tr>
                <th className="px-4 py-3 text-right font-bold">الكود</th>
                <th className="px-4 py-3 text-right font-bold">الاسم</th>
                <th className="px-4 py-3 text-right font-bold">التواصل</th>
                <th className="px-4 py-3 text-right font-bold">الفرع</th>
                <th className="px-4 py-3 text-right font-bold">إجمالي المدفوع</th>
                <th className="px-4 py-3 text-right font-bold">تاريخ التسجيل</th>
                <th className="px-4 py-3 text-right font-bold">تاريخ الأرشفة</th>
                <th className="px-4 py-3 text-right font-bold">اللي أرشفه</th>
                <th className="px-4 py-3 text-right font-bold">إجراء</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-gray-100 hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono text-xs text-gray-500">{row.client_code || '—'}</td>
                  <td className="px-4 py-3 font-bold text-gray-800">{row.name || '—'}</td>
                  <td className="px-4 py-3 text-xs text-gray-600">
                    <div dir="ltr" className="text-right">{phoneShown(row.phone) || '—'}</div>
                    <div dir="ltr" className="text-right text-gray-400">{row.email || ''}</div>
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-600">{row.branch || '—'}</td>
                  {/* Worth showing: a customer who has paid is one you very
                      probably did not mean to archive. */}
                  <td className={`px-4 py-3 font-bold ${Number(row.total_paid) > 0 ? 'text-emerald-700' : 'text-gray-400'}`}>
                    {Number(row.total_paid || 0).toLocaleString('ar-EG-u-nu-latn')} ج.م
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-500">{fmtDate(row.created_at)}</td>
                  <td className="px-4 py-3 text-xs text-gray-500">{fmtDate(row.deleted_at)}</td>
                  <td className="px-4 py-3 text-xs text-gray-700">{row.archived_by || <span className="text-gray-400" title="اتأرشف قبل ما السيستم يسجّل اللي أرشف">غير مسجّل</span>}</td>
                  <td className="px-4 py-3">
                    <button
                      disabled={busy === row.id}
                      onClick={() => restore(row)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <RotateCcw size={12} /> {busy === row.id ? 'جارٍ...' : 'استعادة'}
                    </button>
                    {canPurge && (
                      <button
                        disabled={busy === row.id}
                        onClick={() => purge(row)}
                        title="مسح نهائي — للإدارة"
                        className="mr-1 inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                      >
                        <Trash2 size={12} /> مسح نهائي
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
