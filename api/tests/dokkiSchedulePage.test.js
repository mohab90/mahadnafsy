'use strict';

// «في صفحه جدول الدقي ليه بيظهر دول كدا … اخفيهم مبوظين شغل التصميم … عند نشوي
// مسئول الفرع ليه بيظهرلها ايرور عند اضافه عميل في الروند … خلي تصميم الجدول
// علي اد الصفحه ميبقاش في سكرول يمين وشمال … ✓ اشتغلت ✗ ماشتغلتش خليهم جمب بعض
// … لون العملاء داخل الروند … خلفيتهم مختلفه … بعض الارقام التحليله في اعلي
// الصفحه عن الدقي» (1 Oct 2026).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, read } = require('./support/repo');


// The schedule's own helpers, bundled on the spot, so the figures are computed
// rather than read. Skipped where the admin's packages are not installed.
function loadScheduleUtils() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin/pages/dashboard/tabs/daqqi/daqqiScheduleUtils.ts')],
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent',
    nodePaths: [path.join(ROOT, 'admin', 'node_modules')],
    define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
const utils = loadScheduleUtils();

const seat = (subscriberId, amountPaid = 0) => ({ subscriberId, name: subscriberId, phone: '', bookedAt: '2026-09-21', amountPaid });
const round = (courseId, status, attendees, extra = {}) => ({ courseId, status, attendees, postponedWeeks: [], heldWeeks: [], ...extra });

// The two figures that count clients — how many the branch has and how many wait for a seat — are the server's
// (api/lib/dokkiClients.js overviewOf, pinned in dokkiClients.test.js); what is left of the strip is the rounds'.
test('the branch in numbers: who is placed, the week\'s lectures, the open rounds\' money', { skip: !utils }, () => {
  const WEEK = '2026-09-28';
  const rounds = [
    round('c1', 'active', [seat('placed', 1500), seat('half', 500)], { heldWeeks: [WEEK] }),
    round('c1', 'active', [], { postponedWeeks: [WEEK] }),
    round('c1', 'new', []),
    round('c2', 'active', []),
    round('c3', 'finished', [seat('done', 3000)]),
    round('c3', undefined, []),
  ];
  const overview = utils.daqqiOverview({ rounds, weekKey: WEEK, priceOf: id => ({ c1: 2000, c2: 1000, c3: 3000 }[id] || 0) });
  assert.equal(overview.placed, 2);
  assert.deepEqual(overview.rounds, { active: 3, fresh: 2, finished: 1 });
  assert.deepEqual(overview.week, { held: 1, postponed: 1, unanswered: 1, overdue: 0 });
  // Open rounds only: the finished round's 3,000 is not «محصّل الروندات المفتوحة».
  assert.equal(overview.collected, 2000);
  assert.equal(overview.remaining, 2000, 'two seats at 2,000 less the 2,000 paid');
});

test('past weeks of the running rounds nobody marked a week after their day are counted above the schedule: the lecturer\'s fee waits on them', { skip: !utils }, () => {
  const daysAgo = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
  const marked = utils.roundMarks({ startDate: daysAgo(23), postponedWeeks: [], heldWeeks: [] }).sessions.map(session => session.week);
  const rounds = [
    round('c1', 'active', [], { startDate: daysAgo(23) }),                       // 23, 16 and 9 days ago: three weeks more than a week past, unmarked
    round('c1', 'active', [], { startDate: daysAgo(23), heldWeeks: marked }),   // every week marked
    round('c2', 'finished', [], { startDate: daysAgo(60) }),                     // a finished round asks nothing
  ];
  assert.equal(utils.daqqiOverview({ rounds, weekKey: 'x', priceOf: () => 0 }).week.overdue, 3);
});

test('the strip stands where the «سكّن N» list stood', () => {
  const page = read('admin/pages/dashboard/tabs/DaqqiScheduleTab.tsx');
  assert.match(page, /<DaqqiOverviewStrip overview=\{overview\} clients=\{seats\?\.clients \?\? null\} waiting=\{seats\?\.waiting \?\? null\} waitingOld=\{seats\?\.waitingOld \?\? 0\}/);
  assert.doesNotMatch(page, /unplacedByRound/);
  assert.doesNotMatch(page, /عملاء حاجزين ومش مسكّنين في روند/);
  const strip = read('admin/pages/dashboard/tabs/daqqi/DaqqiOverviewStrip.tsx');
  assert.ok(strip.includes('`عملاء ${physicalBranch.label}`'), 'the branch\'s clients');
  for (const label of ['مسكّنين في روندات', 'حاجزين ومش مسكّنين', 'روندات شغالة', 'محاضرات الأسبوع ده', 'محصّل الروندات المفتوحة']) {
    assert.ok(strip.includes(`'${label}'`), label);
  }
});

test('a client with no number of their own is seated like any other', () => {
  const route = read('api/routes/daqqi-rounds.js');
  // daqqi_attendees.phone is NOT NULL; 138 Dokki clients have none.
  assert.ok(route.includes("SELECT ?,s.id,?,s.name,COALESCE(NULLIF(s.phone,''), NULLIF(s.whatsapp,''), ''),?,"));
  assert.doesNotMatch(route, /SELECT \?,s\.id,\?,s\.name,s\.phone,\?,/);
  const row = read('admin/pages/dashboard/tabs/daqqi/DaqqiRoundRow.tsx');
  // The number sits under the name; a client with none gets a small red dash, not a sentence, and has no WhatsApp to press.
  assert.match(row, /: <span className="text-\[11px\] font-bold leading-none text-red-400" title="العميل من غير رقم" aria-label="من غير رقم">—<\/span>/);
  assert.match(row, /const waHref = waLink\(a\.phone\);/);
  assert.match(row, /\{waHref \? \(\s*<a title="واتساب" href=\{waHref\}/);
  assert.match(row, /<span title="العميل من غير رقم"/);
});

test('the save seats exactly whom the dialog offered, and says so', () => {
  const page = read('admin/pages/dashboard/tabs/DaqqiScheduleTab.tsx');
  // The ids ticked, less whoever already sits in the round, read from the server by id: the branch's list is not here.
  assert.match(page, /const alreadyIn = new Set\(round\.attendees\.map\(attendee => attendee\.subscriberId\)\);\s+let newSubs: SubscriberItem\[\];\s+try \{\s+newSubs = await fetchClientsByIds\(\[\.\.\.daqqiAddClientsSel\]\.filter\(id => !alreadyIn\.has\(id\)\)\);/);
  assert.doesNotMatch(page, /daqqiSubs|ctxSubscribers/);
  assert.match(page, /notify\('success', `اتسكّن \$\{newSubs\.length\.toLocaleString\('ar-EG-u-nu-latn'\)\} عميل في روند/);
});

test('the table is eleven columns at the page\'s width, not thirteen over 1,050px', () => {
  const page = read('admin/pages/dashboard/tabs/DaqqiScheduleTab.tsx');
  const table = page.slice(page.indexOf('<table className="w-full table-fixed'), page.indexOf('</thead>', page.indexOf('<table className="w-full table-fixed')));
  // The last column holds the round's icons and the week's two answers on ONE line, so it is the widest.
  // On a phone each round is a card of its own (data-round-cards, admin/index.css; 2 Dec 2026), so the automatic stack leaves this table alone.
  assert.match(table, /^<table className="w-full table-fixed text-sm min-w-\[1100px\] xl:min-w-0" data-table-id="daqqi-schedule" data-no-stack data-round-cards>/);
  assert.doesNotMatch(page, /min-w-\[1050px\]/);
  const shares = [...table.matchAll(/<col className="w-\[(\d+)%\]" \/>/g)].map(match => Number(match[1]));
  // Eleven since the hall got a column of its own («خلي عمود القاعه عمود لوحده»).
  assert.equal(shares.length, 11);
  assert.equal(shares.reduce((sum, share) => sum + share, 0), 100);
  assert.equal((table.match(/<th /g) || []).length, 11);
  assert.match(table, /الميعاد<\/th>\s*<th[^>]*>القاعة<\/th>/);
  // «المحصّل» and «المتبقي» apart, as asked on 30 Sep.
  assert.match(table, /المحصّل<\/th>\s*<th[^>]*>المتبقي<\/th>/);
  const row = read('admin/pages/dashboard/tabs/daqqi/DaqqiRoundRow.tsx');
  const summary = row.slice(row.indexOf('<React.Fragment'), row.indexOf('{isExpanded && ('));
  assert.equal((summary.match(/<td /g) || []).length, 11, 'a cell for every heading');
  assert.match(row, /<td colSpan=\{11\} /);
  assert.doesNotMatch(row, /min-w-\[100px\]/);
});

test('the lectures sit behind one button in the actions column, and the open round\'s clients on their own ground', () => {
  const row = read('admin/pages/dashboard/tabs/daqqi/DaqqiRoundRow.tsx');
  const button = read('admin/pages/dashboard/tabs/daqqi/DaqqiLecturesButton.tsx');
  // 4 Dec 2026, the owner: no chips in the lecture column — one «المحاضرات» button among the actions, the weeks answered in its dialog, «اشتغلت» first.
  const actions = row.slice(row.indexOf('data-cell="actions"'));
  assert.match(actions, /<DaqqiLecturesButton round=\{round\} onMark=\{handleDaqqiMarkWeek\} \/>/);
  assert.doesNotMatch(row.slice(row.indexOf('data-cell="lecture"'), row.indexOf('data-cell="collected"')), /DaqqiLecturesButton|DaqqiWeekStrip/);
  assert.ok(button.indexOf('mark(session.week, true)') < button.indexOf('mark(session.week, false)'));
  assert.match(row, /<td colSpan=\{11\} className="border-b border-sky-200 border-r-4 border-r-sky-400 bg-sky-50 px-4 py-3">/);
  assert.match(row, /isExpanded \? 'bg-sky-100\/70' : index % 2 \? 'bg-gray-50' : 'bg-white'/);
  assert.doesNotMatch(row, /<td colSpan=\{13\} className="bg-gray-50/);
});
