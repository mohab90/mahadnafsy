'use strict';
/**
 * «شهادات المخزن» (28 Nov 2026, the owner): the warehouse's Google Sheet, its tabs «دولي 26» and «محلي 26», read into rows and tied to the client each certificate belongs to.
 *
 * The two tabs are laid out differently, and the people filling them add follow-up notes in whatever column is free:
 *   دولي 26   الاسم | الكورس | نوع الشهاده | الرقم | العنوان | متابعه/ملاحظه | (more follow-ups…)
 *   محلي 26   التاريخ | الاسم | نوع الشهاده | اسم الكورس | ملاحظه | رقم | عنوان | (more follow-ups…)
 * A line of «دولي 26» that starts with a date was typed in the local layout, and is read in it. An address cell holding only a date is a follow-up, not an address.
 *
 * Matching, against subscribers (the client records; certificate_requests point at them too):
 *   1. the number — lib/phoneNumber.matchingSpellings, the one rule for «this same number» (subscribers.phone_digits, phone2, whatsapp); a number that only a lead
 *      has looks for the client record holding that lead (subscribers.lead_id), and is LEAD_ONLY when there is none;
 *   2. the name — Arabic spelling normalised (lib/linkSiteAccounts.normalizeArabicName, plus «عبد الله» = «عبدالله»), the whole name, or a name of three words or more
 *      that is the start of the other («رانا ممدوح حسن» = «رانا ممدوح حسن علي»).
 * One client → MATCHED. Several → AMBIGUOUS, unless the name picks one of the clients the number found. None → LEAD_ONLY or UNMATCHED. Nothing is guessed past that.
 */
const { matchingSpellings } = require('./phoneNumber');
const { normalizeArabicName } = require('./linkSiteAccounts');
const { DEFAULT_TENANT_ID } = require('./leadMatching');

const SHEETS = {
  // gid: the tab's own number in the sheet's link — Google's by-name read answered with another tab (6 Dec 2026)
  INTERNATIONAL: { title: 'دولي 26', gid: '2083429535' },
  LOCAL: { title: 'محلي 26', gid: '1214583320' },
};

/** RFC 4180 CSV (Google's export): quoted cells may hold commas, quotes and line breaks. */
function parseCsv(text) {
  const rows = [];
  let row = []; let cell = ''; let quoted = false;
  const source = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') { if (source[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const tidy = value => String(value ?? '').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').trim();
const DATE_ONLY = /^\s*(\d{1,4})[/-](\d{1,2})[/-](\d{1,4})\s*$/;

/** «18/8/2026» or «2026/09/16» → '2026-08-18'; anything else → null. */
function parseDay(value) {
  const match = DATE_ONLY.exec(String(value || ''));
  if (!match) return null;
  let [, a, b, c] = match;
  let year; let month; let day;
  if (a.length === 4) [year, month, day] = [a, b, c];
  else if (c.length === 4) [year, month, day] = [c, b, a];
  else return null;
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** The number as written, or '' for a cell that carries none («0», blank). */
function phoneOf(value) {
  const typed = tidy(value);
  return /\d{6,}/.test(typed.replace(/[\s+-]/g, '')) ? typed : '';
}

const LAYOUTS = {
  INTERNATIONAL: { name: 0, course: 1, type: 2, phone: 3, address: 4, notesFrom: 5 },
  LOCAL: { date: 0, name: 1, type: 2, course: 3, note: 4, phone: 5, address: 6, notesFrom: 7 },
};

/**
 * One sheet's CSV rows (header first) → the certificates on it. sheetRow is the line in the sheet (the header is line 1). Lines without a name are skipped.
 * @returns {Array<{sheet:string, sheetRow:number, entryDate:string|null, clientName:string, course:string, certificateType:string, phone:string, address:string, notes:string}>}
 */
function sheetRows(sheet, csvRows) {
  if (!SHEETS[sheet]) throw new Error(`unknown sheet ${sheet}`);
  const out = [];
  csvRows.slice(1).forEach((cells, index) => {
    const cell = i => (i === undefined ? '' : tidy(cells[i]));
    const layout = sheet === 'INTERNATIONAL' && parseDay(cell(0)) ? LAYOUTS.LOCAL : LAYOUTS[sheet];
    const clientName = cell(layout.name).replace(/\s+/g, ' ');
    if (!clientName || parseDay(clientName)) return;
    let address = cell(layout.address);
    const notes = [];
    if (layout.note !== undefined && cell(layout.note)) notes.push(cell(layout.note));
    if (address && parseDay(address)) { notes.push(address); address = ''; }
    for (let i = layout.notesFrom; i < cells.length; i += 1) if (cell(i)) notes.push(cell(i));
    out.push({
      sheet,
      sheetRow: index + 2,
      entryDate: layout.date === undefined ? null : parseDay(cell(layout.date)),
      clientName: clientName.slice(0, 255),
      course: cell(layout.course).slice(0, 500),
      certificateType: cell(layout.type).replace(/\s+/g, ' ').slice(0, 255),
      phone: phoneOf(cell(layout.phone)).slice(0, 64),
      address,
      notes: notes.join(' | '),
    });
  });
  return out;
}

/** The name as a comparison key: normalised spelling, no title («م /», «د/»), «عبد الله» = «عبدالله», «ابو بكر» = «ابوبكر». */
function nameKey(value) {
  const typed = String(value ?? '').replace(/^\s*(?:م|د|ا|أ)\s*\/\s*/, '');
  return normalizeArabicName(typed).replace(/(^|\s)(عبد|ابو) (?=\S)/g, '$1$2');
}

/** Every client record's name keys, for the name step: exact key → ids, and first three words → [{id, key}] for the prefix rule. */
function buildNameIndex(clients) {
  const exact = new Map();
  const byStart = new Map();
  const add = (map, key, value) => { if (!map.has(key)) map.set(key, []); map.get(key).push(value); };
  for (const client of clients) {
    const keys = new Set([nameKey(client.name), nameKey(client.name_ar)].filter(Boolean));
    for (const key of keys) {
      add(exact, key, client.id);
      const words = key.split(' ');
      if (words.length >= 3) add(byStart, words.slice(0, 3).join(' '), { id: client.id, key });
    }
  }
  return { exact, byStart };
}

/** The client ids whose name is this name: the whole key, else a three-word-or-longer key that starts the other. */
function idsByName(index, name) {
  const key = nameKey(name);
  if (!key) return [];
  const exact = index.exact.get(key);
  if (exact) return [...new Set(exact)];
  const words = key.split(' ');
  if (words.length < 3) return [];
  const startsWith = (long, short) => long === short || long.startsWith(`${short} `);
  return [...new Set((index.byStart.get(words.slice(0, 3).join(' ')) || [])
    .filter(entry => startsWith(entry.key, key) || startsWith(key, entry.key)).map(entry => entry.id))];
}

/** The decision, from what the number and the name found. */
function decide({ phoneIds = [], nameIds = [], leadId = null }) {
  const byPhone = [...new Set(phoneIds)];
  const byName = [...new Set(nameIds)];
  if (byPhone.length === 1) {
    return { status: 'MATCHED', by: byName.includes(byPhone[0]) ? 'PHONE_AND_NAME' : 'PHONE', subscriberId: byPhone[0], candidates: [], leadId };
  }
  if (byPhone.length > 1) {
    const both = byPhone.filter(id => byName.includes(id));
    if (both.length === 1) return { status: 'MATCHED', by: 'PHONE_AND_NAME', subscriberId: both[0], candidates: [], leadId };
    return { status: 'AMBIGUOUS', by: 'PHONE', subscriberId: null, candidates: byPhone, leadId };
  }
  if (byName.length === 1) return { status: 'MATCHED', by: 'NAME', subscriberId: byName[0], candidates: [], leadId };
  if (byName.length > 1) return { status: 'AMBIGUOUS', by: 'NAME', subscriberId: null, candidates: byName, leadId };
  return { status: leadId ? 'LEAD_ONLY' : 'UNMATCHED', by: leadId ? 'PHONE' : null, subscriberId: null, candidates: [], leadId };
}

/** Every live client record of the tenant, for buildNameIndex. */
async function loadClients(db, tenantId) {
  const [rows] = await db.query('SELECT id, name, name_ar FROM subscribers WHERE tenant_id = ? AND deleted_at IS NULL', [tenantId]);
  return rows;
}

/** The client records (and, failing those, the lead) behind a number. */
async function findByPhone(db, tenantId, phone) {
  const spellings = matchingSpellings(phone);
  if (!spellings.length) return { phoneIds: [], leadId: null };
  const marks = spellings.map(() => '?').join(',');
  const [clients] = await db.query(
    `SELECT id FROM subscribers WHERE tenant_id = ? AND deleted_at IS NULL
        AND (phone_digits IN (${marks}) OR REGEXP_REPLACE(COALESCE(phone2,''),'[^0-9]','') IN (${marks}) OR REGEXP_REPLACE(COALESCE(whatsapp,''),'[^0-9]','') IN (${marks}))`,
    [tenantId, ...spellings, ...spellings, ...spellings]);
  if (clients.length) return { phoneIds: clients.map(row => row.id), leadId: null };
  // Leads written before tenanting carry a NULL or empty tenant_id and belong to the default tenant (as in lib/leadMatching).
  const leadTenant = tenantId === DEFAULT_TENANT_ID ? "(tenant_id = ? OR tenant_id IS NULL OR tenant_id = '')" : 'tenant_id = ?';
  const [leads] = await db.query(
    `SELECT id FROM leads WHERE ${leadTenant} AND phone_digits IN (${marks}) AND merged_into_lead_id IS NULL ORDER BY hidden ASC, created_at DESC`, [tenantId, ...spellings]);
  if (!leads.length) return { phoneIds: [], leadId: null };
  const leadIds = leads.map(row => row.id);
  const [viaLead] = await db.query(
    `SELECT id FROM subscribers WHERE tenant_id = ? AND deleted_at IS NULL AND lead_id IN (${leadIds.map(() => '?').join(',')})`, [tenantId, ...leadIds]);
  return { phoneIds: viaLead.map(row => row.id), leadId: leadIds[0] };
}

/** Each row with its decision (`match`). */
async function matchRows(db, tenantId, rows) {
  const index = buildNameIndex(await loadClients(db, tenantId));
  const out = [];
  for (const row of rows) {
    const { phoneIds, leadId } = await findByPhone(db, tenantId, row.phone);
    out.push({ ...row, match: decide({ phoneIds, nameIds: idsByName(index, row.clientName), leadId }) });
  }
  return out;
}

/** What makes a sheet line the same certificate from one import to the next: the person (name and number) and what the certificate is. */
const digitsOf = value => String(value ?? '').replace(/\D/g, '').replace(/^0+/, '');
const personKey = row => `${nameKey(row.client_name ?? row.clientName)}|${digitsOf(row.phone)}`;
const certificateKey = row => `${personKey(row)}|${nameKey(row.certificate_type ?? row.certificateType)}|${nameKey(row.course)}`;

/**
 * Writes these (matched) rows of the given sheets, in one transaction: a certificate already imported is updated in place, a new one is added. What the desk did to a
 * certificate stays: its status and shipping (29 Nov 2026, the buttons), and a client tied to it by hand (linked_by) — the import then leaves its link alone.
 * A line no longer on the sheet is kept: it may already be on its way to the client. `conn` must be a connection, not the pool.
 *
 * A line is the same certificate by WHO and WHAT, not by its row number (6 Dec 2026): the warehouse adds certificates in the middle of the sheet, and keyed by the row
 * an import wrote the next person onto a line that already carried the previous one's status and shipping. Each imported line is found by its person and certificate
 * (else its person alone, once), moved to its row on the sheet today, and only what is found nowhere is added.
 */
async function replaceSheets(conn, tenantId, sheets, matched) {
  await conn.beginTransaction();
  try {
    for (const sheet of sheets) {
      const incoming = matched.filter(row => row.sheet === sheet);
      const [held] = await conn.query('SELECT id, sheet_row, client_name, phone, certificate_type, course FROM warehouse_sheet_certificates WHERE tenant_id = ? AND sheet = ? FOR UPDATE', [tenantId, sheet]);
      const claimed = new Set();
      const take = (keyOf, row) => { const want = keyOf(row); const hit = held.find(line => !claimed.has(line.id) && keyOf(line) === want); if (hit) claimed.add(hit.id); return hit; };
      const plan = incoming.map(row => ({ row, line: null }));
      for (const item of plan) item.line = take(certificateKey, item.row);
      for (const item of plan) if (!item.line) item.line = take(personKey, item.row);
      // Else the one line of that name on this sheet, when the sheet has one row of that name: a number or a certificate typed again another way is still the
      // same person's line (6 Dec 2026: 53 lines came back as new ones, beside the old ones that carried the desk's ties and shipping).
      const nameOnly = row => nameKey(row.client_name ?? row.clientName);
      const once = (list, key) => list.filter(entry => nameOnly(entry) === key).length === 1;
      for (const item of plan) {
        if (item.line) continue;
        const key = nameOnly(item.row);
        if (once(incoming, key) && once(held, key)) item.line = take(nameOnly, item.row);
      }
      // Out of the way first, so no two lines hold one row number on the way: every held line goes negative, then each takes its row of today; a line no longer
      // on the sheet keeps a negative number of its own.
      const below = Math.min(0, ...held.map(line => Number(line.sheet_row))) - 100000;
      await conn.query('UPDATE warehouse_sheet_certificates SET sheet_row = ? - sheet_row WHERE tenant_id = ? AND sheet = ? AND sheet_row > 0', [below, tenantId, sheet]);
      for (const { row, line } of plan) {
        const { match } = row;
        const data = [row.entryDate, row.clientName, row.course || null, row.certificateType || null, row.phone || null, row.address || null, row.notes || null];
        if (line) {
          await conn.query(
            `UPDATE warehouse_sheet_certificates SET sheet_row = ?, entry_date = ?, client_name = ?, course = ?, certificate_type = ?, phone = ?, address = ?, notes = ?,
               imported_at = CURRENT_TIMESTAMP,
               match_status = IF(linked_by IS NULL, ?, match_status), match_by = IF(linked_by IS NULL, ?, match_by),
               subscriber_id = IF(linked_by IS NULL, ?, subscriber_id), lead_id = IF(linked_by IS NULL, ?, lead_id), candidate_ids = IF(linked_by IS NULL, ?, candidate_ids)
             WHERE id = ? AND tenant_id = ?`,
            [row.sheetRow, ...data, match.status, match.by, match.subscriberId, match.leadId, match.candidates.length ? JSON.stringify(match.candidates) : null, line.id, tenantId]);
        } else {
          await conn.query(
            `INSERT INTO warehouse_sheet_certificates
               (tenant_id, sheet, sheet_row, entry_date, client_name, course, certificate_type, phone, address, notes, match_status, match_by, subscriber_id, lead_id, candidate_ids)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [tenantId, sheet, row.sheetRow, ...data, match.status, match.by, match.subscriberId, match.leadId, match.candidates.length ? JSON.stringify(match.candidates) : null]);
        }
      }
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  }
}

module.exports = { SHEETS, parseCsv, parseDay, sheetRows, nameKey, buildNameIndex, idsByName, decide, matchRows, replaceSheets };
