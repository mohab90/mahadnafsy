import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink, MessageCircle } from 'lucide-react';

import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import { fmtDate } from './inboxModel';

// «كل الرسايل في مكان واحد، فلتر بالقسم، تحويل لموظف، وأرشفة بدل المسح» (the owner, 16 Dec 2026): the WhatsApp, Messenger and Instagram
// conversations on the customer service page, under the tickets and the site's enquiries, with the page's own filters. They are read and
// answered in «صندوق الرسائل»; here each is forwarded to an employee or a department. Nothing is deleted: a closed one is in the archive.
// Served by GET /api/admin/team-inbox/unified, in the inbox's own data scope (an agent sees what is handed to her).

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type Conversation = {
  id: string; platform: 'whatsapp' | 'messenger' | 'instagram'; display_name: string; phone: string | null;
  assigned_staff_id: string | null; assigned_name: string | null; department: string;
  last_preview: string | null; last_message_at: string | null; unread_count: number;
};
type Unified = { conversations?: Conversation[]; total?: number; departments?: Record<string, string>; seesAll?: boolean };
type Agent = { id: string; name: string };

export const PLATFORM_LABEL: Record<Conversation['platform'], string> = { whatsapp: 'واتساب', messenger: 'ماسنجر', instagram: 'انستجرام' };
const PLATFORM_CLS: Record<Conversation['platform'], string> = {
  whatsapp: 'bg-emerald-50 text-emerald-700', messenger: 'bg-sky-50 text-sky-700', instagram: 'bg-pink-50 text-pink-700',
};
const API = '/admin/team-inbox';
const errorText = (error: unknown) => (error instanceof Error && error.message ? error.message : 'حصل خطأ');
const selectCls = 'rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-bold text-slate-700 disabled:opacity-50';

/** The query of GET /api/admin/team-inbox/unified from the page's filters. `department` '' or 'all' is every department the caller sees. */
export function unifiedQuery({ archived, department, owner, search }: { archived: boolean; department: string; owner: string; search: string }): string {
  const params = new URLSearchParams();
  if (archived) params.set('archive', '1');
  if (department && department !== 'all') params.set('department', department);
  if (owner) params.set('assignee', owner);
  if (search) params.set('q', search);
  return params.toString();
}

export function ConversationsSection({ notify, archived, department, owner, search, onDepartments }: {
  notify: NotifyFn; archived: boolean; department: string; owner: string; search: string;
  /** The departments the server knows, for the page's department filter. */
  onDepartments?: (departments: Record<string, string>) => void;
}) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Conversation[]>([]);
  const [total, setTotal] = useState(0);
  const [departments, setDepartments] = useState<Record<string, string>>({});
  const [seesAll, setSeesAll] = useState(false);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const answer = await mysqlAdmin.adminGet<Unified>(`${API}/unified?${unifiedQuery({ archived, department, owner, search })}`);
      setRows(Array.isArray(answer?.conversations) ? answer.conversations : []);
      setTotal(Number(answer?.total) || 0);
      const known = answer?.departments || {};
      setDepartments(known);
      onDepartments?.(known);
      setSeesAll(Boolean(answer?.seesAll));
    } catch (error) {
      notify('error', errorText(error));
    } finally {
      setLoading(false);
    }
  }, [archived, department, owner, search, notify, onDepartments]);
  useEffect(() => { void load(); }, [load]);
  // Who a conversation can be forwarded to: only the people who may open the inbox (the server holds the same line).
  useEffect(() => {
    mysqlAdmin.adminGet<Agent[]>(`${API}/agents`).then(list => setAgents(Array.isArray(list) ? list : [])).catch(() => setAgents([]));
  }, []);

  const act = async (row: Conversation, path: 'assign' | 'department', body: Record<string, unknown>, ok: string) => {
    setBusy(row.id);
    try {
      await mysqlAdmin.adminPost(`${API}/threads/${encodeURIComponent(row.id)}/${path}`, body);
      notify('success', ok);
      await load();
    } catch (error) {
      notify('error', errorText(error));
    } finally {
      setBusy('');
    }
  };
  // A pick in the row's list moves the chat at once — one mis-tap reassigned a conversation (live test, 17 Dec 2026), so each asks first. The select
  // stays on the chat's own value until the answer is yes (it is controlled by the row).
  const forwardTo = async (row: Conversation, staffId: string) => {
    if (!staffId || staffId === row.assigned_staff_id) return;
    const name = agents.find(agent => agent.id === staffId)?.name || '';
    if (!await confirmDialog({ title: 'تحويل المحادثة', message: `تحوّل محادثة ${row.display_name || ''} لـ${name || 'الموظف ده'}؟`, confirmLabel: 'حوّل', tone: 'normal' })) return;
    void act(row, 'assign', { staffId }, `اتحولت لـ${name}`);
  };
  const moveTo = async (row: Conversation, key: string) => {
    if (!key || key === row.department) return;
    if (!await confirmDialog({ title: 'تحويل المحادثة', message: `تحوّل محادثة ${row.display_name || ''} لقسم ${departments[key] || key}؟`, confirmLabel: 'حوّل', tone: 'normal' })) return;
    void act(row, 'department', { department: key }, `اتحولت لقسم ${departments[key] || key}`);
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label="المحادثات">
      <header className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
        <h3 className="flex items-center gap-1.5 text-xs font-black text-slate-800">
          <MessageCircle size={14} className="text-emerald-600" />
          {archived ? 'محادثات مقفولة (الأرشيف)' : 'محادثات واتساب وماسنجر وانستجرام'}
          <span className="rounded-full bg-white px-2 text-[10px] font-bold text-slate-500">{total}</span>
        </h3>
        <button type="button" onClick={() => navigate('/dashboard/team_inbox')} className="text-[11px] font-bold text-indigo-600 hover:underline">صندوق الرسائل</button>
      </header>
      {rows.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-400">{loading ? 'جاري التحميل…' : 'مفيش محادثات بالفلاتر دي.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs" data-no-stack data-cards="conversations">
            <thead className="text-slate-500">
              <tr>
                <th className="px-3 py-2 text-right font-bold">العميل</th>
                <th className="px-3 py-2 text-right font-bold">آخر رسالة</th>
                <th className="px-3 py-2 text-right font-bold">القسم</th>
                <th className="px-3 py-2 text-right font-bold">المسئول</th>
                <th className="px-3 py-2 text-right font-bold" />
              </tr>
            </thead>
            <tbody>
              {rows.map(row => {
                const working = busy === row.id;
                return (
                  <tr key={row.id} data-card-row className="border-t border-slate-100 align-top">
                    <td data-cell="client" data-cap="العميل" className="px-3 py-2">
                      <span className={`rounded px-1.5 text-[10px] font-bold ${PLATFORM_CLS[row.platform]}`}>{PLATFORM_LABEL[row.platform]}</span>
                      <div className="mt-0.5 whitespace-nowrap font-bold text-slate-800">{row.display_name}</div>
                      {row.phone && <div className="text-right text-[11px] text-slate-500" dir="ltr">{phoneShown(row.phone)}</div>}
                    </td>
                    <td data-cell="last" data-cap="آخر رسالة" className="max-w-[260px] px-3 py-2">
                      {row.last_preview && <p className="line-clamp-2 text-[11px] text-slate-600">{row.last_preview}</p>}
                      <div className="text-[10px] text-slate-400">{row.last_message_at ? fmtDate(row.last_message_at) : ''}</div>
                      {row.unread_count > 0 && <span className="text-[10px] font-bold text-rose-600">{row.unread_count} مش مقروءة</span>}
                    </td>
                    <td data-cell="department" data-cap="القسم" className="px-3 py-2">
                      <select value={row.department} disabled={working} onChange={event => { void moveTo(row, event.target.value); }} className={selectCls} aria-label="حوّل لقسم">
                        {Object.entries(departments).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                      </select>
                    </td>
                    <td data-cell="owner" data-cap="المسئول" className="px-3 py-2">
                      {seesAll || row.assigned_staff_id ? (
                        <select value={row.assigned_staff_id || ''} disabled={working} onChange={event => { void forwardTo(row, event.target.value); }} className={selectCls} aria-label="حوّل لموظف">
                          <option value="" disabled>مش مستلمة</option>
                          {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
                        </select>
                      ) : <span className="text-[11px] font-bold text-amber-600">مش مستلمة</span>}
                    </td>
                    <td data-cell="actions" data-cap="" className="px-3 py-2">
                      <button type="button" onClick={() => navigate(`/dashboard/team_inbox?thread=${encodeURIComponent(row.id)}`)}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700 hover:bg-indigo-100">
                        <ExternalLink size={11} /> افتح المحادثة
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {total > rows.length && <p className="border-t border-slate-100 py-2 text-center text-[11px] font-bold text-slate-500">ظاهر أحدث {rows.length} من {total} — ابحث أو افتح صندوق الرسائل لباقيهم.</p>}
    </section>
  );
}
