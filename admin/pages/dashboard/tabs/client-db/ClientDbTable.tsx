import { Users, UserPlus, MessageSquare, CreditCard, ExternalLink, BookOpen, CheckSquare, Square, Trash2, GitMerge } from 'lucide-react';
import { cairoDay } from '../../../../../shared/cairoDate';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import { ClientDbCard } from './ClientDbCard';
import { LinkAccount } from './LinkAccount';
import { describeRow, rowKeyOf, waLink, type ClientRow } from './clientDbRules';

interface Props {
  rows: ClientRow[];
  isMobile: boolean;
  picked: Set<string>;
  allPagePicked: boolean;
  onToggle: (key: string) => void;
  onTogglePage: () => void;
  branchLabel: (branch: string) => string;
  canArchive: boolean;
  busyId: string | null;
  onOpen: (row: ClientRow) => void;
  onConvertToLead: (row: ClientRow) => void;
  onBook: (row: ClientRow) => void;
  onArchive: (row: ClientRow) => void;
  /** «دمج»: the administration's (api/routes/misc/clientMerge.js). */
  canMerge: boolean;
  onMerge: (row: ClientRow) => void;
  /** A site sign-up was linked to a client's account: the page is read again. */
  onLinked: () => void;
}

const EMPTY_MESSAGE = 'لا توجد نتائج';

/** The rows of «قاعدة العملاء»: the table on a desk, a card a person on a phone. */
export function ClientDbTable({ rows, isMobile, picked, allPagePicked, onToggle, onTogglePage, branchLabel, canArchive, busyId, onOpen, onConvertToLead, onBook, onArchive, canMerge, onMerge, onLinked }: Props) {
  if (isMobile) {
    return (
      <div className="space-y-2.5">
        {rows.length === 0 && <p className="rounded-2xl border border-dashed border-gray-200 bg-white py-12 text-center text-sm text-gray-400">{EMPTY_MESSAGE}</p>}
        {rows.map(c => {
          const rowKey = rowKeyOf(c);
          const { isRegistration, typeLabel, typeColor } = describeRow(c);
          return (
            <ClientDbCard key={rowKey} row={c} selected={picked.has(rowKey)} onToggle={() => onToggle(rowKey)}
              typeLabel={typeLabel} typeColor={typeColor} branch={branchLabel(c.branch)} wa={waLink(c.phone)}
              isRegistration={isRegistration} canArchive={canArchive} busy={busyId === c.id}
              onOpen={() => onOpen(c)}
              onConvert={() => onConvertToLead(c)}
              onBook={() => onBook(c)} onArchive={() => onArchive(c)}
              canMerge={canMerge && c.type === 'subscriber'} onMerge={() => onMerge(c)} />
          );
        })}
      </div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" dir="rtl">
        <thead className="bg-gray-50 border-b border-gray-200">
          <tr>
            {/* Checkbox col */}
            <th className="px-3 py-3 text-center w-8">
              <button onClick={onTogglePage} className="text-gray-400 hover:text-indigo-600 transition" title="تحديد الكل في الصفحة">
                {allPagePicked
                  ? <CheckSquare size={15} className="text-indigo-600" />
                  : <Square size={15} />}
              </button>
            </th>
            <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs w-24">الكود</th>
            <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs">الاسم</th>
            <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs">النوع</th>
            <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs">الهاتف</th>
            <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs">الفرع</th>
            <th className="px-3 py-3 text-right font-bold text-gray-600 text-xs">الكورسات</th>
            <th className="px-3 py-3 text-center font-bold text-gray-600 text-xs">المدفوع</th>
            <th className="px-3 py-3 text-center font-bold text-gray-600 text-xs">التاريخ</th>
            <th className="px-3 py-3 text-center font-bold text-gray-600 text-xs">إجراءات</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.length === 0 && (
            <tr>
              <td colSpan={10} className="text-center py-16 text-gray-400">
                <Users size={32} className="mx-auto mb-2 opacity-30" />
                <p>{EMPTY_MESSAGE}</p>
              </td>
            </tr>
          )}
          {rows.map(c => {
            const rowKey = rowKeyOf(c);
            const isSelected = picked.has(rowKey);
            const wa = waLink(c.phone);
            const { isRegistration, typeLabel, typeColor, entityLabel } = describeRow(c);
            return (
              <tr key={rowKey} className={`transition ${isSelected ? 'bg-indigo-50' : 'hover:bg-gray-50'}`}>
                {/* Checkbox */}
                <td className="px-3 py-3 text-center">
                  <button onClick={() => onToggle(rowKey)} role="checkbox" aria-checked={isSelected} aria-label="تحديد العميل" className="text-gray-400 hover:text-indigo-600 transition">
                    {isSelected
                      ? <CheckSquare size={15} className="text-indigo-600" />
                      : <Square size={15} />}
                  </button>
                </td>
                {/* Client code — first column */}
                <td className="px-3 py-3">
                  {c.clientCode
                    ? <span className="text-xs text-indigo-500 font-mono bg-indigo-50 px-1.5 py-0.5 rounded">#{c.clientCode}</span>
                    : <span className="text-gray-300 text-xs">—</span>}
                </td>
                {/* Name + email */}
                <td className="px-3 py-3">
                  <button
                    onClick={() => { if (!isRegistration) onOpen(c); }}
                    className="font-semibold text-indigo-700 hover:text-indigo-900 hover:underline text-sm text-right transition"
                  >
                    {c.name}
                  </button>
                  {c.email && !c.email.endsWith('@lead.local') && (
                    <div className="text-xs text-gray-400 mt-0.5 truncate max-w-[160px]" title={c.email}>{c.email}</div>
                  )}
                  {isRegistration && <div className="mt-1"><LinkAccount row={{ id: c.id, name: c.name, email: c.email || null, phone: c.phone || null }} onLinked={onLinked} /></div>}
                </td>
                {/* Type badge */}
                <td className="px-3 py-3">
                  <div className="flex flex-col gap-0.5">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${typeColor}`}>
                      {typeLabel}
                    </span>
                    <span className="text-[10px] text-gray-400 pr-1">{entityLabel}</span>
                  </div>
                </td>
                {/* Phone */}
                <td className="px-3 py-3 text-gray-600 text-xs font-mono">{phoneShown(c.phone) || '—'}</td>
                {/* Branch */}
                <td className="px-3 py-3 text-gray-500 text-xs">
                  {branchLabel(c.branch)}
                </td>
                {/* Courses */}
                <td className="px-3 py-3 text-gray-600 text-xs max-w-[150px] truncate" title={c.courseNames}>
                  {c.courseNames
                    ? <span className="flex items-center gap-1"><BookOpen size={11} className="text-gray-400 shrink-0" />{c.courseNames}</span>
                    : '—'}
                </td>
                {/* Total paid */}
                <td className="px-3 py-3 text-center font-bold text-emerald-700 text-sm">
                  {c.totalPaid > 0 ? `${c.totalPaid.toLocaleString('ar-EG-u-nu-latn')} ج` : '—'}
                </td>
                {/* Date */}
                <td className="px-3 py-3 text-center text-gray-400 text-xs">
                  {c.createdAt ? cairoDay(c.createdAt) : '—'}
                </td>
                {/* Actions */}
                <td className="px-3 py-3">
                  <div className="flex items-center gap-1.5 justify-center">
                    {/* A registration has no client record yet, so there is
                        no profile page to open. The "أونلاين" button that
                        used to sit here is gone: converting to an online
                        client is what the حجز/دفعة button now does on its
                        way to taking the money, so keeping a second button
                        for the same conversion only split one action in
                        two. "محتمل" stays, as a plain icon like the rest. */}
                    {isRegistration ? (
                      <button
                        onClick={() => onConvertToLead(c)}
                        disabled={busyId === c.id}
                        className="p-1.5 rounded-lg text-amber-600 hover:bg-amber-50 hover:text-amber-700 transition disabled:opacity-50"
                        title="تحويل لعميل محتمل"
                      >
                        <UserPlus size={13} />
                      </button>
                    ) : (
                      <button
                        onClick={() => onOpen(c)}
                        className="p-1.5 rounded-lg text-indigo-500 hover:bg-indigo-50 hover:text-indigo-700 transition"
                        title="فتح ملف العميل"
                      >
                        <ExternalLink size={13} />
                      </button>
                    )}
                    {/* WhatsApp */}
                    {wa && (
                      <a
                        href={wa}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded-lg text-green-600 hover:bg-green-50 hover:text-green-700 transition"
                        title="واتس أب"
                      >
                        <MessageSquare size={13} />
                      </a>
                    )}
                    {/* Booking/payment — all client types */}
                    <button
                      onClick={() => onBook(c)}
                      className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700 transition"
                      title="حجز / دفعة"
                    >
                      <CreditCard size={13} />
                    </button>
                    {/* «دمج»: this file and another of the same person become one. */}
                    {canMerge && c.type === 'subscriber' && (
                      <button
                        onClick={() => onMerge(c)}
                        className="flex items-center gap-1 px-1.5 py-1 rounded-lg text-indigo-500 hover:bg-indigo-50 hover:text-indigo-700 transition"
                        title="دمج ملف العميل ده مع ملف تاني"
                        aria-label="دمج"
                      >
                        <GitMerge size={13} /><span className="text-[11px] font-bold">دمج</span>
                      </button>
                    )}
                    {/* Deleting a client archives them — the record and its
                        payments survive and can be restored from أرشيف
                        العملاء. Admin only, because it removes someone from
                        everyone else's lists. */}
                    {canArchive && !isRegistration && (
                      <button
                        onClick={() => onArchive(c)}
                        disabled={busyId === c.id}
                        className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 hover:text-red-700 transition disabled:opacity-50"
                        title="حذف (أرشفة)"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
