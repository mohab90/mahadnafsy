'use strict';
// 10 Dec 2026: 41 rows of the lead-ads sheets carry Meta's refusal («You don't have enough permission… facebook.com/business/help/…») in the ad's name cells.
// The lead keeps no campaign then, not the refusal as the campaign's name.
const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x';
const { readSheetTab } = require('../lib/sheets');

const HEAD = 'id,created_time,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,form_name,is_organic,platform,full_name,phone_number';
const csv = rows => async () => [HEAD, ...rows].join('\n');

test('a refusal in the name cells is no campaign; a real name stays', async () => {
  const refusal = '"You don\'t have enough permission. Please refer to this help: https://www.facebook.com/business/help/766393076839635"';
  const result = await readSheetTab({ name: 's', sheetId: 'x' }, null, csv([
    `l:1,2026-12-01,9,${refusal},8,${refusal},7,${refusal},6,form,false,fb,منى,01066611001`,
    'l:2,2026-12-01,9,إعلان,8,مجموعة,7,الصحة النفسية,6,form,false,fb,سارة,01066611002',
  ]));
  const [first, second] = result.rows;
  assert.deepEqual([first.ad.campaign, first.ad.adset, first.ad.adName], [null, null, null]);
  assert.deepEqual([second.ad.campaign, second.ad.adset, second.ad.adName], ['الصحة النفسية', 'مجموعة', 'إعلان']);
});
