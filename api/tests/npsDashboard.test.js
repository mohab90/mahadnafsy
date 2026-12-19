'use strict';
// «لوحة NPS» (رضا العملاء): the score, its words and colours, the satisfaction, the trend and the course breakdown, pinned with known counts; and the parts drawn from them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const rules = renderAdmin('admin/pages/dashboard/tabs/nps/npsRules.ts');
const header = renderAdmin('admin/pages/dashboard/tabs/nps/NpsHeader.tsx', { automaticJsx: true });
const byCourse = renderAdmin('admin/pages/dashboard/tabs/nps/NpsByCourse.tsx', { automaticJsx: true });
const trendView = renderAdmin('admin/pages/dashboard/tabs/nps/NpsTrendAndSatisfaction.tsx', { automaticJsx: true });
const clean = html => html.replace(/<!-- -->/g, '');
const skip = !rules && 'admin dependencies are not installed';

test('the score is promoters minus detractors as a percent of everyone, and nobody is zero', { skip }, () => {
  const { calcNPS } = rules.module;
  assert.equal(calcNPS(0, 0, 0), 0);
  assert.equal(calcNPS(10, 0, 0), 100); assert.equal(calcNPS(0, 0, 10), -100); assert.equal(calcNPS(0, 10, 0), 0);
  assert.equal(calcNPS(6, 3, 1), 50); assert.equal(calcNPS(1, 1, 1), 0); assert.equal(calcNPS(2, 0, 1), 33); assert.equal(calcNPS(1, 0, 2), -33);
});

test('the words change at 70, 50 and 30, as the benchmarks card says (and the colour at 50, 20, 0)', { skip }, () => {
  // 17 Dec 2026: the header called 0 «مقبول» while the benchmarks under it said below 30 is «يحتاج تحسين» — one list now (NPS_BANDS).
  const { npsLook, barColor, NPS_BANDS } = rules.module;
  const labels = [[100, 'ممتاز'], [70, 'ممتاز'], [69, 'جيد جداً'], [50, 'جيد جداً'], [49, 'جيد'], [30, 'جيد'], [29, 'يحتاج تحسين'], [0, 'يحتاج تحسين'], [-1, 'يحتاج تحسين'], [-100, 'يحتاج تحسين']];
  for (const [score, label] of labels) assert.equal(npsLook(score).label, label, String(score));
  assert.deepEqual(NPS_BANDS.map(band => band.label), ['ممتاز', 'جيد جداً', 'جيد', 'يحتاج تحسين']);
  assert.match(npsLook(50).text, /green/); assert.match(npsLook(49).text, /yellow/); assert.match(npsLook(20).text, /yellow/); assert.match(npsLook(19).text, /orange/); assert.match(npsLook(0).text, /orange/); assert.match(npsLook(-1).text, /red/);
  assert.deepEqual([50, 20, 0, -1].map(barColor), ['#22c55e', '#eab308', '#f97316', '#ef4444']);
});

test('the arrow and the bars sit on the −100…100 scale, the arrow kept off the two ends', { skip }, () => {
  const { scalePosition, barWidth, barHeight } = rules.module;
  assert.equal(scalePosition(0), 50); assert.equal(scalePosition(-100), 2); assert.equal(scalePosition(100), 98); assert.equal(scalePosition(60), 80);
  assert.equal(barWidth(-100), 0); assert.equal(barWidth(0), 50); assert.equal(barWidth(100), 100); assert.equal(barWidth(300), 100); assert.equal(barWidth(-300), 0);
  assert.equal(barHeight(50, 100), 50); assert.equal(barHeight(0, 100), 4, 'a zero month still shows a stub'); assert.equal(barHeight(-100, 100), 100);
});

test('satisfaction weighs promoters 5, passives 3.5, detractors 1.5, to one decimal', { skip }, () => {
  const { satisfactionScore, percentOf, countOf } = rules.module;
  assert.equal(satisfactionScore({ promoters: 0, passives: 0, detractors: 0 }), 0);
  assert.equal(satisfactionScore({ promoters: 4, passives: 0, detractors: 0 }), 5);
  assert.equal(satisfactionScore({ promoters: 0, passives: 0, detractors: 3 }), 1.5);
  assert.equal(satisfactionScore({ promoters: 1, passives: 1, detractors: 1 }), 3.3);
  assert.equal(percentOf(1, 3), 33); assert.equal(percentOf(5, 0), 0); assert.equal(countOf({ promoters: 1, passives: 2, detractors: 3 }), 6);
});

test('the trend reads months as m/yy and the breakdown keeps the eight courses with the most subscribers, best first', { skip }, () => {
  const { trendBars, courseBreakdown, npsQuery, BREAKDOWN_COURSES } = rules.module;
  const answer = { promoters: 0, passives: 0, detractors: 0,
    trend: [{ month: '2026-09', promoters: 3, passives: 0, detractors: 1 }, { month: '2026-11', promoters: 0, passives: 0, detractors: 0 }],
    courses: [{ courseId: 'c1', promoters: 1, passives: 0, detractors: 3 }, { courseId: 'c2', promoters: 5, passives: 1, detractors: 0 }, { courseId: 'c9', promoters: 9, passives: 0, detractors: 0 }] };
  assert.deepEqual(trendBars(answer), [{ label: '9/26', nps: 50, count: 4 }, { label: '11/26', nps: 0, count: 0 }]);
  const courses = [{ id: 'c1', title: 'أ' }, { id: 'c2', title: 'ب' }, { id: 'c3', title: 'ج' }];
  assert.deepEqual(courseBreakdown(courses, answer).map(r => [r.course.id, r.nps, r.count]), [['c9', 100, 9], ['c2', 83, 6], ['c1', -50, 4]], 'c3 has no answers; c9 is kept though not in the catalogue');
  assert.equal(courseBreakdown(courses, answer)[0].course.title, 'كورس مش في الكتالوج');
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `k${i}`, title: `k${i}` }));
  const wide = { promoters: 0, passives: 0, detractors: 0, trend: [], courses: many.map((c, i) => ({ courseId: c.id, promoters: i + 1, passives: 0, detractors: 0 })) };
  const kept = courseBreakdown([], wide).map(r => r.course.id).sort();
  assert.equal(kept.length, BREAKDOWN_COURSES);
  assert.ok(!kept.includes('k0') && kept.includes('k11'), 'the courses with the most subscribers, whatever the catalogue order');
  assert.equal(npsQuery('month', 'all'), 'period=month'); assert.equal(npsQuery('year', 'c-1'), 'period=year&courseId=c-1');
});

test('the header says the score, its word and each group with its share; with nobody it says zero everywhere', { skip: skip || !header }, () => {
  const { NpsHeader } = header.module;
  const draw = props => clean(header.markup(header.React.createElement(NpsHeader, props)));
  const full = draw({ nps: 50, promoters: 6, passives: 3, detractors: 1, total: 10 });
  assert.match(full, />50</); assert.match(full, /جيد جداً/); assert.match(full, /6 <span[^>]*>\(60%\)/); assert.match(full, /from-green-600/);
  const empty = draw({ nps: 0, promoters: 0, passives: 0, detractors: 0, total: 0 });
  assert.match(empty, /مفيش بيانات/); assert.match(empty, /\(0%\)/); assert.match(empty, /from-orange-600/);
  assert.doesNotMatch(full, /Net Promoter Score/); assert.match(full, /مش ردود العملاء/);
  assert.match(draw({ nps: -20, promoters: 0, passives: 0, detractors: 4, total: 4 }), /يحتاج تحسين/);
});

test('the course bars, the trend and the satisfaction stars are drawn from the counts', { skip: skip || !byCourse || !trendView }, () => {
  const rows = [{ course: { id: 'c2', title: 'الإرشاد' }, nps: 83, count: 6, promoters: 5, detractors: 0 }, { course: { id: 'c1', title: 'الأسرة' }, nps: -50, count: 4, promoters: 1, detractors: 3 }];
  const html = clean(byCourse.markup(byCourse.React.createElement(byCourse.module.NpsByCourse, { rows })));
  assert.ok(html.indexOf('الإرشاد') < html.indexOf('الأسرة')); assert.match(html, /6 مشترك/); assert.match(html, /width:91\.5%/); assert.match(html, /width:25%/); assert.match(html, /#22c55e/); assert.match(html, /#ef4444/);
  const trend = [{ label: '9/26', nps: 50, count: 4 }, { label: '10/26', nps: -25, count: 4 }];
  const view = clean(trendView.markup(trendView.React.createElement(trendView.module.NpsTrendAndSatisfaction, { trend, satisfaction: 3.3, promoters: 1, passives: 1, detractors: 1, total: 3 })));
  assert.match(view, /9\/26/); assert.match(view, /10\/26/); assert.match(view, /معدل الرضا: 3\.3\/5/); assert.match(view, /#ef4444/);
});

test('the NPS page says its scope; the course picker lists every course, the counted ones first; the lecturers list says when nobody rated', () => {
  const { read } = require('./support/repo');
  const tab = read('admin/pages/dashboard/tabs/NpsDashboardTab.tsx');
  assert.doesNotMatch(tab, /courses\.slice\(0, PICKER_COURSES\)/);
  assert.match(tab, /pickerCourses\.map/);
  assert.match(tab, /تقدير من حالة الاشتراك/);
  assert.match(read('admin/pages/dashboard/tabs/nps/NpsBenchmarks.tsx'), /NPS_BANDS\.map/);
  const lecturers = read('admin/pages/dashboard/tabs/courses/CourseInstructorsPanel.tsx');
  assert.match(lecturers, /Number\(row\.rating\) > 0 \? row\.rating : <span[^>]*>لا يوجد تقييم/);
  assert.match(lecturers, /sharedOrder\(row\.sortOrder\) \? ' \(مكرر\)'/);
});
