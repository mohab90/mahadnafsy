'use strict';
const { isTransientSendFailure } = require('./sendFailures');
/**
 * Which identity do we send this from?
 *
 * There are three kinds of sending identity and they must not become three
 * implementations:
 *   • the company's WhatsApp        (owner_staff_id NULL, kind 'whatsapp')
 *   • an employee's own WhatsApp    (owner_staff_id set,  kind 'whatsapp')
 *   • the Facebook page's Messenger (owner_staff_id NULL, kind 'messenger')
 *
 * Resolution order for a send, most specific first:
 *   1. an explicit channelId  — the caller already decided
 *   2. the sending staff member's own channel, if they have a connected one
 *   3. the tenant default for that kind
 *   4. the legacy site_config WhatsApp, so nothing breaks before any channel row
 *      exists
 *
 * Step 4 is why this can ship before the provider is chosen: today every send
 * lands on the legacy config exactly as it does now, and each channel row added
 * later takes over for its own traffic without touching a single call site.
 */
const { pool } = require('./db');
const { uuidv4 } = require('./id');
const { seal, open } = require('./secretBox');
const { toDialable } = require('./phoneNumber');
const logger = require('./logger');
const { sqlCairoToday } = require('./dates');

const KINDS = ['whatsapp', 'messenger'];

/**
 * The id Meta files a webhook under: the number's phone_number_id, the page
 * id. Kept in plain text beside the sealed credentials so an incoming message
 * can be matched to the channel (and the tenant) it came to.
 */
function externalIdFor(credentials) {
  const value = credentials?.metaPhoneId || credentials?.pageId || null;
  return value ? String(value).trim().slice(0, 64) : null;
}
const PROVIDERS = { whatsapp: ['meta', 'green-api', 'wapilot'], messenger: ['messenger'] };
const STATUSES = ['pending', 'connected', 'disconnected', 'error'];

const PUBLIC_COLUMNS = `id, tenant_id, kind, provider, owner_staff_id, label, display_number,
  status, last_verified_at, last_error, is_default, is_active,
  daily_send_limit, sent_today, sent_today_date, created_by, created_at, updated_at`;

// What the edit form may be shown of a saved channel. The credentials are sealed as one blob, so a form that was given only «saved» could
// show nothing — the Phone Number ID, the Business Account ID and the Page ID looked lost the moment they were saved. These are identifiers,
// not secrets (they appear in Meta's own URLs); the token itself is never returned, only its last four characters so «which one is this?»
// has an answer.
const HINT_KEYS = ['metaPhoneId', 'metaWabaId', 'pageId', 'instanceId', 'instance'];
const SECRET_KEYS = ['metaToken', 'pageAccessToken', 'accessToken', 'apiToken', 'apiKey'];

function credentialHints(credentials) {
  if (!credentials || typeof credentials !== 'object') return null;
  const hints = {};
  for (const key of HINT_KEYS) if (credentials[key]) hints[key] = String(credentials[key]).trim().slice(0, 64);
  const secret = SECRET_KEYS.map(key => credentials[key]).find(Boolean);
  if (secret) hints.secretTail = String(secret).trim().slice(-4);
  return Object.keys(hints).length ? hints : null;
}

/** Strips the sealed credential — this is what any API response may contain. */
function toPublic(row) {
  if (!row) return null;
  const { credentials_sealed, ...safe } = row;
  let hints = null;
  try { hints = credentials_sealed ? credentialHints(open(credentials_sealed)) : null; } catch { hints = null; }
  return {
    ...safe,
    isConnected: row.status === 'connected',
    // Whether creds exist, and the identifiers beside them — never the secret.
    hasCredentials: Boolean(credentials_sealed),
    credentialHints: hints,
  };
}

function assertKind(kind) {
  if (!KINDS.includes(kind)) throw Object.assign(new Error('Unknown channel kind'), { statusCode: 400 });
}

function assertProvider(kind, provider) {
  if (!PROVIDERS[kind]?.includes(provider)) {
    throw Object.assign(new Error(`Provider ${provider} is not valid for ${kind}`), { statusCode: 400 });
  }
}

// ── Reading ──────────────────────────────────────────────────────────────────

async function listChannels({ tenantId, kind = null, ownerStaffId = undefined }, db = pool) {
  const where = ['tenant_id = ?'];
  const params = [tenantId];
  if (kind) { assertKind(kind); where.push('kind = ?'); params.push(kind); }
  // `undefined` means "any owner"; `null` explicitly means the company channels.
  if (ownerStaffId === null) where.push('owner_staff_id IS NULL');
  else if (ownerStaffId !== undefined) { where.push('owner_staff_id = ?'); params.push(ownerStaffId); }
  const [rows] = await db.query(
    `SELECT ${PUBLIC_COLUMNS}, credentials_sealed FROM messaging_channels
      WHERE ${where.join(' AND ')}
      ORDER BY owner_staff_id IS NOT NULL, is_default DESC, label ASC
      LIMIT 500`,
    params
  );
  return rows.map(toPublic);
}

async function getChannelById(tenantId, id, db = pool) {
  const [[row]] = await db.query(
    `SELECT ${PUBLIC_COLUMNS}, credentials_sealed FROM messaging_channels WHERE tenant_id=? AND id=? LIMIT 1`,
    [tenantId, id]
  );
  return toPublic(row);
}

/**
 * The full row including decrypted credentials. Never hand the result to a
 * response — it exists so a sender can authenticate.
 * @returns {Promise<{row: object, credentials: object}|null>}
 */
async function getSendableChannel({ tenantId, channelId = null, staffId = null, kind = 'whatsapp' }, db = pool) {
  assertKind(kind);
  // Naming a channel explicitly is a decision, not a preference: if it cannot
  // send, the caller must find out rather than have the message quietly go from
  // the company number instead. Without this the "test this channel" button
  // would fall through to the default channel and report success — proving
  // nothing about the credentials it was supposed to be proving.
  const exclusive = Boolean(channelId);

  const attempts = [];
  // A named channel is also allowed to be 'pending': being untested is exactly
  // the state a test send exists to resolve. And 'error': the test button is how an
  // errored channel is proved working again, and it answered «بيانات الاتصال غير
  // محفوظة» for one, so a channel that had failed once could only be brought back by
  // typing its credentials again (12 Nov 2026, «قنوات المراسلة بتقف»).
  if (channelId) attempts.push(['id = ?', [channelId], "status IN ('connected','pending','error')"]);
  if (staffId) attempts.push(['owner_staff_id = ? AND kind = ?', [staffId, kind], "status='connected'"]);
  attempts.push(['is_default = 1 AND kind = ? AND owner_staff_id IS NULL', [kind], "status='connected'"]);
  // The company's only connected channel of its kind is its default, marked or not: the one Facebook page was saved unmarked, and posting answered «مفيش صفحة
  // فيسبوك متصلة» while it was connected (3 Dec 2026). With two unmarked, which one is not ours to guess.
  if (!channelId) {
    attempts.push([`kind = ? AND owner_staff_id IS NULL AND (SELECT COUNT(*) FROM messaging_channels other WHERE other.tenant_id = messaging_channels.tenant_id
      AND other.kind = messaging_channels.kind AND other.owner_staff_id IS NULL AND other.is_active = 1 AND other.status = 'connected') = 1`, [kind], "status='connected'"]);
  }

  for (const [clause, params, statusClause] of attempts) {
    const [[row]] = await db.query(
      `SELECT * FROM messaging_channels
        WHERE tenant_id=? AND ${clause} AND is_active=1 AND ${statusClause} LIMIT 1`,
      [tenantId, ...params]
    );
    if (!row && exclusive) return null;
    if (!row) continue;
    let credentials = null;
    try {
      credentials = open(row.credentials_sealed);
    } catch (error) {
      // A credential we cannot decrypt is not "no credential" — it means the key
      // changed or the row was tampered with. Fall through to the next candidate
      // rather than sending with nothing, and make the channel's state visible.
      logger.error('[channels] credentials could not be opened', { channelId: row.id, err: error.message });
      await markChannelError(tenantId, row.id, 'تعذّر فك تشفير بيانات الاتصال — أعد ربط القناة', db).catch(() => {});
      if (exclusive) return null;
      continue;
    }
    if (!credentials) {
      if (exclusive) return null;
      continue;
    }
    return { row, credentials };
  }
  return null;
}

/**
 * The company channel a webhook came to, by Meta's id for it. A webhook names
 * the number (or page) it was sent to, and that, not the host it arrived on,
 * says whose message it is.
 */
let externalIdsFilled = false;
async function fillExternalIds(db) {
  // Channels saved before external_id existed hold the id only inside the
  // sealed credentials; opened once per process, written once per channel.
  externalIdsFilled = true;
  const [rows] = await db.query(
    `SELECT id, credentials_sealed FROM messaging_channels
      WHERE external_id IS NULL AND credentials_sealed IS NOT NULL LIMIT 500`);
  for (const row of rows) {
    let externalId = null;
    try { externalId = externalIdFor(open(row.credentials_sealed)); } catch { continue; }
    if (externalId) await db.query('UPDATE messaging_channels SET external_id=? WHERE id=?', [externalId, row.id]);
  }
}

async function channelByExternalId(externalId, db = pool) {
  if (!externalId) return null;
  if (!externalIdsFilled) await fillExternalIds(db).catch(error => logger.warn('[channels] external id fill failed', error.message));
  const [[row]] = await db.query(
    `SELECT id, tenant_id, kind, provider FROM messaging_channels
      WHERE external_id=? AND is_active=1 ORDER BY owner_staff_id IS NOT NULL, is_default DESC LIMIT 1`,
    [String(externalId)]);
  return row || null;
}

// ── Writing ──────────────────────────────────────────────────────────────────

async function createChannel({
  tenantId, kind, provider, ownerStaffId = null, label,
  displayNumber = null, credentials = null, createdBy = null,
  dailySendLimit = null, makeDefault = false,
}, db = pool) {
  assertKind(kind);
  assertProvider(kind, provider);
  const trimmedLabel = String(label || '').trim().slice(0, 120);
  if (!trimmedLabel) throw Object.assign(new Error('اسم القناة مطلوب'), { statusCode: 400 });

  const id = uuidv4();
  // Stored normalised so the display value matches what messages are actually
  // addressed to — a channel labelled 01012… that sends as 20101… is a support
  // ticket waiting to happen.
  const number = kind === 'whatsapp' && displayNumber ? (toDialable(displayNumber) || null) : null;

  await db.query(
    `INSERT INTO messaging_channels
       (id, tenant_id, kind, provider, owner_staff_id, label, display_number,
        credentials_sealed, external_id, status, is_default, daily_send_limit, created_by)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id, tenantId, kind, provider, ownerStaffId || null, trimmedLabel, number,
      credentials ? seal(credentials) : null, externalIdFor(credentials),
      // Always 'pending': saved credentials are a claim, not proof. Only a
      // successful send (or, for Messenger, a token check) makes it 'connected'.
      'pending',
      0,
      Number.isFinite(Number(dailySendLimit)) && Number(dailySendLimit) > 0
        ? Math.min(Number(dailySendLimit), 100000) : 1000,
      createdBy,
    ]
  );
  if (makeDefault && !ownerStaffId) await setDefaultChannel(tenantId, id, kind, db);
  return getChannelById(tenantId, id, db);
}

async function updateChannel(tenantId, id, patch, db = pool) {
  const sets = [];
  const params = [];
  if (patch.label !== undefined) { sets.push('label = ?'); params.push(String(patch.label).trim().slice(0, 120)); }
  if (patch.displayNumber !== undefined) {
    sets.push('display_number = ?');
    params.push(patch.displayNumber ? (toDialable(patch.displayNumber) || null) : null);
  }
  if (patch.provider !== undefined) {
    const [[current]] = await db.query('SELECT kind, provider FROM messaging_channels WHERE tenant_id=? AND id=? LIMIT 1', [tenantId, id]);
    if (current && current.provider !== patch.provider) {
      assertProvider(current.kind, patch.provider);
      sets.push('provider = ?');
      params.push(patch.provider);
    }
  }
  if (patch.isActive !== undefined) { sets.push('is_active = ?'); params.push(patch.isActive ? 1 : 0); }
  if (patch.dailySendLimit !== undefined) {
    sets.push('daily_send_limit = ?');
    params.push(Math.max(1, Math.min(Number(patch.dailySendLimit) || 1000, 100000)));
  }
  if (patch.credentials !== undefined) {
    let next = patch.credentials;
    // «mergeCredentials»: only what was typed replaces what was saved. A new token for a channel whose Phone Number ID is already saved
    // should not need the ID typed again, and an expired token must be replaceable without deleting the channel (it lost the daily
    // counter and the default flag).
    // Merging is the rule, not an option the client has to ask for (1 Nov 2026: «لو رجعت اعدل واعمل حفظ بتكون ممسوحة كلها»): a form that
    // never receives a saved token sends it back blank, and a replace-all took every blank field as «delete it». Only `replaceCredentials: true`
    // (or `credentials: null`, to disconnect) replaces the lot.
    if (patch.credentials && typeof patch.credentials === 'object' && patch.replaceCredentials !== true) {
      const [[saved]] = await db.query('SELECT credentials_sealed FROM messaging_channels WHERE tenant_id=? AND id=? LIMIT 1', [tenantId, id]);
      let current = {};
      try { current = (saved?.credentials_sealed && open(saved.credentials_sealed)) || {}; } catch { current = {}; }
      const typed = {};
      for (const key of [...HINT_KEYS, ...SECRET_KEYS]) {
        const value = String(patch.credentials[key] ?? '').trim();
        if (value && !value.startsWith('•')) typed[key] = value;
      }
      next = { ...current, ...typed };
      // Nothing typed, or what was typed is what is saved: no write, and the connection is not sent back to «pending» for nothing.
      if (!Object.keys(typed).length || Object.entries(typed).every(([key, value]) => String(current[key] ?? '') === value)) next = undefined;
    }
    // Re-sealing resets the connection state: new credentials are unverified
    // until a send or a test proves them.
    if (next !== undefined) {
      sets.push('credentials_sealed = ?', 'external_id = ?', "status = 'pending'", 'last_error = NULL');
      params.push(next ? seal(next) : null, externalIdFor(next));
    }
  }
  if (!sets.length) return getChannelById(tenantId, id, db);
  params.push(tenantId, id);
  await db.query(`UPDATE messaging_channels SET ${sets.join(', ')} WHERE tenant_id=? AND id=?`, params);
  return getChannelById(tenantId, id, db);
}

/** Exactly one default per (tenant, kind) — enforced here, in one transaction. */
async function setDefaultChannel(tenantId, id, kind, db = pool) {
  assertKind(kind);
  await db.query(
    'UPDATE messaging_channels SET is_default = 0 WHERE tenant_id=? AND kind=? AND owner_staff_id IS NULL',
    [tenantId, kind]
  );
  await db.query(
    'UPDATE messaging_channels SET is_default = 1 WHERE tenant_id=? AND id=? AND owner_staff_id IS NULL',
    [tenantId, id]
  );
  return getChannelById(tenantId, id, db);
}

// `number`, when the caller has it (Wapilot's own status check reports the
// connected session's real number), replaces display_number — the value
// entered when the channel was created is what someone typed, not
// necessarily what the session that actually got linked reports itself as.
// Leaving the stale typed value in place after a verified session proves
// otherwise is exactly the kind of thing that looks like a second bug on
// top of whatever made verification necessary in the first place.
async function markChannelConnected(tenantId, id, db = pool, number = null) {
  await db.query(
    `UPDATE messaging_channels
        SET status='connected', last_verified_at=NOW(), last_error=NULL,
            display_number=COALESCE(?, display_number)
      WHERE tenant_id=? AND id=?`,
    [number || null, tenantId, id]
  );
}

async function markChannelError(tenantId, id, message, db = pool) {
  // A timeout or a throttled call while checking says nothing about the credentials: the channel keeps the state it had.
  if (isTransientSendFailure(message)) return;
  await db.query(
    `UPDATE messaging_channels SET status='error', last_error=? WHERE tenant_id=? AND id=?`,
    [String(message || '').slice(0, 500), tenantId, id]
  );
}

async function deleteChannel(tenantId, id, db = pool) {
  const [result] = await db.query('DELETE FROM messaging_channels WHERE tenant_id=? AND id=?', [tenantId, id]);
  return result.affectedRows > 0;
}

// ── Send budget ──────────────────────────────────────────────────────────────

/**
 * Claim one send against the channel's daily budget.
 *
 * A personal WhatsApp that suddenly emits thousands of messages gets the
 * employee's own number banned by the provider, so the cap is per channel and
 * the counter resets on first use each day rather than needing a scheduled job.
 *
 * The whole thing is one conditional UPDATE so two concurrent sends cannot both
 * see the same remaining budget and both spend it.
 *
 * @returns {Promise<boolean>} false when the channel is out of budget today
 */
async function claimSendBudget(tenantId, channelId, db = pool) {
  const [result] = await db.query(
    `UPDATE messaging_channels
        SET sent_today = CASE WHEN sent_today_date = ${sqlCairoToday()} THEN sent_today + 1 ELSE 1 END,
            sent_today_date = ${sqlCairoToday()},
            updated_at = updated_at
      WHERE tenant_id=? AND id=?
        AND (sent_today_date <> ${sqlCairoToday()} OR sent_today_date IS NULL OR sent_today < daily_send_limit)`,
    [tenantId, channelId]
  );
  return result.affectedRows > 0;
}

module.exports = {
  KINDS,
  PROVIDERS,
  STATUSES,
  toPublic,
  credentialHints,
  listChannels,
  getChannelById,
  getSendableChannel,
  channelByExternalId,
  externalIdFor,
  createChannel,
  updateChannel,
  setDefaultChannel,
  markChannelConnected,
  markChannelError,
  deleteChannel,
  claimSendBudget,
};
