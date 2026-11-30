import { useMemo } from 'react';
import { useStaticData } from '../context/siteDataSlices';

/**
 * The certificates on offer: what «تسعير الشهادات» lists (content
 * `extra_cert_pricing`), names and prices together.
 *
 * Every screen that offered a certificate carried its own list of the eight it
 * started with — the booking dialog, the requests board, the online table, the
 * client page — so a certificate customer service added (the Azhar one, the
 * National Council 60/100/180-hour ones, the membership card) could be priced
 * and never booked, and one they deleted was still offered.
 */
export type CertPricingMap = Record<string, {
  label?: string;
  egyptianEGP: number; residentEGP: number; residentSAR: number; foreignUSD: number;
}>;

export const DEFAULT_CERT_TYPES = [
  { key: 'social_solidarity', label: 'شهادة التضامن الاجتماعي' },
  { key: 'ain_shams', label: 'شهادة جامعة عين شمس' },
  { key: 'experience_external', label: 'شهادة الخبرة' },
  { key: 'practice_external', label: 'شهادة التطبيقين' },
  { key: 'national_council', label: 'شهادة المجلس الوطني' },
  { key: 'american_board', label: 'شهادة البورد الأمريكي' },
  { key: 'institute', label: 'شهادة المعهد' },
  { key: 'other', label: 'شهادة أخرى' },
];

function parseCertPricing(raw: string | undefined | null): CertPricingMap {
  try { return JSON.parse(raw || '{}') || {}; } catch { return {}; }
}

// The saved map is the list. The defaults seed it only when nothing has been
// saved yet, so deleting one sticks and a custom type keeps its name.
export function certificateTypes(map: CertPricingMap): { key: string; label: string }[] {
  const keys = Object.keys(map || {});
  if (!keys.length) return DEFAULT_CERT_TYPES;
  return keys.map(key => ({
    key,
    label: String(map[key]?.label || '').trim() || DEFAULT_CERT_TYPES.find(d => d.key === key)?.label || key,
  }));
}

/** What a request is for, as the payment dialog names it: a course's id, or «bundle:<id>» of a track. */
export const certificateItemKey = (request: { courseId?: string | null; bundleId?: string | null }): string =>
  request.bundleId ? `bundle:${request.bundleId}` : request.courseId || '';

/**
 * The types a NEW certificate for this course can be: every one on offer, less a type this client already requested for this same course. A request
 * for another course, or for no course, takes nothing away: «بعض حسابات العملاء لما بنعملهم حجز شهادة ونختار كورس ميبقاش في اختيار الشهادات، ممكن يديني
 * اوبشن واحد او اتنين فقط» (19 Nov 2026) — the dialog listed the client's open requests in place of the types.
 */
export function certificateTypesToBook<T extends { key: string }>(
  types: T[],
  requests: ReadonlyArray<{ type?: string | null; courseId?: string | null; bundleId?: string | null }>,
  courseId: string,
): T[] {
  if (!courseId) return types;
  const taken = new Set(requests.filter(request => certificateItemKey(request) === courseId).map(request => String(request.type || '').toLowerCase()));
  return types.filter(type => !taken.has(type.key.toLowerCase()));
}

/** A request's name: what the client wrote, else the catalogue's, else the code. */
function certificateLabel(map: CertPricingMap, type?: string | null, customName?: string | null): string {
  if (customName) return customName;
  const code = String(type || '').toLowerCase();
  if (!code) return 'شهادة';
  const key = Object.keys(map || {}).find(item => item.toLowerCase() === code);
  return (key && String(map[key]?.label || '').trim())
    || DEFAULT_CERT_TYPES.find(d => d.key === code)?.label
    || String(type);
}

export function useCertificateCatalog() {
  const { content } = useStaticData();
  return useMemo(() => {
    const map = parseCertPricing(content['extra_cert_pricing']);
    return {
      map,
      types: certificateTypes(map),
      label: (type?: string | null, customName?: string | null) => certificateLabel(map, type, customName),
    };
  }, [content]);
}
