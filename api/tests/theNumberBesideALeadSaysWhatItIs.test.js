'use strict';
// 6 Dec 2026, U6: a number stood beside each lead's name (10, 33…) and nothing said what it was — the live review asked whether it was an age. It is the lead's
// score out of 100, and the badge says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

test('the score badge names itself', { skip: renderAdmin('admin/pages/dashboard/tabs/leads/LeadScoreAndTimeline.tsx', { external: ['react-router-dom'] }) ? false : 'admin dependencies not installed' }, () => {
  const { module, React, markup } = renderAdmin('admin/pages/dashboard/tabs/leads/LeadScoreAndTimeline.tsx', { external: ['react-router-dom'] });
  const html = markup(React.createElement(module.ScoreBadge, { score: 33 }));
  assert.match(html, /title="تقييم الليد 33 من 100/);
  assert.match(html, />33</);
});
