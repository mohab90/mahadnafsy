'use strict';
/**
 * 6 Dec 2026: a line the warehouse took off its sheet stays on «شهادات المخزن» with what the desk did (it may be on its way), and the card says it is no longer on the
 * sheet, so the desk does not read it as a second copy of a certificate. Drawn with the real card.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { renderAdmin } = require('./_renderAdmin');

const noop = () => {};
const plain = html => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ');
const row = over => ({
  id: 'w1', sheet: 'LOCAL', clientName: 'نورا ممدوح', course: 'علم نفس', certificateType: 'تضامن', phone: '01011110004', address: '', status: 'in_warehouse',
  shippingAddress: '', governorate: '', shippedAt: null, deliveredAt: null, match: 'UNMATCHED', client: null, candidates: [], ...over,
});
const drawn = props => {
  let r;
  try { r = renderAdmin('admin/pages/dashboard/tabs/cert-requests/SheetCertCard.tsx', { automaticJsx: true, external: ['react-router-dom'] }); } catch (error) { if (/Cannot find module/.test(String(error))) return null; throw error; }
  const { MemoryRouter } = require(path.join(__dirname, '..', '..', 'admin', 'node_modules', 'react-router-dom'));
  const card = r.React.createElement(r.module.SheetCertCard, { busy: false, onMove: noop, onLink: noop, onContact: noop, onWhatsApp: noop, onAddress: noop, onWanted: noop, chosen: false, onToggle: noop, follows: false, ...props });
  return plain(r.markup(r.React.createElement(MemoryRouter, null, card)));
};

test('a line off the sheet says so; a line on it does not', t => {
  const on = drawn({ row: row({ sheetRow: 5 }) });
  if (on === null) { t.skip('admin dependencies are not installed here'); return; }
  assert.doesNotMatch(on, /مبقتش في شيت المخزن/);
  assert.match(drawn({ row: row({ sheetRow: -100017 }) }), /الشهادة دي مبقتش في شيت المخزن/);
});
