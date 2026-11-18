'use strict';
// «التقييمات»: the filters, the averages and the lecturers' table of the desk's ratings screen, and the screen's two parts drawn with known ratings.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const rules = renderAdmin('admin/pages/dashboard/tabs/ratings/ratingsRules.ts');
const table = renderAdmin('admin/pages/dashboard/tabs/ratings/RatingsTable.tsx', { automaticJsx: true });
const card = renderAdmin('admin/pages/dashboard/tabs/ratings/RatingsSummary.tsx', { automaticJsx: true });
const skip = !rules && 'admin dependencies are not installed';

const rating = (id, scores, over = {}) => {
  const s = { instructor: 8, material: 8, delivery: 8, branchStaff: 8, ...scores };
  return { id, subscriberId: `s-${id}`, subscriberName: `عميل ${id}`, phone: '0100', clientCode: `C-${id}`, roundId: 'r1', roundCode: 'R1', branch: 'DAQQI', courseTitle: 'دورة', instructorName: 'د. هالة',
    scores: s, average: (s.instructor + s.material + s.delivery + s.branchStaff) / 4, note: null, by: 'منى', at: '2026-11-10T10:00:00Z', ...over };
};
const sample = () => [
  rating('1', { instructor: 10, material: 10, delivery: 10, branchStaff: 10 }),
  rating('2', { instructor: 6, material: 6, delivery: 6, branchStaff: 6 }, { instructorName: 'د. سامي', roundCode: 'R2', note: 'الصوت ضعيف' }),
  rating('3', { instructor: 2, material: 3, delivery: 4, branchStaff: 3 }, { instructorName: null, roundCode: null }),
];

test('the mean is to one decimal and nothing to average is zero', { skip }, () => {
  const { mean } = rules.module;
  assert.equal(mean([]), 0); assert.equal(mean([8, 9]), 8.5); assert.equal(mean([7, 8, 8]), 7.7);
});

test('mood, round and lecturer picks narrow the list; the search reads name, phone, code, course, note and round', { skip }, () => {
  const { filterRatings } = rules.module;
  const rows = sample();
  const none = { query: '', mood: '', round: '', lecturer: '' };
  assert.equal(filterRatings(rows, none).length, 3);
  assert.deepEqual(filterRatings(rows, { ...none, mood: 'راضي' }).map(r => r.id), ['1']);
  assert.deepEqual(filterRatings(rows, { ...none, mood: 'متوسط' }).map(r => r.id), ['2']);
  assert.deepEqual(filterRatings(rows, { ...none, mood: 'مستاء' }).map(r => r.id), ['3']);
  assert.deepEqual(filterRatings(rows, { ...none, round: 'R2' }).map(r => r.id), ['2']);
  assert.deepEqual(filterRatings(rows, { ...none, lecturer: 'د. هالة' }).map(r => r.id), ['1']);
  assert.deepEqual(filterRatings(rows, { ...none, query: '  الصوت ' }).map(r => r.id), ['2'], 'the note, trimmed');
  assert.deepEqual(filterRatings(rows, { ...none, query: 'c-3' }).map(r => r.id), ['3'], 'the client code, any case');
  assert.deepEqual(filterRatings(rows, { ...none, mood: 'راضي', round: 'R2' }), [], 'the picks add up');
  assert.deepEqual(filterRatings([rating('9', {}, { phone: null, note: null, courseTitle: null, clientCode: null })], { ...none, query: 'x' }), [], 'missing fields do not break the search');
});

test('the summary: overall, per question, the three moods, and the lecturers best first with the unnamed in one group', { skip }, () => {
  const { summarize, NO_LECTURER } = rules.module;
  const out = summarize(sample());
  assert.equal(out.average, 6.3); // (10 + 6 + 3) / 3 = 6.33
  assert.deepEqual(out.byQuestion.map(q => q.value), [6, 6.3, 6.7, 6.3]);
  assert.deepEqual(out.moods, [{ label: 'راضي', count: 1 }, { label: 'متوسط', count: 1 }, { label: 'مستاء', count: 1 }]);
  assert.deepEqual(out.lecturers.map(l => [l.name, l.value, l.count]), [['د. هالة', 10, 1], ['د. سامي', 6, 1], [NO_LECTURER, 2, 1]]);
  const empty = summarize([]);
  assert.equal(empty.average, 0); assert.deepEqual(empty.lecturers, []); assert.ok(empty.moods.every(m => m.count === 0));
  const two = summarize([rating('a', { instructor: 9 }), rating('b', { instructor: 6 })]);
  assert.deepEqual(two.lecturers.map(l => [l.name, l.value, l.count]), [['د. هالة', 7.5, 2]], 'one lecturer, both ratings');
});

test('the pickers offer the rounds and lecturers that came, sorted and once each; the period is the only thing the server is asked', { skip }, () => {
  const { filterOptions, ratingsQuery, RATINGS_SERVER_CAP } = rules.module;
  const options = filterOptions([...sample(), ...sample()]);
  assert.deepEqual(options.rounds, ['R1', 'R2']);
  assert.deepEqual(options.lecturers, ['د. سامي', 'د. هالة']);
  assert.equal(ratingsQuery('', ''), ''); assert.equal(ratingsQuery('2026-11-01', ''), '?from=2026-11-01'); assert.equal(ratingsQuery('2026-11-01', '2026-11-18'), '?from=2026-11-01&to=2026-11-18');
  assert.equal(RATINGS_SERVER_CAP, 2000);
});

test('the table draws a line per rating with its mood, and the delete only for who may', { skip: skip || !table }, () => {
  const { RatingsTable } = table.module;
  const draw = canDelete => table.markup(table.React.createElement(RatingsTable, { rows: sample(), canDelete, onOpenClient() {}, onRemove() {} }));
  const admin = draw(true);
  for (const text of ['عميل 1', 'عميل 3', 'روند R1', 'الصوت ضعيف', '😊', '😟', 'المحاضر', 'مسئولين الفرع']) assert.match(admin, new RegExp(text));
  assert.match(admin, /Trash2|lucide-trash/i, 'the administration sees the delete');
  assert.doesNotMatch(draw(false), /lucide-trash/i, 'everyone else does not');
});

test('the summary card says when the period holds more than the server sent, and shows a dash when nothing is shown', { skip: skip || !card }, () => {
  const { RatingsSummary } = card.module; const { summarize } = rules.module;
  const draw = (shownRows, loaded) => card.markup(card.React.createElement(RatingsSummary, { summary: summarize(shownRows), shownCount: shownRows.length, loaded, loading: false,
    mood: '', setMood() {}, lecturer: '', setLecturer() {}, onReload() {} }));
  assert.match(draw(sample(), 2000), /أحدث 2,000 تقييم بس/);
  assert.doesNotMatch(draw(sample(), 1999), /أحدث 2,000 تقييم بس/);
  assert.match(draw(sample(), 3), /المتوسط العام \(3 تقييم\)/);
  assert.match(draw([], 0), /—/);
});
