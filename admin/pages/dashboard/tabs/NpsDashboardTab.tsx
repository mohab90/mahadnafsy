import React, { useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import { useSiteData } from '../../../context/SiteDataContext';
import { NpsBenchmarks } from './nps/NpsBenchmarks';
import { NpsByCourse } from './nps/NpsByCourse';
import { NpsHeader } from './nps/NpsHeader';
import { NpsScale } from './nps/NpsScale';
import { NpsTrendAndSatisfaction } from './nps/NpsTrendAndSatisfaction';
import { EMPTY_ANSWER, calcNPS, countOf, courseBreakdown, satisfactionScore, trendBars, type NpsPeriod } from './nps/npsRules';
import { useNpsSummary } from './nps/useNpsSummary';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
interface Props { notify: NotifyFn; }

// «لوحة NPS»: the rules are in nps/npsRules.ts, the counts (from the database over every client, not the first 500 the screen used to hold) in nps/useNpsSummary.ts.
const NpsDashboardTab: React.FC<Props> = () => {
  const { courses } = useSiteData();
  const [selectedCourse, setSelectedCourse] = useState<string>('all');
  const [period, setPeriod] = useState<NpsPeriod>('month');
  const { answer, failed } = useNpsSummary(period, selectedCourse);

  const split = answer ?? EMPTY_ANSWER;
  const total = countOf(split);
  const nps = calcNPS(split.promoters, split.passives, split.detractors);
  const breakdown = useMemo(() => courseBreakdown(courses, split), [courses, split]);
  const trend = useMemo(() => trendBars(split), [split]);
  // Every course of the catalogue, the ones with subscribers in the answer first: the first twenty of the catalogue were old short courses and the
  // diplomas were missing (live test, 17 Dec 2026).
  const pickerCourses = useMemo(() => {
    const counted = new Map(split.courses.map(row => [row.courseId, countOf(row)]));
    return [...courses].sort((a, b) => (counted.get(b.id) || 0) - (counted.get(a.id) || 0));
  }, [courses, split]);

  return (
    <div className="space-y-5" dir="rtl">
      {failed && <div role="alert" className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">تعذر تحميل لوحة NPS — الأرقام المعروضة غير محدّثة.</div>}
      <NpsHeader nps={nps} promoters={split.promoters} passives={split.passives} detractors={split.detractors} total={total} />
      <NpsScale nps={nps} />

      {/* Filters + Stats */}
      <div className="flex flex-wrap gap-3 items-center">
        <select value={period} onChange={e => setPeriod(e.target.value as NpsPeriod)}
          className="border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none">
          <option value="month">آخر 30 يوم</option>
          <option value="quarter">آخر 3 أشهر</option>
          <option value="year">آخر سنة</option>
        </select>
        <select value={selectedCourse} onChange={e => setSelectedCourse(e.target.value)}
          className="border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none">
          <option value="all">كل الكورسات</option>
          {pickerCourses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        <div className="mr-auto flex items-center gap-2 text-sm text-gray-500">
          <Users size={14} /> {total.toLocaleString('ar-EG-u-nu-latn')} مشترك اشتركوا في الفترة (تقدير من حالة الاشتراك)
        </div>
      </div>

      <NpsTrendAndSatisfaction trend={trend} satisfaction={satisfactionScore(split)} promoters={split.promoters} passives={split.passives} detractors={split.detractors} total={total} />
      {breakdown.length > 0 && <NpsByCourse rows={breakdown} />}
      <NpsBenchmarks />
    </div>
  );
};

export default NpsDashboardTab;
