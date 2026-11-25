'use strict';
/**
 * The certificates desk (admin/pages/dashboard/tabs/CertRequestsTab.tsx) was 586 lines with 17 pieces of state: its stages, its filters, its query, its card's
 * figures and its Excel row were all written in the component. They are a model (cert-requests/certRequestModel.ts), a data hook, a card, a filter row and the
 * edit dialog now. The rules are run here, and the card and the filter row are drawn for real.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { bundle } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');

global.localStorage = global.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
const model = bundle('admin/pages/dashboard/tabs/cert-requests/certRequestModel.ts');
const skip = !model && 'admin dependencies are not installed here';

const row = (over = {}) => ({
  id: 'r1', subscriberId: 's1', subscriberName: 'منى أحمد', subscriberPhone: '01012345678', clientCode: 'C-100', branch: 'ONLINE_EGYPT', ownerName: 'نشوى',
  courseId: 'c1', courseTitle: 'علم نفس متكامل', type: 'american_board', customName: null, nameAr: 'منى أحمد علي', nameEn: 'Mona Ahmed Ali', nationality: 'egyptian',
  idNumber: '29001010101010', status: 'paid', price: 900, paid: 900, remaining: 0, courseStartDate: '2026-10-01', courseEndDate: '2026-11-01',
  suggestedStart: null, suggestedEnd: null, systemPrice: 900, complete: true, feePaid: true, coursePaid: { met: true, percent: 100, paid: 3000, price: 3000 }, due: 900,
  nameSuggested: null, currency: 'EGP', collectionParty: 'cash، vodafone_cash', note: null, adminNote: null, requestedAt: '2026-11-10T10:00:00Z', issuedAt: null,
  personalPhotoUrl: null, idPhotoUrl: null, ...over,
});

test('a request goes back one step along its way, and an unpaid one has nowhere to go back to', { skip }, () => {
  const { stepBack } = model;
  assert.equal(stepBack('paid'), null, 'the first stage');
  assert.equal(stepBack('not_sent'), null, '«تحت المراجعة» is the same stage as paid');
  assert.equal(stepBack('in_progress'), 'paid');
  assert.equal(stepBack('issued'), 'in_progress');
  assert.equal(stepBack('in_warehouse'), 'issued', '«في المخزن» comes after the certificate is in the company');
  assert.equal(stepBack('at_branch'), 'in_warehouse');
  assert.equal(stepBack('shipped'), 'at_branch');
  assert.equal(stepBack('delivered'), 'shipped');
  assert.equal(stepBack('returned'), 'shipped', 'a returned one goes back to shipped, as before 18 Nov (the owner did not agree to «delivered»)');
  assert.equal(stepBack('pending'), null);
  assert.equal(stepBack('priced'), null);
  assert.equal(stepBack('something_new'), null, 'a status the desk does not know is not moved');
});

test('the status filter stands for both unpaid statuses and for «تحت المراجعة» as paid and not_sent', { skip }, () => {
  const { STATUS_FILTERS, PAID_STAGES, UNPAID, STATUS_META } = model;
  assert.equal(STATUS_FILTERS.length, 1 + 4 + PAID_STAGES.length, 'unpaid, where its money stands (four), then every stage a paid request can be in');
  assert.deepEqual(STATUS_FILTERS.filter(item => item.payState).map(item => item.payState), ['awaiting', 'partial', 'rejected', 'none']);
  assert.deepEqual(STATUS_FILTERS.find(item => item.key === 'unpaid').match, UNPAID);
  assert.deepEqual(STATUS_FILTERS.find(item => item.key === 'paid').match, ['paid', 'not_sent']);
  assert.deepEqual(STATUS_FILTERS.find(item => item.key === 'shipped').match, ['shipped']);
  for (const item of STATUS_FILTERS) assert.ok(item.label && item.match.every(status => STATUS_META[status]), `${item.key} has a label and known statuses`);
  assert.equal(STATUS_META.pending.label, STATUS_META.priced.label, 'unpaid reads one way whatever it is called inside');
});

test('the query carries the page and the era, and only the filters that are set', { skip }, () => {
  const { requestQuery } = model;
  const none = { page: 1, era: 'new', searchText: '', type: 'all', status: 'all', branch: '', owner: '', party: '' };
  assert.equal(requestQuery(none).toString(), 'page=1&era=new');
  assert.equal(requestQuery({ ...none, status: 'unpaid' }).get('statuses'), 'pending,priced');
  assert.equal(requestQuery({ ...none, status: 'paid' }).get('statuses'), 'paid,not_sent');
  const awaiting = requestQuery({ ...none, status: 'unpaid_awaiting' });
  assert.deepEqual([awaiting.get('statuses'), awaiting.get('payState')], ['pending,priced', 'awaiting']);
  assert.equal(model.countOfStatuses({ pending: 3, priced: 4, pay_awaiting: 2 }, ['pending', 'priced'], 'awaiting'), 2);
  assert.equal(model.countOfStatuses({ pending: 3, priced: 4 }, ['pending', 'priced']), 7);
  assert.equal(model.statusMetaOf({ status: 'priced', payState: 'partial' }).label, 'مدفوع جزء ومتأكد');
  assert.equal(model.statusMetaOf({ status: 'shipped', payState: null }).label, model.STATUS_META.shipped.label);
  assert.equal(requestQuery({ ...none, status: 'delivered' }).get('statuses'), 'delivered');
  assert.equal(requestQuery({ ...none, status: 'lost' }).get('statuses'), 'lost', 'a status that is not in the list is passed on as it is');
  const all = requestQuery({ page: 3, era: 'old', searchText: 'منى', type: 'american_board', status: 'unpaid', branch: 'ONLINE_EGYPT', owner: 'نشوى', party: 'cash' });
  assert.deepEqual([...all.keys()], ['page', 'era', 'q', 'types', 'statuses', 'branch', 'owner', 'party']);
  // 25 Nov 2026: several types at once — remembered as one text, sent as `types=a,b`; 'all' and an empty choice are every type.
  assert.equal(all.get('types'), 'american_board');
  assert.equal(requestQuery({ ...none, type: 'ain_shams,national_council' }).get('types'), 'ain_shams,national_council');
  assert.equal(requestQuery({ ...none, type: '' }).has('types'), false);
  const { typesOfFilter, filterOfTypes } = model;
  assert.deepEqual(typesOfFilter('all'), []);
  assert.deepEqual(typesOfFilter('a,b,a'), ['a', 'b']);
  assert.equal(filterOfTypes(new Set()), 'all');
  assert.equal(filterOfTypes(['a', 'b']), 'a,b');
  assert.equal(all.get('page'), '3');
  assert.equal(all.get('era'), 'old');
  assert.equal(all.get('q'), 'منى');
});

test('who manages certificates: the administration and the branch managers, whatever case the role is stored in', { skip }, () => {
  const { canManageCertificates } = model;
  assert.equal(canManageCertificates(true, undefined), true);
  for (const role of ['manager', 'online_manager', 'daqqi_manager', 'tagamoa_manager', 'sales_collection_manager', 'ONLINE_MANAGER']) assert.equal(canManageCertificates(false, role), true, role);
  for (const role of ['sales', 'collection', 'support', 'reception_daqqi', '', null, undefined]) assert.equal(canManageCertificates(false, role), false, String(role));
});

test('a card shows the price this client owes, how much of it is paid (never more than all), and the dates stated or suggested', { skip }, () => {
  const { cardFigures } = model;
  assert.deepEqual(cardFigures(row({ due: 800, systemPrice: 900, price: 1000, paid: 400 })), { price: 800, share: 50, start: '2026-10-01', end: '2026-11-01' }, 'what this client owes comes first');
  assert.equal(cardFigures(row({ due: null, systemPrice: 900, price: 1000 })).price, 900, 'then the price list’s');
  assert.equal(cardFigures(row({ due: null, systemPrice: null, price: 1000 })).price, 1000, 'then the request’s own');
  assert.equal(cardFigures(row({ due: null, systemPrice: null, price: null })).price, null);
  assert.equal(cardFigures(row({ due: null, systemPrice: null, price: null })).share, 0, 'no price, no share');
  assert.equal(cardFigures(row({ due: 100, paid: 250 })).share, 100, 'an overpayment does not draw a bar wider than its box');
  assert.equal(cardFigures(row({ due: 0, paid: 0 })).share, 0, 'a price of zero is not a division');
  const suggested = cardFigures(row({ courseStartDate: null, courseEndDate: null, suggestedStart: '2026-09-01', suggestedEnd: '2026-10-01' }));
  assert.deepEqual([suggested.start, suggested.end], ['2026-09-01', '2026-10-01'], 'until typed, the round’s dates are shown');
});

test('the lists of the filters: branches once each, parties split and sorted, counts added up over the statuses', { skip }, () => {
  const { branchesOf, partiesOf, countOfStatuses, hasActiveFilters } = model;
  assert.deepEqual(branchesOf(['ONLINE_EGYPT', 'online-egypt', 'DAQQI', '']), ['ONLINE_EGYPT', 'DAQQI'].map(key => branchesOf([key])[0]));
  assert.deepEqual(branchesOf([]), []);
  assert.deepEqual(partiesOf([{ collectionParty: 'vodafone_cash، cash' }, { collectionParty: 'cash' }, { collectionParty: null }, { collectionParty: '' }]), ['cash', 'vodafone_cash']);
  assert.deepEqual(partiesOf([]), []);
  assert.equal(countOfStatuses({ pending: 3, priced: 2, paid: 10 }, ['pending', 'priced']), 5);
  assert.equal(countOfStatuses({}, ['pending', 'priced']), 0);
  const none = { search: '', type: 'all', status: 'all', branch: '', owner: '', party: '' };
  assert.equal(hasActiveFilters(none), false);
  for (const set of [{ search: 'x' }, { type: 'a' }, { status: 'paid' }, { branch: 'b' }, { owner: 'o' }, { party: 'p' }]) assert.equal(hasActiveFilters({ ...none, ...set }), true, JSON.stringify(set));
  assert.equal(hasActiveFilters({ ...none, type: 'a,b' }), true);
  assert.equal(hasActiveFilters({ ...none, type: '' }), false, 'an emptied choice is no filter');
});

test('the edit starts from what the request says, in the capitals the server stores, and says what it changed', { skip }, () => {
  const { draftOf, editResultText } = model;
  const draft = draftOf(row({ nameAr: null, nameSuggested: 'منى أحمد علي', nationality: 'saudi_resident', price: null, paid: 0, courseId: null }));
  assert.equal(draft.nameAr, 'منى أحمد علي', 'the client’s own name when none was typed');
  assert.equal(draft.type, 'AMERICAN_BOARD');
  assert.equal(draft.nationality, 'SAUDI_RESIDENT');
  assert.equal(draft.price, '', 'no price typed is an empty box, not «null»');
  assert.equal(draft.paidAmount, '0');
  assert.equal(draft.courseId, '');
  assert.equal(draftOf(row({ nationality: null })).nationality, '');
  assert.equal(editResultText(['الاسم', 'السعر']), 'اتعدلت: الاسم، السعر');
  assert.equal(editResultText([]), 'مفيش تغيير');
  assert.equal(editResultText(undefined), 'مفيش تغيير');
});

test('the Excel row is the whole row of the client, ending with the picture links', { skip }, () => {
  const { certificateExportRow, CERT_EXPORT_COLUMNS } = model;
  const out = certificateExportRow(row({ personalPhotoUrl: 'https://drive.example/p', idPhotoUrl: 'https://drive.example/i' }), 'البورد الأمريكي');
  assert.equal(out.client, 'منى أحمد');
  assert.equal(out.type, 'البورد الأمريكي');
  assert.equal(out.status, 'تحت المراجعة');
  assert.equal(out.nationality, '🇪🇬 مصري');
  assert.equal(out.price, 900);
  assert.equal(out.party, 'نقدي، فودافون كاش', 'the parties are named, not coded');
  assert.equal(out.requestedAt, '2026-11-10');
  assert.equal(out.personalPhoto, 'https://drive.example/p');
  for (const column of CERT_EXPORT_COLUMNS) assert.ok(column.key in out, `${column.key} is a column and has a value`);
  const bare = certificateExportRow(row({ due: null, systemPrice: null, price: null, nameAr: null, nameSuggested: 'اسم مقترح', remaining: null, nationality: 'martian', status: 'weird', courseTitle: null, clientCode: null }), 'x');
  assert.equal(bare.price, '');
  assert.equal(bare.remaining, '');
  assert.equal(bare.nameAr, 'اسم مقترح');
  assert.equal(bare.nationality, 'martian', 'a nationality the list does not know is written as it came');
  assert.equal(bare.status, 'في انتظار تأكيد الدفعة', 'a status the desk does not know reads as unpaid, as the card does');
  assert.equal(bare.course, '');
});

const drawn = (file, componentName, props) => {
  let r = null;
  try { r = renderAdmin(`admin/pages/dashboard/tabs/cert-requests/${file}`, { automaticJsx: true, external: ['react-router-dom'] }); } catch { r = null; }
  if (!r) return null;
  const { MemoryRouter } = require(path.join(__dirname, '..', '..', 'admin', 'node_modules', 'react-router-dom'));
  return r.markup(r.React.createElement(MemoryRouter, null, r.React.createElement(r.module[componentName], props)));
};
const noop = () => {};
const cardProps = (over = {}) => ({ row: row(), typeLabel: 'البورد الأمريكي', chosen: false, onToggle: noop, busy: false, canManage: true, canDelete: true, onStatus: noop, onComplete: noop, onEdit: noop, onRemove: noop, ...over });

test('a paid request’s card offers the stages and a step back; an unpaid one offers to pay what is left, and no stage', t => {
  const paid = drawn('CertRequestCard.tsx', 'CertRequestCard', cardProps({ row: row({ status: 'issued' }) }));
  if (paid === null) return t.skip('admin dependencies are not installed here');
  assert.match(paid, /aria-label="حالة الشهادة"/, 'a select of the stages');
  assert.match(paid, /data-testid="cert-step-back"/);
  assert.match(paid, /رجّع الطلب خطوة لـ «في الجهة المسئولة»/);
  assert.match(paid, /مكتمل ✓/);
  assert.match(paid, /✓ الكورس 100%/);
  assert.match(paid, /✓ رسوم الشهادة/);
  assert.match(paid, /منى أحمد علي/);
  const unpaid = drawn('CertRequestCard.tsx', 'CertRequestCard', cardProps({ row: row({ status: 'pending', paid: 100, remaining: 800, complete: false, feePaid: false, coursePaid: { met: false, percent: 40, paid: 1200, price: 3000 } }) }));
  assert.doesNotMatch(unpaid, /aria-label="حالة الشهادة"/, 'no stage to move an unpaid request to');
  assert.doesNotMatch(unpaid, /cert-step-back/);
  assert.match(unpaid, /في انتظار تأكيد الدفعة/);
  assert.match(unpaid, /دفع 800/);
  assert.match(unpaid, /✗ الكورس 40%/);
  assert.match(unpaid, /✗ رسوم الشهادة/);
  assert.match(unpaid, /text-red-600">800</, 'what is left, in red');
});

test('a card says what is missing, who may edit and delete, and that a request with no name needs one', t => {
  const bare = drawn('CertRequestCard.tsx', 'CertRequestCard', cardProps({ row: row({ nameAr: null, nameEn: null, nameSuggested: null, courseTitle: null, idNumber: null, nationality: null }), canManage: false, canDelete: false }));
  if (bare === null) return t.skip('admin dependencies are not installed here');
  assert.match(bare, /من غير كورس/);
  assert.match(bare, /اسم فارغ — محتاج الاسم ثلاثي/);
  assert.match(bare, /ناقص:/);
  assert.match(bare, /تكملة البيانات/);
  assert.doesNotMatch(bare, /aria-label="تعديل الشهادة"/, 'editing is the managers’');
  assert.doesNotMatch(bare, /aria-label="حذف الشهادة"/, 'deleting is the owner’s list’s');
  const managerOnly = drawn('CertRequestCard.tsx', 'CertRequestCard', cardProps({ canManage: true, canDelete: false }));
  assert.match(managerOnly, /aria-label="تعديل الشهادة"/);
  assert.doesNotMatch(managerOnly, /aria-label="حذف الشهادة"/);
  const both = drawn('CertRequestCard.tsx', 'CertRequestCard', cardProps());
  assert.match(both, /aria-label="حذف الشهادة"/);
  assert.match(both, /aria-label="ملف العميل"/);
  const suggested = drawn('CertRequestCard.tsx', 'CertRequestCard', cardProps({ row: row({ nameAr: null, nameEn: null, nameSuggested: 'منى أحمد علي' }) }));
  assert.match(suggested, /\(من اسم العميل\)/);
});

test('a link a visitor typed is a web link on the card, never a script', t => {
  const html = drawn('CertRequestCard.tsx', 'CertRequestCard', cardProps({ row: row({ personalPhotoUrl: 'javascript:alert(1)', idPhotoUrl: 'https://drive.google.com/file/d/abc' }) }));
  if (html === null) return t.skip('admin dependencies are not installed here');
  assert.doesNotMatch(html, /href="javascript:/i);
  assert.match(html, /href="https:\/\/drive\.google\.com\/file\/d\/abc"/);
  assert.match(html, /صورة الهوية/);
});

test('the filter row offers «مسح» only when a filter is set, and shows the server’s count beside each status', t => {
  const base = {
    search: '', onSearch: noop, type: 'all', onType: noop, types: [{ key: 'american_board', label: 'البورد الأمريكي' }],
    status: 'all', onStatus: noop, everything: 12, countOf: match => match.length * 5, branch: '', onBranch: noop, branches: ['ONLINE_EGYPT'],
    owner: '', onOwner: noop, owners: ['نشوى'], party: '', onParty: noop, parties: ['cash'], onClear: noop,
  };
  const plain = drawn('CertRequestFilters.tsx', 'CertRequestFilters', base);
  if (plain === null) return t.skip('admin dependencies are not installed here');
  assert.doesNotMatch(plain, /مسح/);
  assert.match(plain, /كل الحالات \(12\)/);
  assert.match(plain, /في انتظار تأكيد الدفعة \(10\)/, 'both unpaid statuses stand in one entry');
  // 25 Nov 2026: the type is a choice of several (a closed list until clicked): the button says how many are chosen, or the one chosen with the server's count.
  assert.match(plain, /كل أنواع الشهادات/);
  const one = drawn('CertRequestFilters.tsx', 'CertRequestFilters', { ...base, type: 'american_board', typeCounts: { american_board: 3 } });
  assert.match(one, /البورد الأمريكي \(3\)/);
  assert.match(one, /مسح/);
  const two = drawn('CertRequestFilters.tsx', 'CertRequestFilters', { ...base, type: 'american_board,institute', types: [...base.types, { key: 'institute', label: 'شهادة المعهد' }] });
  assert.match(two, /كل أنواع الشهادات \(2\)/);
  assert.match(plain, /نشوى/);
  assert.match(plain, /نقدي/, 'a party by its name');
  const filtered = drawn('CertRequestFilters.tsx', 'CertRequestFilters', { ...base, owner: 'نشوى' });
  assert.match(filtered, /مسح/);
});
