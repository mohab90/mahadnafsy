'use strict';

// The institute's certificate as a page: one certificate (GET /api/completions/:code/certificate) and a round's certificates together on
// consecutive pages (GET /api/admin/dokki-rounds/:roundId/certificates/print) are written by the same code, so they cannot drift apart.

const { REQUEST_NAME_EN_SQL, effectiveCertificate, missingForCertificate } = require('./certificateEnglish');
const { certificateHtml } = require('./certificateHtml');
const { escapeHtml } = require('./html');
const { ymd } = require('./helpers');

/** What a certificate page is written from: the completion with its client, course or track, and the course's trainer. */
const CERTIFICATE_SELECT = `cc.certificate_code, cc.completed_at, cc.tenant_id, cc.subscriber_id, cc.course_id,
              cc.cert_name_en, cc.cert_course_en, cc.cert_duration, cc.cert_trainer, cc.cert_start_date, cc.cert_end_date,
              s.name AS subscriber_name, s.name_en AS subscriber_name_en, ${REQUEST_NAME_EN_SQL} AS request_name_en, s.client_code,
              COALESCE(c.title, b.title, cc.item_title) AS course_title, COALESCE(c.title_en, b.title_en, cc.item_title_en) AS course_title_en,
              COALESCE(c.hours, b.hours, cc.item_hours) AS hours_count,
              u.name AS instructor_name, ccd.start_date AS client_start_date, ccd.end_date AS client_end_date`;
const CERTIFICATE_FROM = `FROM course_completions cc
       JOIN subscribers s ON s.id = cc.subscriber_id AND s.tenant_id=cc.tenant_id
       LEFT JOIN courses c ON c.id = cc.course_id AND c.tenant_id=cc.tenant_id
       LEFT JOIN bundles b ON b.id = cc.course_id AND b.tenant_id=cc.tenant_id
       LEFT JOIN users u ON u.id = c.instructor_id AND u.tenant_id=cc.tenant_id
       LEFT JOIN client_course_dates ccd ON ccd.tenant_id = cc.tenant_id AND ccd.subscriber_id = cc.subscriber_id AND ccd.item_id = cc.course_id`;
const CERTIFICATE_LIVE = `cc.status='active' AND cc.deleted_at IS NULL AND (c.id IS NOT NULL OR b.id IS NOT NULL OR cc.item_title IS NOT NULL)`;

/** What the certificate prints (English only: name, course, duration, trainer), or what is still missing for it. */
function certificateFacts(row) {
  const certificate = effectiveCertificate({
    cert_name_en: row.cert_name_en, name_en: row.subscriber_name_en, request_name_en: row.request_name_en,
    cert_course_en: row.cert_course_en, course_title_en: row.course_title_en, course_title: row.course_title,
    cert_duration: row.cert_duration, hours: row.hours_count,
    cert_trainer: row.cert_trainer, instructor_name: row.instructor_name,
  });
  const missing = certificate.name && certificate.course ? [] : missingForCertificate({
    nameEn: row.cert_name_en || row.subscriber_name_en || row.request_name_en, courseTitleEn: row.cert_course_en || row.course_title_en, courseTitle: row.course_title,
  });
  return { certificate, missing };
}

/**
 * The dates the course ran: the certificate's own when the desk set both on it, else the client's for that course or track
 * (client_course_dates, lib/certificateData.js: what the payment dialog and the client's page write), else null.
 *
 * QA report, 12 Dec 2026, item 64: the certificate read its own two columns only, so dates typed with the payment or on the client's
 * page never printed on the institute's certificate.
 */
const courseRange = row => {
  if (row.cert_start_date && row.cert_end_date) return { start: ymd(row.cert_start_date), end: ymd(row.cert_end_date) };
  if (row.client_start_date && row.client_end_date) return { start: ymd(row.client_start_date), end: ymd(row.client_end_date) };
  return null;
};

const cairoDate = (value, options) => new Date(value || Date.now()).toLocaleDateString('en-US', { ...options, timeZone: 'Africa/Cairo' });

/** The full-design certificate (the `.cert` block) of a row whose facts are complete. */
function certificateMarkup(row, certificate, clientBase) {
  const certCode = row.certificate_code;
  const verifyUrl = `${String(clientBase).replace(/\/$/, '')}/certificate/${encodeURIComponent(certCode)}`;
  const qrData = encodeURIComponent(`CERT:${certCode}|${certificate.name}|${certificate.course}`);
  const qrUrl = `/api/qr?size=90&data=${qrData}`;
  return certificateHtml({
    studentName: certificate.name, courseName: certificate.course, duration: certificate.duration, trainer: certificate.trainer,
    serialNo: row.client_code || certCode.slice(-8).toUpperCase(), issuedAt: cairoDate(row.completed_at, { year: 'numeric', month: 'long', day: 'numeric' }),
    qrUrl, verifyUrl, certCode, year: cairoDate(row.completed_at, { year: 'numeric' }), range: courseRange(row),
  });
}

/** The print rules both pages share: A4 portrait, the picture and its colours kept. */
const CERTIFICATE_PAGE_CSS = `
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; margin: 0; padding: 0; }
  body { background: #f0f0f0; display: flex; flex-direction: column; align-items: center; font-family: Georgia, 'Times New Roman', serif; }
  .cert { width: 600px; height: 849px; background: #fff; position: relative; overflow: hidden; flex: none; box-shadow: 0 2px 14px rgba(0,0,0,.18); }`;

/**
 * A round's certificates in one document, one per page, each the same design as the single certificate's page. Rows with an incomplete
 * certificate are not printed; they are named in a note on the screen that does not print.
 */
function batchCertificatesPage({ rows, clientBase, nonce, title, primaryColor }) {
  const printable = []; const skipped = [];
  for (const row of rows) {
    const { certificate, missing } = certificateFacts(row);
    if (missing.length) skipped.push(`${row.subscriber_name}: ${missing.join('، ')}`); else printable.push(`<section class="sheet">${certificateMarkup(row, certificate, clientBase)}</section>`);
  }
  return `<!DOCTYPE html>
<html lang="en" dir="ltr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${CERTIFICATE_PAGE_CSS}
  .toolbar { width: 600px; max-width: 100%; display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 0; font-family: Arial, sans-serif; direction: rtl; }
  .note { width: 600px; max-width: 100%; margin-bottom: 10px; padding: 8px 12px; border-radius: 8px; background: #FEF3C7; color: #92400E; font: 12px/1.8 Arial, sans-serif; direction: rtl; }
  .sheet { margin-bottom: 16px; }
  @media print {
    body { background: #fff; padding: 0; display: block; }
    .toolbar, .note { display: none !important; }
    .sheet { margin: 0; break-after: page; page-break-after: always; }
    .sheet:last-child { break-after: auto; page-break-after: auto; }
    .cert { zoom: 1.32; box-shadow: none; }
  }
  @media screen { body { padding: 20px; min-height: 100vh; } }
</style>
</head>
<body>
<div class="toolbar">
  <div style="font-size:13px;color:#555">${escapeHtml(title)} — ${printable.length}</div>
  <button id="printBtn" type="button" ${printable.length ? '' : 'disabled'}
    style="background:${escapeHtml(primaryColor)};color:#fff;border:none;padding:9px 24px;border-radius:6px;font-size:14px;cursor:pointer;font-weight:bold;font-family:Arial">طباعة / حفظ PDF</button>
</div>
${skipped.length ? `<div class="note">مش هتتطبع (بيانات الشهادة ناقصة): ${escapeHtml(skipped.join(' — '))}</div>` : ''}
${printable.length ? printable.join('\n') : '<div class="note">مفيش شهادات اتصدرت في الروند ده لسه.</div>'}
<script nonce="${nonce}">
  function whenLoaded(done) {
    var images = Array.prototype.slice.call(document.images).filter(function (img) { return !img.complete; });
    if (!images.length) { done(); return; }
    var left = images.length;
    var step = function () { left -= 1; if (left <= 0) done(); };
    images.forEach(function (img) { img.addEventListener('load', step); img.addEventListener('error', step); });
    setTimeout(done, 6000);
  }
  var printNow = function () { whenLoaded(function () { window.print(); }); };
  document.getElementById('printBtn').addEventListener('click', printNow);
  if (new URLSearchParams(location.search).get('print') === '1') printNow();
</script>
</body></html>`;
}

module.exports = { courseRange, CERTIFICATE_FROM, CERTIFICATE_LIVE, CERTIFICATE_PAGE_CSS, CERTIFICATE_SELECT, batchCertificatesPage, certificateFacts, certificateMarkup };
