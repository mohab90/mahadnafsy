'use strict';

/**
 * «في الشحن» (23 Nov 2026 for the additional certificates, 25 Nov for the institute's own): a certificate handed to the shipping company carries the client's detailed
 * address, the governorate (one of Egypt's 27) and the day it was sent (not after today). One rule for both desks: routes/certificates.js (certificate_requests) and
 * routes/instituteCertificates.js (course_completions). A certificate that already holds them (stepping back and forward again) needs none repeated.
 */

const { isGovernorate } = require('./egyptGovernorates');
const { sanitize } = require('./helpers');

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * @param {{ address?: unknown, governorate?: unknown, date?: unknown }} typed  what the dialog sent
 * @param {{ address?: string|null, governorate?: string|null, day?: string|null }} stored  what the certificate already holds
 * @param {string} today  Cairo's day, YYYY-MM-DD
 * @returns {{ ok: true, address: string, governorate: string, sentOn: string } | { ok: false, error: string, code: string }}
 */
function checkShipping(typed = {}, stored = {}, today) {
  const address = sanitize(String(typed.address ?? stored.address ?? ''), 1000).trim();
  const governorate = String(typed.governorate ?? stored.governorate ?? '').trim();
  const sentOn = String(typed.date || stored.day || today).slice(0, 10);
  if (address.length < 8) return { ok: false, error: 'اكتب عنوان العميل بالتفصيل (الشارع والمنطقة) — مطلوب علشان الشحن', code: 'SHIPPING_ADDRESS_REQUIRED' };
  if (!isGovernorate(governorate)) return { ok: false, error: 'اختار المحافظة من القايمة', code: 'SHIPPING_GOVERNORATE_REQUIRED' };
  if (!DAY.test(sentOn) || Number.isNaN(new Date(`${sentOn}T00:00:00Z`).getTime()) || sentOn > today) {
    return { ok: false, error: 'تاريخ الشحن مش صحيح (مينفعش يكون بعد النهارده)', code: 'SHIPPING_DATE_INVALID' };
  }
  return { ok: true, address, governorate, sentOn };
}

/** The address and the governorate alone, kept on a certificate before it is shipped («العنوان والمحافظة», 29 Nov 2026), under the same rule. */
function checkAddress(typed = {}, today) {
  return checkShipping({ address: typed.address, governorate: typed.governorate }, {}, today);
}

module.exports = { checkAddress, checkShipping };
