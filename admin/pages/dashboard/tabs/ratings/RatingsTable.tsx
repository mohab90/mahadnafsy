import { ExternalLink, Trash2 } from 'lucide-react';
import { cairoDay } from '../../../../../shared/cairoDate';
import { RATING_QUESTIONS, satisfactionOf } from '../../../../lib/clientRatings';
import { scoreCls, type RatingRow } from './ratingsRules';
import { phoneShown } from '../../../../../shared/phoneDisplay';

/** The ratings, a line each: the client, the round and course, the four scores, the mood, the note, who wrote it down. Deleting is the administration's. */
export function RatingsTable({ rows, canDelete, onOpenClient, onRemove }: {
  rows: RatingRow[]; canDelete: boolean; onOpenClient: (row: RatingRow) => void; onRemove: (row: RatingRow) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="px-3 py-2 text-right font-bold">العميل</th>
            <th className="px-3 py-2 text-right font-bold">الروند والكورس</th>
            {RATING_QUESTIONS.map(({ key, label }) => <th key={key} className="px-2 py-2 text-center font-bold">{label}</th>)}
            <th className="px-3 py-2 text-right font-bold">الرضا</th>
            <th className="px-3 py-2 text-right font-bold">الملاحظة</th>
            <th className="px-3 py-2 text-right font-bold">سجّلها</th>
            <th className="px-3 py-2 text-right font-bold">إجراءات</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => {
            const rowMood = satisfactionOf(row.average);
            return (
              <tr key={row.id} className="border-t border-slate-100 align-top hover:bg-slate-50/60">
                <td className="px-3 py-2">
                  <div className="whitespace-nowrap font-bold text-slate-800">{row.subscriberName || '—'}</div>
                  {row.phone && <div className="text-right text-[11px] text-slate-500" dir="ltr">{phoneShown(row.phone)}</div>}
                </td>
                <td className="px-3 py-2">
                  <div className="font-bold text-indigo-700">{row.roundCode ? `روند ${row.roundCode}` : '—'}</div>
                  <div className="text-[11px] text-slate-500">{row.courseTitle || ''}</div>
                  {row.instructorName && <div className="text-[10px] text-slate-400">{row.instructorName}</div>}
                </td>
                {RATING_QUESTIONS.map(({ key }) => <td key={key} className={`px-2 py-2 text-center text-sm font-black ${scoreCls(row.scores[key])}`}>{row.scores[key]}</td>)}
                <td className="px-3 py-2">
                  <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold ${rowMood.cls}`}>{rowMood.emoji} {row.average} · {rowMood.label}</span>
                </td>
                <td className="max-w-[240px] px-3 py-2 text-slate-600">{row.note || <span className="text-slate-300">—</span>}</td>
                <td className="whitespace-nowrap px-3 py-2 text-slate-500">
                  <div>{row.by || '—'}</div>
                  <div className="text-[10px] text-slate-400">{cairoDay(row.at)}</div>
                </td>
                <td className="px-3 py-2">
                  <div className="flex flex-wrap md:flex-nowrap items-center gap-1">
                    <button onClick={() => onOpenClient(row)} className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-slate-100"><ExternalLink size={10} /> الملف</button>
                    {canDelete && <button onClick={() => onRemove(row)} className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-md border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-700 hover:bg-red-100"><Trash2 size={10} /> حذف</button>}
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
