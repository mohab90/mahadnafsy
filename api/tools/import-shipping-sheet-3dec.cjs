/**
 * 3 Dec 2026, the owner: «دا شيت الشحن … خد منهم شحن خدمه العملاء وشحن دولي … وخد اخر 1000 عميله شحن فقط … لازم تربطهم بحساب عميل حقيقي موجود لو ملقتوش خلي في زر ربط بالعميل».
 * Brings the old Google shipping sheet into imported_shipments (migration 467): the last 1000 shipments of «شحن من خدمة العملاء» and every row of «شحن دولي».
 * The sheet marks each run with a line («شحن يوم 28/11/2026», «16/3/2026», an Excel day number): each run becomes a batch of that day (shipment_batches; the
 * company is not written in the sheet, so «مش مكتوبة في الشيت» until someone edits it), and its rows are in it. A row is tied to its client when the number
 * (last nine digits) belongs to one live client — or to several files of one person by the name — else when its full name (3 words or more) is one live client's
 * exactly; otherwise it stays untied for «ربط بالعميل». A run older than 30 days is marked delivered; the newer ones stay «في الشحن».
 *
 *   node tools/import-shipping-sheet-3dec.cjs <sheet.json>             # report (dry run)
 *   node tools/import-shipping-sheet-3dec.cjs --apply <sheet.json>     # write (a row already brought is skipped: source + row number)
 *   node tools/import-shipping-sheet-3dec.cjs --undo                   # takes out every row and batch this tool brought
 *
 * sheet.json: { "<tab name>": [[cell, …], …] } — the sheet's tabs as read from the .xlsx export, row 0 first.
 */
'use strict';

const fs = require('fs');
const path = require('path');
if (require.main === module) require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const NOTE = 'من شيت الشحن القديم (3 ديسمبر 2026)';
const NO_COMPANY = 'مش مكتوبة في الشيت';
const { EGYPT_GOVERNORATES } = require('../lib/egyptGovernorates');

const toLatinDigits = text => String(text ?? '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
const clean = text => toLatinDigits(text).replace(/[\u2066-\u2069\u200e\u200f]/g, '').trim();
const fold = text => clean(text).split('/')[0].replace(/^محافظ[ةه]\s*/, '').replace(/[.\s،,]+/g, '').replace(/(.)\1+/g, '$1').replace(/^ال/, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const GOVERNORATE_OF = new Map(EGYPT_GOVERNORATES.map(name => [fold(name), name]));
for (const [alias, name] of Object.entries({ اسكندريه: 'الإسكندرية', منصوره: 'الدقهلية', مهندسين: 'الجيزة', سويش: 'السويس', قليبويه: 'القليوبية', محله: 'الغربية', 'محلهالكبري': 'الغربية', اكتوبر: 'الجيزة', '6اكتوبر': 'الجيزة', شبرا: 'القليوبية', شبراالخيمه: 'القليوبية', زقازيق: 'الشرقية', طنطا: 'الغربية', دمنهور: 'البحيرة', مرسيمطروح: 'مطروح', اسماعليه: 'الإسماعيلية', اسكنداريه: 'الإسكندرية', شرمالشيخ: 'جنوب سيناء', غردقه: 'البحر الأحمر', بنها: 'القليوبية', حلوان: 'القاهرة', مدينهنصر: 'القاهرة', تجمع: 'القاهرة' })) GOVERNORATE_OF.set(fold(alias), name);
const governorateOf = text => GOVERNORATE_OF.get(fold(text)) || null;

/** An Excel day number (45000–49999) or a «d/m[/yyyy]» in the text, as YYYY-MM-DD; a missing year is the last one seen. */
function dayIn(text, lastYear) {
  const value = clean(text);
  if (/^4[5-9]\d{3}(\.0)?$/.test(value)) return new Date((Number(value) - 25569) * 86400000).toISOString().slice(0, 10);
  const match = value.match(/(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{4}))?/);
  if (!match) return null;
  const [, d, m, y] = match;
  if (Number(m) < 1 || Number(m) > 12 || Number(d) < 1 || Number(d) > 31) return null;
  return `${y || lastYear}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

/** The numbers in a phone cell, each as digits: «1.027256609E9» → 01027256609, «⁦+966 50 294 0357⁩» → 966502940357. */
function phonesIn(text) {
  const value = clean(text);
  if (/^\d(\.\d+)?E\d+$/i.test(value)) {
    const digits = BigInt(Math.round(Number(value))).toString();
    return [digits.length === 10 && digits.startsWith('1') ? `0${digits}` : digits];
  }
  return value.split(/[\/|\n]| {2,}|و/).map(part => part.replace(/\D/g, '')).filter(digits => digits.length >= 9)
    .map(digits => (digits.length === 10 && digits.startsWith('1') ? `0${digits}` : digits));
}
const isPhoneCell = text => phonesIn(text).length > 0 && clean(text).replace(/[\d\s+\-/().E]/gi, '').length <= 2;
const COUNTRY_BY_CODE = [['966', 'السعودية'], ['971', 'الإمارات'], ['965', 'الكويت'], ['974', 'قطر'], ['968', 'عمان'], ['973', 'البحرين'], ['962', 'الأردن'], ['963', 'سوريا'], ['249', 'السودان'], ['218', 'ليبيا'], ['1', 'كندا / أمريكا']];

/** «شحن من خدمة العملاء»: name, item, phone, address, governorate (a long text there is a note). The last `take` shipments, each with its run's day. */
function customerServiceRows(rows, take = 1000) {
  const out = [];
  let day = null; let year = '2026';
  rows.forEach((raw, index) => {
    const cells = raw.slice(0, 9).map(clean);
    const filled = cells.filter(Boolean);
    if (!filled.length) return;
    if (filled.length <= 2 && !(cells[0] && (isPhoneCell(cells[2]) || cells[3]))) {
      const found = filled.map(cell => dayIn(cell, year)).find(Boolean);
      if (found) { day = found; year = found.slice(0, 4); }
      return;
    }
    if (!cells[0] || !(cells[2] || cells[3]) || index === 0) return;
    const governorate = governorateOf(cells[4]);
    out.push({ source: 'cs_sheet', row: index + 1, name: cells[0], item: cells[1], phones: phonesIn(cells[2]), address: cells[3], governorate,
      note: !governorate && cells[4] ? cells[4].slice(0, 255) : null, day, country: null });
  });
  return out.slice(-take);
}

/** «شحن دولي»: the columns move about — the phone is the cell that is a number, a day number or «d/m» is the day, the item the short text, the address the long one. */
function internationalRows(rows) {
  const out = [];
  let day = null; let year = '2026'; let company = null;
  rows.forEach((raw, index) => {
    if (index === 0) return;
    const cells = raw.slice(0, 8).map(clean);
    const filled = cells.filter(Boolean);
    if (!filled.length) return;
    const days = filled.map(cell => (isPhoneCell(cell) && !/^4[5-9]\d{3}(\.0)?$/.test(cell) ? null : dayIn(cell, year)));
    if (filled.length === 1) {
      const found = days.find(Boolean);
      if (found) { day = found; year = found.slice(0, 4); }
      const month = filled[0].match(/شهر\s*(\d{1,2})/);
      if (month) day = `${year}-${month[1].padStart(2, '0')}-01`;
      company = /بريد/.test(filled[0]) ? 'البريد' : null;
      return;
    }
    const name = cells[0];
    if (!name) return;
    const rest = cells.slice(1).filter(Boolean);
    const phoneCell = rest.find(isPhoneCell) || '';
    const ownDay = rest.map(cell => (cell === phoneCell ? null : dayIn(cell, year))).find(Boolean) || null;
    const texts = rest.filter(cell => cell !== phoneCell && !(dayIn(cell, year) && cell.replace(/[\d\s/.]/g, '').length < 12));
    const item = texts[0] && texts[0].length <= 60 ? texts[0] : '';
    const address = texts.filter(cell => cell !== item).sort((a, b) => b.length - a.length)[0] || '';
    const note = texts.filter(cell => cell !== item && cell !== address).join(' — ').slice(0, 255) || null;
    const phones = phonesIn(phoneCell);
    const code = COUNTRY_BY_CODE.find(([prefix]) => (phones[0] || '').replace(/^00/, '').startsWith(prefix));
    const country = code ? code[1] : /السعودي/.test(address) ? 'السعودية' : 'دولي';
    out.push({ source: 'international', row: index + 1, name, item, phones, address, governorate: null, note, day: ownDay || day, country, company: ownDay && ownDay !== day ? null : company });
  });
  return out;
}

const tabOf = (sheet, word) => sheet[Object.keys(sheet).find(name => name.includes(word))] || [];
function sheetRows(sheet) { return [...customerServiceRows(tabOf(sheet, 'خدمة')), ...internationalRows(tabOf(sheet, 'دولي'))]; }

module.exports = { customerServiceRows, internationalRows, phonesIn, dayIn, governorateOf, sheetRows };

if (require.main === module) {
  const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const apply = process.argv.includes('--apply');
  const undo = process.argv.includes('--undo');
  const file = process.argv.slice(2).find(arg => !arg.startsWith('--'));
  (async () => {
    const { pool } = require('../lib/db');
    try {
      if (undo) {
        const [rows] = await pool.query("DELETE FROM imported_shipments WHERE tenant_id=? AND source IN ('cs_sheet','international')", [TENANT]);
        const [items] = await pool.query("DELETE bi FROM shipment_batch_items bi JOIN shipment_batches sb ON sb.id=bi.batch_id AND sb.tenant_id=bi.tenant_id WHERE sb.tenant_id=? AND sb.note=?", [TENANT, NOTE]);
        const [batches] = await pool.query('DELETE FROM shipment_batches WHERE tenant_id=? AND note=?', [TENANT, NOTE]);
        console.log(`taken out: ${rows.affectedRows} rows, ${items.affectedRows} batch places, ${batches.affectedRows} batches`);
        return;
      }
      const { samePerson } = require('./merge-duplicates-3dec.cjs');
      const rows = sheetRows(JSON.parse(fs.readFileSync(file, 'utf8')));
      const today = require('../lib/dates').dateOnlyInTimeZone();
      const monthAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
      const stats = { rows: rows.length, cs: 0, international: 0, byPhone: 0, byName: 0, untied: 0, delivered: 0, shipped: 0, batches: 0, inserted: 0 };
      const batchIds = new Map();
      const unmatched = [];
      for (const row of rows) {
        stats[row.source === 'cs_sheet' ? 'cs' : 'international'] += 1;
        let client = null;
        const nines = [...new Set(row.phones.map(digits => digits.slice(-9)).filter(nine => nine.length === 9))];
        if (nines.length) {
          const [found] = await pool.query(
            `SELECT id, name FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL
              AND (RIGHT(phone_digits, 9) IN (?) OR RIGHT(REGEXP_REPLACE(COALESCE(phone2, ''), '[^0-9]', ''), 9) IN (?))`, [TENANT, nines, nines]);
          const same = found.length === 1 ? found : found.filter(candidate => samePerson(row.name, candidate.name));
          if (same.length === 1) { client = same[0]; stats.byPhone += 1; }
        }
        if (!client && row.name.split(/\s+/).filter(Boolean).length >= 3) {
          const [found] = await pool.query('SELECT id, name FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND name=? LIMIT 2', [TENANT, row.name]);
          if (found.length === 1) { client = found[0]; stats.byName += 1; }
        }
        if (!client) { stats.untied += 1; if (unmatched.length < 40) unmatched.push(`${row.source} r${row.row} ${row.name} ${row.phones.join('/')}`); }
        const status = !row.day || row.day < monthAgo ? 'DELIVERED' : 'SHIPPED';
        stats[status === 'DELIVERED' ? 'delivered' : 'shipped'] += 1;
        if (!apply) continue;
        const [done] = await pool.query(
          `INSERT IGNORE INTO imported_shipments (id, tenant_id, source, source_row, subscriber_id, client_name, phone, item, address, governorate, country, status, shipped_at, delivered_at, note)
           VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [TENANT, row.source, row.row, client?.id || null, row.name.slice(0, 190), row.phones.join(' / ').slice(0, 64) || null, (row.item || '').slice(0, 255) || null,
            row.address || null, row.governorate, row.country, status, row.day, status === 'DELIVERED' && row.day ? `${row.day} 12:00:00` : null, row.note]);
        stats.inserted += done.affectedRows;
        if (!row.day || !done.affectedRows) continue;
        const company = row.company || NO_COMPANY;
        const key = `${row.day}|${company}`;
        if (!batchIds.has(key)) {
          const [[old]] = await pool.query('SELECT id FROM shipment_batches WHERE tenant_id=? AND shipped_on=? AND company=? AND note=? LIMIT 1', [TENANT, row.day, company, NOTE]);
          const id = old?.id || require('crypto').randomUUID();
          if (!old) { await pool.query('INSERT INTO shipment_batches (id, tenant_id, shipped_on, company, note, created_by) VALUES (?,?,?,?,?,?)', [id, TENANT, row.day, company, NOTE, 'tools/import-shipping-sheet-3dec']); stats.batches += 1; }
          batchIds.set(key, id);
        }
        const [[mine]] = await pool.query('SELECT id FROM imported_shipments WHERE tenant_id=? AND source=? AND source_row=?', [TENANT, row.source, row.row]);
        await pool.query('INSERT IGNORE INTO shipment_batch_items (tenant_id, kind, item_id, batch_id) VALUES (?,?,?,?)', [TENANT, 'imported', mine.id, batchIds.get(key)]);
      }
      console.log(JSON.stringify(stats));
      console.log('untied (first 40):'); for (const line of unmatched) console.log(`  ${line}`);
      if (!apply) console.log('report only — add --apply');
    } finally { await pool.end(); }
  })().catch(error => { console.error(error.message); process.exit(1); });
}
