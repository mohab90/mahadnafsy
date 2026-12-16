import { toDialable } from '../../../../../shared/links/whatsappLink';
import { cairoDay } from '../../../../../shared/cairoDate';

// What «قاعدة العملاء» (ClientDbTab) knows about a row, apart from drawing it: how a row is called and coloured, which type it is, the
// request the page sends, and the lines of the export.

// clientType: raw value from DB (e.g. 'ONLINE_LOCAL_NEW', 'LEAD_INTL_OLD', null)
export type ClientRow = {
  id: string;
  clientCode: string;
  name: string;
  phone: string;
  email: string;
  type: 'subscriber' | 'lead' | 'registration';
  clientType: string | null;  // new taxonomy e.g. ONLINE_LOCAL_NEW
  subType: 'online' | 'daqqi' | 'regular' | null; // derived for filters/stats
  status: string;
  branch: string;
  createdAt: string;
  totalPaid: number;
  assignedSalesName: string;
  courseNames: string;
  courseIds: string[];
  // Only a client has them: the export ends with the links of the pictures on file.
  nameEn?: string;
  nationalId?: string;
  personalPhotoUrl?: string;
  idPhotoUrl?: string;
};

export type ClientDbTypeFilter = 'all' | 'subscriber' | 'subscriber_online' | 'subscriber_daqqi' | 'subscriber_regular' | 'lead' | 'lead_local' | 'lead_intl' | 'registration';
export type ClientDbSort = 'date_desc' | 'date_asc' | 'name_asc';
export type ClientDbView = 'clients' | 'accounts' | 'social' | 'archive';

export const PAGE_SIZE = 50;

/** The row key the picking is kept under: a client, a lead and a sign-up can share an id. */
export const rowKeyOf = (row: Pick<ClientRow, 'type' | 'id'>) => `${row.type}-${row.id}`;

// Delegates to the shared rule — this used to build country code "2".
export function waLink(phone: string) {
  const dialable = toDialable(phone);
  return dialable ? `https://wa.me/${dialable}` : null;
}

// Map: clientType → { Arabic label, entity category, badge color }
const CLIENT_TYPE_INFO: Record<string, { label: string; entity: string; color: string }> = {
  ONLINE_LOCAL_NEW: { label: 'أونلاين محلي جديد',   entity: 'مشترك',       color: 'bg-blue-100 text-blue-700'     },
  ONLINE_LOCAL_OLD: { label: 'أونلاين محلي قديم',    entity: 'مشترك',       color: 'bg-blue-100 text-blue-700'     },
  ONLINE_SAUDI_NEW: { label: 'أونلاين سعودي جديد',  entity: 'مشترك',       color: 'bg-sky-100 text-sky-700'       },
  ONLINE_SAUDI_OLD: { label: 'أونلاين سعودي قديم',   entity: 'مشترك',       color: 'bg-sky-100 text-sky-700'       },
  ONLINE_ABROAD:    { label: 'أونلاين دولي',         entity: 'مشترك',       color: 'bg-cyan-100 text-cyan-700'     },
  DAQQI_NEW:        { label: 'دقي جديد',             entity: 'مشترك',       color: 'bg-violet-100 text-violet-700' },
  DAQQI_OLD:        { label: 'دقي قديم',             entity: 'مشترك',       color: 'bg-violet-100 text-violet-700' },
  QATAMIYA:         { label: 'التجمع',             entity: 'مشترك',       color: 'bg-emerald-100 text-emerald-700'},
  LEAD_LOCAL_NEW:   { label: 'محلي جديد',            entity: 'عميل محتمل',  color: 'bg-amber-100 text-amber-700'   },
  LEAD_LOCAL_OLD:   { label: 'محلي قديم',            entity: 'عميل محتمل',  color: 'bg-amber-100 text-amber-700'   },
  LEAD_INTL_NEW:    { label: 'داتا سعودي',            entity: 'عميل محتمل',  color: 'bg-orange-100 text-orange-700' },
  LEAD_INTL_OLD:    { label: 'داتا سعودي',            entity: 'عميل محتمل',  color: 'bg-orange-100 text-orange-700' },
};

/** Derive legacy subType from clientType for filters/stats. */
export function getSubType(branch: string, clientType?: string | null): 'online' | 'daqqi' | 'regular' {
  if (clientType) {
    const ct = clientType.toUpperCase();
    if (ct === 'QATAMIYA') return 'regular';
    if (ct.startsWith('DAQQI')) return 'daqqi';
    if (ct.startsWith('ONLINE') || ct.startsWith('LEAD_LOCAL') || ct.startsWith('LEAD_INTL')) return 'online';
  }
  const b = (branch || '').toUpperCase();
  if (!b || b === 'OTHER') return 'online';
  if (b.startsWith('DAQQI') || b === 'TAGAMOA') return 'daqqi';
  if (b.startsWith('ONLINE')) return 'online';
  if (b === 'QATAMIYA') return 'regular';
  return 'online';
}

// Fallback labels when no clientType set
const SUB_TYPE_LABEL: Record<string, string> = {
  online: 'مشترك أونلاين',
  daqqi: 'مشترك الدقي',
  regular: 'مشترك',
};
const SUB_TYPE_COLOR: Record<string, string> = {
  online: 'bg-blue-100 text-blue-700',
  daqqi: 'bg-violet-100 text-violet-700',
  regular: 'bg-emerald-100 text-emerald-700',
};

/** What a row is called and coloured, for the table and the phone's card alike. */
export function describeRow(c: ClientRow) {
  const isRegistration = c.type === 'registration';
  const typeInfo = c.clientType ? CLIENT_TYPE_INFO[c.clientType] : null;
  const typeLabel = isRegistration
    ? 'تسجيل موقع'
    : typeInfo
      ? typeInfo.label
      : (c.subType ? SUB_TYPE_LABEL[c.subType] : 'عميل محتمل');
  const typeColor = isRegistration
    ? 'bg-slate-100 text-slate-700'
    : typeInfo
      ? typeInfo.color
      : (c.subType ? SUB_TYPE_COLOR[c.subType] : 'bg-amber-100 text-amber-700');
  const entityLabel = isRegistration
    ? 'لم يُصنَّف بعد'
    : typeInfo
      ? typeInfo.entity
      : (c.type === 'subscriber' ? 'مشترك' : 'عميل محتمل');
  return { isRegistration, typeLabel, typeColor, entityLabel };
}

/** The page request: GET /admin/client-db/page?… — a search shorter than two letters is not sent. */
export function clientDbPageQuery(filters: { type: ClientDbTypeFilter; sort: ClientDbSort; branch: string; course: string; q: string }, page: number): string {
  const query = new URLSearchParams({ type: filters.type, sort: filters.sort, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
  if (filters.branch) query.set('branch', filters.branch);
  if (filters.course) query.set('course', filters.course);
  if (filters.q.length >= 2) query.set('q', filters.q);
  return query.toString();
}

/** What the server's page row becomes on screen: a client also gets the legacy sub-type the filters read. */
export function rowFromServer({ kind, ...row }: Omit<ClientRow, 'type' | 'subType'> & { kind: ClientRow['type'] }): ClientRow {
  return { ...row, type: kind, subType: kind === 'subscriber' ? getSubType(row.branch, row.clientType) : null };
}

export const EXPORT_HEADER = ['الاسم', 'الكود', 'الهاتف', 'الإيميل', 'النوع', 'الفرع', 'الكورسات', 'المدفوع', 'المبيعات', 'التاريخ', 'الاسم بالإنجليزي', 'الرقم القومي', 'رابط الصورة الشخصية', 'رابط صورة الهوية'];

/** One line of the export. The values were joined raw once, with the quotes inside a course list left undoubled: a comma opened an extra column. */
export function exportLine(c: ClientRow): Array<string | number> {
  const ti = c.clientType ? CLIENT_TYPE_INFO[c.clientType] : null;
  return [
    c.name, c.clientCode, c.phone, c.email,
    ti ? `${ti.label} - ${ti.entity}` : (c.subType ? SUB_TYPE_LABEL[c.subType] : 'عميل محتمل'),
    c.branch, c.courseNames, c.totalPaid, c.assignedSalesName, cairoDay(c.createdAt),
    // The whole row first, the links of the pictures last.
    c.nameEn || '', c.nationalId || '', c.personalPhotoUrl || '', c.idPhotoUrl || '',
  ];
}

/** The numbers of the picked rows, one a line, for the clipboard. */
export const phonesOf = (rows: ClientRow[]) => rows.filter(c => c.phone).map(c => c.phone).join('\n');
