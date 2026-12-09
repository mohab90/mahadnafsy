'use strict';

// «شيت الشحن» as the shipping company reads it (9 Dec 2026, the owner, with the sheet he attached): one line per thing sent — client name, client code, phone, the certificate's type,
// the course, the governorate, the address — and every client's things one under the other. «بورد» is the American board certificate, «مجلس وطني» the national council's, «خارجية»
// any other external certificate (Ain Shams, social solidarity, experience, practice), «شهادة معهد» the institute's own; a carnet or a book is named as it is.

/** certificate_requests.type → the word the sheet uses. */
const REQUEST_TYPE_LABEL = Object.freeze({ AMERICAN_BOARD: 'بورد', NATIONAL_COUNCIL: 'مجلس وطني', INSTITUTE: 'شهادة معهد' });

/**
 * The type column of one shipped thing.
 * @param {{ kind?: string, certType?: string|null, course?: string }} row  kind: request | institute | extra | imported
 */
function shippingTypeLabel(row) {
  const kind = row.kind || 'request';
  if (kind === 'institute') return 'شهادة معهد';
  if (kind === 'extra') return row.course || 'طلب إضافي';
  if (kind === 'imported') return '';
  return REQUEST_TYPE_LABEL[String(row.certType || '').toUpperCase()] || 'خارجية';
}

/** The sheet's columns, in the order of the owner's file. */
const SHEET_COLUMNS = Object.freeze([
  { header: 'اسم العميل', key: 'clientName', width: 28 }, { header: 'كود العميل', key: 'clientCode', width: 14 }, { header: 'التليفون', key: 'phone', width: 16 },
  { header: 'نوع الشهادة', key: 'type', width: 16 }, { header: 'الكورس', key: 'course', width: 46 }, { header: 'المحافظة', key: 'governorate', width: 16 }, { header: 'العنوان', key: 'address', width: 60 },
]);

/**
 * The lines of the sheet: every client's things together (clients in the order they first appear), one line per thing.
 * An extra (carnet, book) names itself in the type column and has no course of its own to repeat there.
 */
function sheetLines(rows) {
  const order = new Map();
  rows.forEach((row, index) => { const key = row.parcel || row.subscriberId || `${row.kind}:${row.id}`; if (!order.has(key)) order.set(key, index); });
  return [...rows]
    .map((row, index) => ({ row, index, group: order.get(row.parcel || row.subscriberId || `${row.kind}:${row.id}`) }))
    .sort((a, b) => a.group - b.group || a.index - b.index)
    .map(({ row }) => ({
      clientName: row.clientName || '', clientCode: row.clientCode || '', phone: row.phone || '', type: row.type || shippingTypeLabel(row),
      course: row.kind === 'extra' ? '' : row.course || '', governorate: row.governorate || row.country || '', address: row.address || '',
    }));
}

module.exports = { shippingTypeLabel, SHEET_COLUMNS, sheetLines, REQUEST_TYPE_LABEL };
