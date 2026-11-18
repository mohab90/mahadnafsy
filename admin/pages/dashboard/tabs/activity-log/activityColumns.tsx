// The log table's columns: when, who, department, part, the action, and what was done with the facts that were sent.
import { cairoDateTime } from '../../../../../shared/cairoDate';
import type { Column } from '../../../../components/shared/DataTable';
import { actionClass, actionLabel, type LogRow } from './activityLogModel';

export const ACTIVITY_COLUMNS: Column<LogRow>[] = [
  {
    key: 'at',
    header: 'التوقيت',
    className: 'whitespace-nowrap',
    render: row => <span className="text-xs text-gray-600">{cairoDateTime(row.at)}</span>,
  },
  {
    key: 'actor',
    header: 'المسئول',
    render: row => <span className="font-bold text-gray-800">{row.actorName || row.actor || '—'}</span>,
  },
  {
    key: 'department',
    header: 'القسم',
    render: row => <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-700">{row.department || '—'}</span>,
  },
  {
    key: 'section',
    header: 'الجزء',
    render: row => <span className="text-xs text-gray-600">{row.section || 'عام'}</span>,
  },
  {
    key: 'action',
    header: 'الإجراء',
    render: row => (
      <span className={`inline-flex rounded-full border px-2 py-1 text-xs font-bold ${actionClass(row.action)}`}>
        {actionLabel(row.action)}
      </span>
    ),
  },
  {
    key: 'label',
    header: 'عمل إيه',
    className: 'min-w-[320px]',
    render: row => (
      <div>
        <p className="text-sm font-semibold text-gray-800" data-testid="activity-sentence">{row.sentence || row.label || '—'}</p>
        {!!row.facts?.length && (
          <p className="mt-1 flex flex-wrap gap-1 text-[11px] leading-5 text-gray-500">
            {row.facts.map(fact => <span key={`${fact.label}-${fact.value}`} className="rounded-md bg-gray-100 px-1.5 py-0.5">{fact.label}: <b className="font-semibold text-gray-700">{fact.value}</b></span>)}
          </p>
        )}
      </div>
    ),
  },
];
