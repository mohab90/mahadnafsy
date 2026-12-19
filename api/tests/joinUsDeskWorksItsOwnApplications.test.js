'use strict';
// «تواصل» and «تقييم» on a join-us application were refused to customer service, whose own inbox it is (97 of 154 and 20 of 81 refused,
// 9 Dec 2026 report, code item 5). The desk that may change an application (manage_join_us) may call and decide on it too; HR keeps it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { requireRecruiting } = require('../lib/branchHr');

const run = (permissions, role = 'CUSTOMER_SERVICE') => {
  let nexted = false;
  let status = null;
  const req = { staffRecord: { role, permissions_json: JSON.stringify(permissions) } };
  const res = { status(code) { status = code; return { json: () => undefined }; } };
  requireRecruiting(['manage_join_us', 'manage_hr'])(req, res, () => { nexted = true; });
  return { nexted, status, reach: req.recruitReach };
};

test('the join-us desk passes the recruiting gate with manage_join_us, HR with manage_hr, others are refused', () => {
  assert.equal(run(['manage_join_us']).nexted, true);
  assert.deepEqual(run(['manage_join_us']).reach, { all: true });
  assert.equal(run(['manage_hr']).nexted, true);
  const refused = run(['view_join_us']);
  assert.equal(refused.nexted, false);
  assert.equal(refused.status, 403);
});

test('the call, the decision and the first call on an application go through the join-us gate', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'hr', 'recruitment-workflow.js'), 'utf8');
  for (const action of ['contact', 'evaluate', 'first-call']) {
    assert.match(source, new RegExp(`router\\.post\\('/api/admin/join-us/:id/${action}', \\.\\.\\.workJoinUs,`), action);
  }
  assert.match(source, /requireAnyPermission\('manage_join_us', 'manage_recruitment', 'branch_hr'\)/);
});
