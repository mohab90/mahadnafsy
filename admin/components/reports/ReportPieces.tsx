import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Award, Medal, Trophy } from 'lucide-react';
import { Bars, Card, Kpi as KpiTile, egp, num } from '../../pages/dashboard/tabs/ManagementHubTab';
import { TONE, formatCell, labelStep, podium, type Alert, type Breakdown, type Hub, type Kpi, type Row, type Series } from './reportFigures';

/** The cards of the period, each with its trend against the period before: five a row on a wide screen, two on a phone. */
export function KpiGrid({ kpis }: { kpis: Kpi[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" data-testid="team-hub-kpis">
      {kpis.map(item => (
        <KpiTile key={item.key} label={item.label} value={formatCell(item.value, item.format)} change={item.change === null ? undefined : item.change}
          goodWhenUp={item.goodWhenUp} sub={item.sub || undefined} tone={item.tone ? TONE[item.tone] : undefined} />
      ))}
    </div>
  );
}

const ALERT_TONE: Record<Alert['tone'], string> = {
  red: 'border-red-200 bg-red-50 text-red-800', amber: 'border-amber-200 bg-amber-50 text-amber-800', sky: 'border-sky-200 bg-sky-50 text-sky-800',
};

/** What needs someone today, as the management page draws its alerts: a chip each, opening its screen when it has one. */
export function AlertStrip({ alerts }: { alerts: Alert[] }) {
  const navigate = useNavigate();
  if (!alerts.length) return null;
  return (
    <div className="flex flex-wrap gap-2" data-testid="report-alerts">
      {alerts.map(item => {
        const body = <><AlertTriangle size={12} /> {item.text}</>;
        const cls = `flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold ${ALERT_TONE[item.tone] || ALERT_TONE.amber}`;
        return item.to
          ? <button key={item.key} type="button" onClick={() => navigate(item.to as string)} className={`${cls} transition hover:opacity-80`}>{body}</button>
          : <span key={item.key} className={cls}>{body}</span>;
      })}
    </div>
  );
}

const PLACES = [
  { icon: Trophy, ring: 'border-amber-300 bg-gradient-to-b from-amber-50 to-white', text: 'text-amber-600', label: 'الأول' },
  { icon: Medal, ring: 'border-slate-300 bg-gradient-to-b from-slate-50 to-white', text: 'text-slate-500', label: 'التاني' },
  { icon: Award, ring: 'border-orange-300 bg-gradient-to-b from-orange-50 to-white', text: 'text-orange-600', label: 'التالت' },
];

/** The top three of the ranking column, beside the chart. Nobody stands on it with nothing. */
export function Podium({ hub }: { hub: Hub }) {
  const column = hub.columns.find(item => item.key === hub.podiumKey);
  const top = podium(hub.rows, hub.podiumKey);
  return (
    <Card title={`الأوائل${column ? ` — ${column.label}` : ''}`} icon={<Trophy size={16} className="text-amber-500" />}>
      {!top.length ? <p className="py-6 text-center text-xs text-gray-400">لسه محدش سجّل أرقام في الفترة دي</p> : (
        <ol className="space-y-2" data-testid="report-podium">
          {top.map((row: Row, index) => {
            const place = PLACES[index]; const Icon = place.icon;
            return (
              <li key={row.id} className={`flex items-center gap-3 rounded-xl border p-2.5 ${place.ring}`}>
                <Icon size={20} className={place.text} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-extrabold text-gray-800">{row.name}</p>
                  <p className="text-[10px] text-gray-400">{place.label}</p>
                </div>
                <span className="text-sm font-extrabold text-gray-900">{column ? formatCell(row[column.key], column.format) : ''}</span>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

/** One figure day by day (a month a bar past two months), with a second one beside it when the department has one. */
export function TrendChart({ series }: { series: Series }) {
  const points = series.points;
  const hasSecond = points.some(point => point.second !== undefined);
  const top = Math.max(1, ...points.flatMap(point => [point.value, point.second || 0]));
  const step = labelStep(points.length);
  const read = (value: number) => (series.format === 'egp' ? egp(value) : num(value));
  return (
    <Card title={series.label} className="lg:col-span-2">
      <div className="flex h-40 items-end gap-[3px]" dir="ltr" role="img" aria-label={`${series.label} — أعلى عمود ${read(top)}`}>
        {points.map(point => (
          <div key={point.key} className="flex h-full flex-1 items-end justify-center gap-px" title={`${point.key}: ${read(point.value)}${hasSecond ? ` · ${series.secondLabel || ''} ${read(point.second || 0)}` : ''}`}>
            <div className={`${hasSecond ? 'w-1/2' : 'w-full'} rounded-t bg-indigo-500`} style={{ height: `${(point.value / top) * 100}%`, minHeight: point.value ? 2 : 0 }} />
            {hasSecond && <div className="w-1/2 rounded-t bg-emerald-400" style={{ height: `${((point.second || 0) / top) * 100}%`, minHeight: point.second ? 2 : 0 }} />}
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[3px]" dir="ltr">{points.map((point, index) => <span key={point.key} className="flex-1 text-center text-[9px] text-gray-400">{index % step === 0 ? (series.unit === 'day' ? point.key.slice(8) : point.key.slice(5)) : ''}</span>)}</div>
      <div className="mt-2 flex items-center justify-center gap-4 text-[11px] text-gray-500">
        {hasSecond && <><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-indigo-500" /> الكل</span><span className="flex items-center gap-1"><i className="h-2 w-2 rounded-sm bg-emerald-400" /> {series.secondLabel}</span></>}
        <span className="text-gray-400">أعلى عمود {read(top)}</span>
      </div>
    </Card>
  );
}

const BAR_TONES = ['bg-sky-500', 'bg-violet-500', 'bg-amber-500', 'bg-emerald-500'];

/** The department's lists by one figure (sources, courses, statuses, rounds), as bars. */
export function BreakdownCards({ breakdowns, children }: { breakdowns: Breakdown[]; children?: ReactNode }) {
  if (!breakdowns.length && !children) return null;
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="report-breakdowns">
      {breakdowns.map((item, index) => (
        <Card key={item.key} title={item.title}>
          <Bars rows={item.rows.map(row => ({ label: row.label, value: row.value, sub: row.sub || undefined }))} tone={BAR_TONES[index % BAR_TONES.length]} format={value => formatCell(value, item.format)} />
        </Card>
      ))}
      {children}
    </div>
  );
}
