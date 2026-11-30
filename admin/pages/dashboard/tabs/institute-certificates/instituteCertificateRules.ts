import { cairoDay } from '../../../../../shared/cairoDate';
import { branchLabels, normBranchKey } from '../../../unified-client/constants';
import { type ExportColumn } from '../../../../lib/exportUtils';
import { certificateUrl } from '../../../../lib/certificateForm';

// The rules of «شهادات المعهد» (8 Oct 2026), apart from the screen that draws them: the stages a certificate goes through, what the Excel download carries, and what a row says
// about itself (ready to print, edited by hand, printed, downloaded). The certificates themselves are issued by the server every hour (api/lib/instituteCertificates.js).
export type Stage = 'READY' | 'PRINTED' | 'AT_BRANCH' | 'SHIPPED' | 'DELIVERED' | 'RETURNED';
export type Row = {
  id: string; code: string; issuedAt: string; status: Stage; statusAt: string | null; statusBy: string | null;
  downloadedAt: string | null; downloads: number;
  /** Printed at the institute: when, by whom, how many times; and whether this is a track's certificate. */
  printedAt: string | null; printedBy: string | null; printCount: number; isTrack: boolean; subscriberId: string; subscriberName: string; nameEn: string | null;
  /** «في الشحن» (25 Nov 2026): where it was sent through the shipping company, and when (YYYY-MM-DD). */
  shippingAddress?: string | null; governorate?: string | null; shippedAt?: string | null;
  phone: string; clientCode: string | null; branch: string | null; courseTitle: string;
  nationalId: string | null; personalPhotoUrl: string | null; idPhotoUrl: string | null; qualificationPhotoUrl?: string | null;
  /** The course's title in English, and what the English-only certificate still lacks. */
  courseTitleEn: string | null; missing: string[];
  /** What prints (the desk's change on this certificate, else the client's file and the course). */
  printed: { name: string | null; course: string | null; duration: string; trainer: string };
  edits: { nameEn: string | null; courseEn: string | null; duration: string | null; trainer: string | null };
  /** «شهادات المعهد للدقي»: the round the certificate is grouped under (null on the online list, or when no Dokki round is found). */
  round?: { id: string; code: string; courseTitle: string } | null;
  /** Where the printed English name came from (25 Nov 2026): the system's translation, an employee, or the client; null = from before it was kept. */
  nameEnSource?: 'auto' | 'staff' | 'client' | null;
};

export const STAGES: Record<Stage, { label: string; cls: string }> = {
  READY: { label: 'جاهزة', cls: 'bg-amber-100 text-amber-800' },
  PRINTED: { label: 'اتطبعت', cls: 'bg-blue-100 text-blue-800' },
  AT_BRANCH: { label: 'في الفرع', cls: 'bg-indigo-100 text-indigo-800' },
  SHIPPED: { label: 'في الشحن', cls: 'bg-violet-100 text-violet-800' },
  DELIVERED: { label: 'العميل استلم', cls: 'bg-emerald-100 text-emerald-800' },
  RETURNED: { label: 'مرتجع', cls: 'bg-rose-100 text-rose-800' },
};

export const isDokkiRow = (row: Pick<Row, 'branch'>): boolean => normBranchKey(row.branch || '') === 'DAQQI';
/** The buttons beside a certificate (30 Nov 2026): an online one is shipped, then received or returned; a Dokki one is at the branch, then received. */
export const movesOf = (row: Pick<Row, 'branch'>): Stage[] => (isDokkiRow(row) ? ['AT_BRANCH', 'DELIVERED'] : ['SHIPPED', 'DELIVERED', 'RETURNED']);
/** «وبعدها العميل استلم او مرتجع»: after it was sent (online) or put at the branch (Dokki). */
export const mayMove = (row: Pick<Row, 'branch' | 'status'>, next: Stage): boolean =>
  row.status !== next && (next === movesOf(row)[0] || !['READY', 'PRINTED'].includes(row.status));

// The download: the client's whole row, ending with the Drive links of the pictures on file.
export const EXPORT_COLUMNS: ExportColumn[] = [
  { header: 'اسم العميل', key: 'client', width: 26 },
  { header: 'كود العميل', key: 'clientCode', width: 12 },
  { header: 'التليفون', key: 'phone', width: 16 },
  { header: 'الفرع', key: 'branch', width: 14 },
  { header: 'الكورس', key: 'course', width: 26 },
  { header: 'الاسم بالإنجليزي على الشهادة', key: 'nameEn', width: 30 },
  { header: 'الرقم القومي / الهوية', key: 'nationalId', width: 20 },
  { header: 'رقم الشهادة', key: 'code', width: 22 },
  { header: 'تاريخ الإصدار', key: 'issuedAt', width: 14 },
  { header: 'الحالة', key: 'status', width: 16 },
  { header: 'حمّلها العميل من الموقع', key: 'downloaded', width: 22 },
  { header: 'رابط الشهادة', key: 'link', width: 50 },
  { header: 'رابط الصورة الشخصية', key: 'personalPhoto', width: 40 },
  { header: 'رابط صورة الهوية', key: 'idPhoto', width: 40 },
  { header: 'رابط صورة المؤهل', key: 'qualificationPhoto', width: 40 },
];
export const exportRow = (row: Row): Record<string, unknown> => ({
  client: row.subscriberName, clientCode: row.clientCode || '', phone: row.phone,
  branch: row.branch ? branchLabels[normBranchKey(row.branch)] || row.branch : '', course: row.courseTitle,
  nameEn: row.nameEn || '', nationalId: row.nationalId || '', code: row.code, issuedAt: cairoDay(row.issuedAt),
  status: STAGES[row.status]?.label || row.status, downloaded: row.downloadedAt ? cairoDay(row.downloadedAt) : 'لسه',
  link: certificateUrl(row.code), personalPhoto: row.personalPhotoUrl || '', idPhoto: row.idPhotoUrl || '', qualificationPhoto: row.qualificationPhotoUrl || '',
});

/** A certificate that lacks nothing English is ready to print; otherwise the edit dialog opens instead of a print. */
export const isReady = (row: Pick<Row, 'missing'>): boolean => !row.missing?.length;

/** The desk changed something the client's file and the course would have printed. */
export const isEdited = (row: Pick<Row, 'edits'>): boolean => Boolean(row.edits?.nameEn || row.edits?.courseEn || row.edits?.duration || row.edits?.trainer);

/** «اتطبعت من الشركة <day> · 3× · by»: the line under the status, or null when it was never printed here. */
export const printedLine = (row: Pick<Row, 'printedAt' | 'printCount' | 'printedBy'>): string | null =>
  row.printedAt ? `اتطبعت من الشركة ${cairoDay(row.printedAt)}${row.printCount > 1 ? ` · ${row.printCount}×` : ''}${row.printedBy ? ` · ${row.printedBy}` : ''}` : null;

/** «العميل نزّلها <day> · 2×», or null when the client has not downloaded it. */
export const downloadedLine = (row: Pick<Row, 'downloadedAt' | 'downloads'>): string | null =>
  row.downloadedAt ? `العميل نزّلها ${cairoDay(row.downloadedAt)}${row.downloads > 1 ? ` · ${row.downloads}×` : ''}` : null;

/** The WhatsApp text sent to the client with the link of the certificate. */
export const shareText = (row: Pick<Row, 'subscriberName' | 'courseTitle' | 'code'>): string =>
  `مبروك يا ${row.subscriberName} 🎓
شهادة «${row.courseTitle}» من معهد الدراسات النفسية جاهزة:
${certificateUrl(row.code)}`;

/** What a print does to the list without asking the server again: counted once more, and a READY certificate is now «اتطبعت». */
export const afterPrint = <T extends Pick<Row, 'printCount' | 'status'>>(row: T, now: string): T & { printedAt: string } => ({
  ...row, printedAt: now, printCount: (row.printCount || 0) + 1, status: row.status === 'READY' ? 'PRINTED' : row.status,
});
