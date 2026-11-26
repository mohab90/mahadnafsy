import { Fragment } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, Users } from 'lucide-react';
import { Card, ChangeBadge } from '../../pages/dashboard/tabs/ManagementHubTab';
import { formatCell, type Hub, type Row, type Sort } from './reportFigures';

/** The team ranked: sortable by a heading, grouped when the department has groups, the list behind a person's row and the group totals. */
export function RankingTable({ hub, rows, loading, sort, sortBy, open, drill, toggle }: {
  hub: Hub | null; rows: Row[]; loading: boolean; sort: Sort; sortBy: (key: string) => void;
  open: string | null; drill: { day: string; text: string }[] | null; toggle: (row: Row) => void | Promise<void>;
}) {
  const columns = hub?.columns || [];
  const hasGroups = Boolean(hub?.groups?.length);
  const rowLabel = hub?.rowLabel || 'الموظف';
  return (
    <Card title={hub?.rowLabel ? `ترتيب ${hub.rowLabel === 'المصدر' ? 'المصادر' : hub.rowLabel}` : 'ترتيب الفريق'} icon={<Users size={16} className="text-indigo-600" />} loading={loading}>
      <div className="-mx-4 overflow-x-auto px-4">
        <table className="w-full min-w-[760px] text-xs" data-testid="team-hub-table">
          <thead className="text-gray-500">
            <tr className="border-b border-gray-100">
              <th className="w-8 py-2 text-right">#</th><th className="sticky right-0 bg-white text-right">{rowLabel}</th>
              {columns.map(column => (
                <th key={column.key} className="cursor-pointer select-none whitespace-nowrap px-1 text-right" onClick={() => sortBy(column.key)}>
                  {column.label}{sort?.key === column.key && (sort.desc ? <ArrowDown size={10} className="mr-0.5 inline" /> : <ArrowUp size={10} className="mr-0.5 inline" />)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <Fragment key={row.id}>
                {hasGroups && !sort && (index === 0 || rows[index - 1].group !== row.group) && (
                  <tr className="bg-indigo-50/60"><td colSpan={columns.length + 2} className="py-1.5 pr-2 font-extrabold text-indigo-900">{row.group}</td></tr>
                )}
                <tr className={`border-t border-gray-100 ${row.drill ? 'cursor-pointer hover:bg-gray-50' : ''}`} onClick={() => { void toggle(row); }}>
                  <td className="py-1.5 text-gray-400">{row.rank ?? ''}</td>
                  <td className="sticky right-0 whitespace-nowrap bg-white py-1.5 font-bold text-gray-800">{row.drill && (open === row.id ? <ChevronDown size={11} className="ml-1 inline text-gray-400" /> : <ChevronLeft size={11} className="ml-1 inline text-gray-400" />)}{row.name}</td>
                  {columns.map(column => (
                    <td key={column.key} className={`whitespace-nowrap px-1 ${column.bad && Number(row[column.key]) > 0 ? 'text-red-600' : 'text-gray-800'}`}>
                      {formatCell(row[column.key], column.format)}
                      {column.trend && row.changes && row.changes[column.key] !== undefined && row.changes[column.key] !== null && <span className="mr-1"><ChangeBadge change={row.changes[column.key]} goodWhenUp={!column.bad} /></span>}
                    </td>
                  ))}
                </tr>
                {open === row.id && (
                  <tr className="bg-gray-50"><td colSpan={columns.length + 2} className="px-3 py-2">
                    {!drill ? <span className="text-gray-400">بتتحمل…</span> : drill.length === 0 ? <span className="text-gray-400">مفيش تفاصيل في الفترة دي</span> : (
                      <ul className="divide-y divide-gray-200" data-testid="team-hub-drill">{drill.map((item, i) => <li key={`${item.day}-${i}`} className="flex gap-3 py-1"><span className="w-24 shrink-0 text-gray-400">{item.day}</span><span className="text-gray-700">{item.text}</span></li>)}</ul>
                    )}
                  </td></tr>
                )}
              </Fragment>
            ))}
            {hub && !rows.length && <tr><td colSpan={columns.length + 2} className="py-6 text-center text-gray-400">{hub.rowLabel ? 'مفيش بيانات في الفترة دي' : 'مفيش موظفين في الفريق ده'}</td></tr>}
          </tbody>
          {hasGroups && hub?.groups && (
            <tfoot>
              {hub.groups.map(group => (
                <tr key={group.label} className="border-t-2 border-indigo-100 bg-indigo-50/40 font-bold text-indigo-900">
                  <td />
                  <td className="py-1.5">إجمالي {group.label}</td>
                  {columns.map(column => <td key={column.key}>{group.totals[column.key] === undefined ? '' : formatCell(group.totals[column.key], column.format)}</td>)}
                </tr>
              ))}
            </tfoot>
          )}
        </table>
      </div>
      {hub?.note && <p className="mt-2 text-[10px] leading-5 text-gray-400">{hub.note}</p>}
    </Card>
  );
}
