'use strict';

/**
 * What an additional (external) certificate asked for by an EMPLOYEE — a sales rep, a collection officer, the Dokki desk — must carry (23 Nov 2026, the owner): the client's name in
 * English as it prints on the certificate (Latin letters, at least two words) and the course's start and end dates (the end not before the start, the end no more than a year
 * ahead). A course that has not started yet is fine (13 Dec 2026, the owner: «عادي يطلبها قبل ما يبدا مفيهاش مشكله لكن مش هتتحرك وتتنفذ وتروح الجهه قبل ما يبدا»): the
 * request is taken, and the certificate is not moved to the authority before the start (routes/certificates.js, PATCH /api/admin/certificate-requests/:id). Checked here, once, for the desk's form (POST /api/admin/certificate-requests) and for the payment that opens a request (lib/certificatePayments.js);
 * the forms (admin/components/payment-modal/certificateDetails.ts) say the same words before anything is sent. A request opened by the system or by the client himself is not held to it.
 */

const { checkEnglishName } = require('./bookingIdentity');
const { cairoToday, addDaysToDateOnly } = require('./dates');

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const real = value => DAY.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

const problem = (error, code) => ({ ok: false, error, code });

/**
 * @param {{ nameEn?: unknown, startDate?: unknown, endDate?: unknown }} input
 * @param {{ today?: string }} [options]
 * @returns {{ ok: true, nameEn: string, startDate: string, endDate: string } | { ok: false, error: string, code: string }}
 */
function checkCertificateRequestDetails(input = {}, { today = cairoToday() } = {}) {
  const raw = String(input.nameEn ?? '').trim();
  if (!raw) return problem('اكتب اسم العميل بالإنجليزي (اسمين على الأقل) — الشهادة بتتطبع بالإنجليزي', 'ENGLISH_NAME_REQUIRED');
  const name = checkEnglishName(raw);
  if (!name.ok) return problem(name.error, 'ENGLISH_NAME_INVALID');
  const startDate = String(input.startDate ?? '').trim().slice(0, 10);
  const endDate = String(input.endDate ?? '').trim().slice(0, 10);
  if (!startDate) return problem('اكتب تاريخ بداية الكورس', 'COURSE_START_REQUIRED');
  if (!endDate) return problem('اكتب تاريخ نهاية الكورس', 'COURSE_END_REQUIRED');
  if (!real(startDate)) return problem('تاريخ بداية الكورس مش صحيح', 'COURSE_START_INVALID');
  if (!real(endDate)) return problem('تاريخ نهاية الكورس مش صحيح', 'COURSE_END_INVALID');
  if (startDate < '1990-01-01') return problem('تاريخ بداية الكورس قديم قوي — راجعه', 'COURSE_START_INVALID');
  if (endDate < startDate) return problem('تاريخ نهاية الكورس لازم يكون بعد بدايته', 'COURSE_END_BEFORE_START');
  if (endDate > addDaysToDateOnly(today, 366)) return problem('تاريخ نهاية الكورس بعيد قوي — راجعه', 'COURSE_END_TOO_FAR');
  return { ok: true, nameEn: name.value, startDate, endDate };
}

/** The refusal as a thrown error the routes answer (400, in Arabic, with its code). */
function assertCertificateRequestDetails(input, options) {
  const result = checkCertificateRequestDetails(input, options);
  if (!result.ok) throw Object.assign(new Error(result.error), { statusCode: 400, status: 400, code: result.code });
  return result;
}

module.exports = { assertCertificateRequestDetails, checkCertificateRequestDetails };
