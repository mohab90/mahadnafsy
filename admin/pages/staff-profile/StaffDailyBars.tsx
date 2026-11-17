type Props = { title: string; titleClass: string; days: string[]; values: Record<string, number>; barColor: string; valueColor: string };

const BAR_W = 28;
const GAP = 12;
const H = 100;

/** One bar chart of a count per day — the calls chart and the conversions chart differ only in title and colour. */
export default function StaffDailyBars({ title, titleClass, days, values, barColor, valueColor }: Props) {
  const perDay = days.map(day => values[day] || 0);
  const max = Math.max(...perDay, 1);
  const labels = days.map(d => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`);
  const totalW = days.length * (BAR_W * 2 + GAP + 8);
  return (
    <div className="min-w-0 overflow-hidden bg-white border border-gray-200 rounded-2xl p-5 shadow-sm">
      <h4 className={`text-sm font-bold ${titleClass} mb-3`}>{title}</h4>
      <svg viewBox={`0 0 ${totalW} ${H + 28}`} className="w-full" style={{ direction: 'ltr' }}>
        {days.map((_, i) => {
          const barH = perDay[i] === 0 ? 3 : Math.max(6, Math.round((perDay[i] / max) * H));
          const x = i * (BAR_W + GAP + 8) + 4;
          const y = H - barH;
          return (
            <g key={i}>
              <rect x={x} y={y} width={BAR_W} height={barH} rx={5} fill={perDay[i] === 0 ? '#e5e7eb' : barColor} />
              {perDay[i] > 0 && (
                <text x={x + BAR_W / 2} y={y - 4} textAnchor="middle" fontSize="9" fill={valueColor} fontWeight="bold">{perDay[i]}</text>
              )}
              <text x={x + BAR_W / 2} y={H + 18} textAnchor="middle" fontSize="8.5" fill="#9ca3af">{labels[i]}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
