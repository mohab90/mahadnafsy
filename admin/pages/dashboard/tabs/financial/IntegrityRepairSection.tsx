import { useState } from 'react';
import { Eye, Wrench } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';

/**
 * The repairs for what the daily integrity alert raises, on the screen it points to (17 Dec 2026: «10 دفعوا ومش قادرين يفتحوا حاجة» and «3 ليدز محوّلين من غير
 * ملف عميل» came back every day with nothing here to act with). Admins only (routes/integrity-repair.js). A preview first — every case, what would be done
 * and why, nothing written — then only the cases ticked, after a confirmation; the server takes a backup file before it changes anything.
 */
export interface RepairRow {
  paymentId?: string;
  leadId?: string;
  name?: string | null;
  clientName?: string | null;
  clientCode?: string | null;
  item?: string;
  amount?: number;
  currency?: string;
  action: string;
  actionLabel?: string;
  access?: string | null;
  paidPercent?: number | null;
  toStatus?: string | null;
  reason?: string | null;
}

interface Preview { rows: RepairRow[]; toFix: number; checkedAt: string }
interface Applied { done: string[]; skipped: { reason: string }[]; backup: string | null }

const REPAIRS = [
  { key: 'paid-without-access', title: 'عملاء دفعوا ومش قادرين يفتحوا حاجة', unit: 'دفعة' },
  { key: 'converted-leads', title: 'ليدز «محوّلين» من غير ملف عميل', unit: 'ليد' },
] as const;

const rowId = (row: RepairRow) => row.paymentId || row.leadId || '';

/** What the row will get, in words. */
export function rowOutcome(row: RepairRow): string {
  if (row.action === 'skip') return `مش هيتعمل حاجة: ${row.reason || 'محتاج قرار'}`;
  if (row.action === 'grant') return row.access === 'full' ? 'هيتفتح له الكورس كامل' : `هيتفتح له جزء (${row.paidPercent ?? '—'}% من المدفوع)`;
  if (row.action === 'link') return `هيتربط بملف العميل ${row.clientName || ''}`.trim();
  if (row.action === 'reopen') return `يرجع للمتابعة (${row.toStatus || 'new'})`;
  return row.actionLabel || row.action;
}

function RepairBlock({ repair }: { repair: typeof REPAIRS[number] }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = async () => {
    setBusy(true); setMessage('');
    try {
      const data = await mysqlAdmin.adminGet<Preview>(`/admin/integrity/${repair.key}`);
      setPreview(data);
      setPicked(new Set(data.rows.filter(row => row.action !== 'skip').map(rowId)));
    } catch (error) { setMessage(error instanceof Error ? error.message : 'تعذر تجهيز المعاينة'); }
    finally { setBusy(false); }
  };

  const apply = async () => {
    const ids = [...picked];
    if (!ids.length) return;
    if (!await confirmDialog({ title: repair.title, message: `هيتصلح ${ids.length} ${repair.unit} من المعاينة. هتتعمل نسخة احتياطية الأول. نكمل؟` })) return;
    setBusy(true); setMessage('');
    try {
      const result = await mysqlAdmin.adminPost<Applied>(`/admin/integrity/${repair.key}/apply`, { ids, confirm: true });
      setMessage(`اتصلح ${result.done.length} من ${ids.length}${result.skipped.length ? ` — ${result.skipped.length} اتسابوا: ${result.skipped.map(item => item.reason).join('، ')}` : ''}`);
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'تعذر التنفيذ'); }
    finally { setBusy(false); }
  };

  const toggle = (id: string) => setPicked(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <article className="rounded-2xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-extrabold text-gray-900">{repair.title}</h4>
        <div className="flex gap-2">
          <button onClick={() => void load()} disabled={busy} className="inline-flex items-center gap-1 rounded-xl border border-gray-200 px-3 py-1.5 text-sm font-bold text-gray-700 disabled:opacity-50"><Eye size={14} /> معاينة</button>
          {preview && preview.toFix > 0 && <button onClick={() => void apply()} disabled={busy || !picked.size} className="inline-flex items-center gap-1 rounded-xl bg-red-600 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50"><Wrench size={14} /> صلّح المختار ({picked.size})</button>}
        </div>
      </div>
      {message && <div role="status" className="mt-2 rounded-lg bg-gray-50 p-2 text-sm font-bold text-gray-700">{message}</div>}
      {preview && (preview.rows.length === 0
        ? <p className="mt-2 text-sm text-green-700">مفيش حالات دلوقتي.</p>
        : <ul className="mt-3 space-y-1">
          {preview.rows.map(row => {
            const id = rowId(row);
            const fixable = row.action !== 'skip';
            return <li key={id} className="flex items-start gap-2 rounded-lg bg-gray-50 px-2 py-1.5 text-sm">
              <input type="checkbox" className="mt-1" disabled={!fixable || busy} checked={fixable && picked.has(id)} onChange={() => toggle(id)} aria-label={id} />
              <div>
                <div className="font-bold text-gray-800">{row.clientName || row.name || id}{row.clientCode ? ` · ${row.clientCode}` : ''}{row.amount ? ` · ${row.amount} ${row.currency || ''}` : ''}</div>
                <div className={fixable ? 'text-xs text-gray-600' : 'text-xs text-amber-700'}>{rowOutcome(row)}</div>
              </div>
            </li>;
          })}
        </ul>)}
    </article>
  );
}

export default function IntegrityRepairSection() {
  return (
    <section className="space-y-3" aria-label="إصلاح تنبيه سلامة البيانات">
      <div>
        <h3 className="font-extrabold text-gray-900">إصلاح تنبيه سلامة البيانات</h3>
        <p className="text-xs text-gray-500">اضغط «معاينة» تشوف كل حالة وهيتعمل فيها إيه — مفيش حاجة بتتغير قبل «صلّح المختار».</p>
      </div>
      {REPAIRS.map(repair => <RepairBlock key={repair.key} repair={repair} />)}
    </section>
  );
}
