'use strict';
/**
 * 6 Dec 2026, the owner: «بص علي شيت الشهادات … اي شهاده مش مضافه في تاب شهادات المخزن ضيفها». The warehouse adds certificates in the middle of its sheet; the import
 * keyed a line by its row number, so a re-import wrote the next person onto a line that already carried the previous one's status and shipping. A line is now the same
 * certificate by its person and what it is: it moves to its row of today with what the desk did, and only the new ones are added. Real MariaDB; runs only with DB_*.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-wh-reimport-it';
let pool; let sheet;

const line = (sheetRow, clientName, phone, certificateType = 'تضامن', course = 'علم نفس') => ({
  sheet: 'LOCAL', sheetRow, entryDate: null, clientName, course, certificateType, phone, address: '', notes: '',
  match: { status: 'UNMATCHED', by: null, subscriberId: null, leadId: null, candidates: [] },
});
const rows = async () => (await pool.query('SELECT sheet_row, client_name, certificate_type, status, shipping_address FROM warehouse_sheet_certificates WHERE tenant_id = ? ORDER BY sheet_row', [T]))[0];
const importing = async matched => { const conn = await pool.getConnection(); try { await sheet.replaceSheets(conn, T, ['LOCAL'], matched); } finally { conn.release(); } };

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  sheet = require('../../lib/warehouseSheet');
  await pool.query('DELETE FROM warehouse_sheet_certificates WHERE tenant_id = ?', [T]);
});
after(async () => {
  if (!ENABLED) return;
  await pool.query('DELETE FROM warehouse_sheet_certificates WHERE tenant_id = ?', [T]).catch(() => {});
  await pool.end().catch(() => {});
});

test('a certificate added in the middle of the sheet is added; the ones below keep their status and shipping on their own person', { skip }, async () => {
  await importing([line(2, 'منى علي', '01011110001'), line(3, 'هالة سمير', '01011110002'), line(4, 'هالة سمير', '01011110002', 'بورد')]);
  await pool.query("UPDATE warehouse_sheet_certificates SET status = 'SHIPPED', shipping_address = 'شارع هالة' WHERE tenant_id = ? AND sheet_row = 3", [T]);

  // The warehouse adds «سارة» at line 3: هالة's two certificates move to 4 and 5.
  await importing([line(2, 'منى علي', '01011110001'), line(3, 'سارة محمد', '01011110003'), line(4, 'هالة سمير', '01011110002'), line(5, 'هالة سمير', '01011110002', 'بورد')]);
  const after = await rows();
  assert.deepEqual(after.map(row => [row.sheet_row, row.client_name, row.certificate_type]), [
    [2, 'منى علي', 'تضامن'], [3, 'سارة محمد', 'تضامن'], [4, 'هالة سمير', 'تضامن'], [5, 'هالة سمير', 'بورد'],
  ]);
  const hala = after.find(row => row.sheet_row === 4);
  assert.deepEqual([hala.status, hala.shipping_address], ['SHIPPED', 'شارع هالة'], 'the desk\'s status went with هالة\'s certificate');
  const sara = after.find(row => row.sheet_row === 3);
  assert.notEqual(sara.status, 'SHIPPED', 'the new certificate took over somebody else\'s shipping');

  // Run again on the same sheet: nothing is added, nothing moves.
  await importing([line(2, 'منى علي', '01011110001'), line(3, 'سارة محمد', '01011110003'), line(4, 'هالة سمير', '01011110002'), line(5, 'هالة سمير', '01011110002', 'بورد')]);
  assert.equal((await rows()).length, 4);

  // A line taken off the sheet is kept (it may be on its way), out of the sheet's numbers.
  await importing([line(2, 'منى علي', '01011110001'), line(3, 'هالة سمير', '01011110002'), line(4, 'هالة سمير', '01011110002', 'بورد')]);
  const kept = await rows();
  assert.equal(kept.length, 4);
  assert.ok(kept.find(row => row.client_name === 'سارة محمد').sheet_row < 0);
  assert.equal(kept.find(row => row.sheet_row === 3).status, 'SHIPPED');
});

// 6 Dec 2026, the production import: 53 lines whose number was written another way («+20 101 1110 004») or whose certificate was typed again came back as new
// lines beside the old ones, which kept the desk's ties and shipping. The number is its digits, and a name the sheet and the table each hold once is the same line.
test('a number written another way, or a certificate typed again, is still the same line', { skip }, async () => {
  await pool.query('DELETE FROM warehouse_sheet_certificates WHERE tenant_id = ?', [T]);
  await importing([line(2, 'نورا ممدوح', '+20 101 1110 004'), line(3, 'ريم عادل', '01011110005', 'تضامن')]);
  await pool.query("UPDATE warehouse_sheet_certificates SET status = 'SHIPPED', shipping_address = 'المرج' WHERE tenant_id = ? AND client_name = 'نورا ممدوح'", [T]);
  await pool.query("UPDATE warehouse_sheet_certificates SET shipping_address = 'المعادي' WHERE tenant_id = ? AND client_name = 'ريم عادل'", [T]);
  await importing([line(2, 'نورا ممدوح', '01011110004'), line(3, 'ريم عادل', '01011110005', 'تضامن 25')]);
  const after = await rows();
  assert.equal(after.length, 2, 'nothing was added beside them');
  assert.deepEqual(after.map(row => [row.client_name, row.status, row.shipping_address]), [['نورا ممدوح', 'SHIPPED', 'المرج'], ['ريم عادل', 'IN_WAREHOUSE', 'المعادي']]);
  assert.equal(after[1].certificate_type, 'تضامن 25', 'the line reads the sheet as it is now');
});
