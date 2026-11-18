// The two small drawings of «مركز الأونلاين والتحصيل»: a progress bar (green when the target is met, red when far behind) and a row of bars for a week.
import React from 'react';
import { pct } from './onlineTeamModel';

export const ProgressBar: React.FC<{
  value: number; max: number; color?: string; height?: string; showPct?: boolean;
}> = ({ value, max, color = 'bg-teal-400', height = 'h-2.5', showPct = false }) => {
  const p = pct(value, max);
  const barColor = p >= 100 ? 'bg-green-500' : p >= 60 ? color : p >= 30 ? 'bg-yellow-400' : 'bg-red-400';
  return (
    <div className="flex items-center gap-2 w-full">
      <div className={`flex-1 ${height} bg-gray-100 rounded-full overflow-hidden`}>
        <div
          className={`${barColor} h-full rounded-full transition-all duration-500`}
          style={{ width: `${p}%` }}
        />
      </div>
      {showPct && <span className="text-xs font-bold text-gray-500 w-8 text-left">{p}%</span>}
    </div>
  );
};

export const MiniBarChart: React.FC<{
  data: { label: string; value: number }[];
  color?: string;
  height?: number;
}> = ({ data, color = 'bg-teal-400', height = 40 }) => {
  const max = Math.max(...data.map(d => d.value), 1);
  return (
    <div className="flex items-end gap-1 w-full" style={{ height }}>
      {data.map((d, i) => {
        const h = Math.max(2, Math.round((d.value / max) * height));
        return (
          <div key={i} className="flex-1 flex flex-col items-center gap-0.5" title={`${d.label}: ${d.value}`}>
            <div className={`w-full rounded-t-sm ${color} opacity-80 transition-all`} style={{ height: h }} />
          </div>
        );
      })}
    </div>
  );
};
