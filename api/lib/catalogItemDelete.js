'use strict';

// Deleting a course or a track (bundle) that has issued certificates.
//
// Owner, 22 Nov 2026: deleting stays allowed, but it asks. Since migration 420 course_completions.course_id has no foreign key (it holds a course OR a track),
// so a hard delete left the issued certificates with no title. When the item has certificates (issued, or requested) the delete needs a choice:
//   keep   the certificates keep showing the deleted item's name — written on each row (item_title…) in the same transaction as the delete
//   move   the certificates point to another existing course or track the admin picked
// The choice and the delete are ONE transaction, and an audit row says what was decided.

const { writeAuditEvent } = require('./auditTrail');

const KEEP = 'keep';
const MOVE = 'move';

const TABLES = Object.freeze({ course: 'courses', bundle: 'bundles' });

async function loadItem(db, kind, tenantId, id, forUpdate = false) {
  const table = TABLES[kind];
  const titleSql = kind === 'course' ? "COALESCE(NULLIF(title_ar, ''), title)" : 'title';
  const [[row]] = await db.query(
    `SELECT id, ${titleSql} AS title, title_en, hours FROM ${table} WHERE id=? AND tenant_id=? LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`, [id, tenantId]);
  return row || null;
}

/** How many certificates hang on this course or track: the issued ones and the requested ones. */
async function certificateImpact(db, tenantId, itemId) {
  const [[completions]] = await db.query(
    'SELECT COUNT(*) AS n FROM course_completions WHERE tenant_id=? AND course_id=? AND deleted_at IS NULL', [tenantId, itemId]);
  const [[requests]] = await db.query(
    'SELECT COUNT(*) AS n FROM certificate_requests WHERE tenant_id=? AND (course_id=? OR bundle_id=?)', [tenantId, itemId, itemId]);
  const issued = Number(completions.n) || 0;
  const requested = Number(requests.n) || 0;
  return { issued, requested, total: issued + requested };
}

const refusal = (status, error, extra = {}) => ({ ok: false, status, body: { error, ...extra } });

/**
 * Delete a course ('course') or a track ('bundle') together with the decision about its certificates.
 * Returns { ok: true, ... } or { ok: false, status, body } — it never throws for a refusal.
 */
async function deleteCatalogItem(pool, { tenantId, kind, id, choice = null, moveToId = null, req = null, afterDelete = null }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const item = await loadItem(conn, kind, tenantId, id, true);
    if (!item) { await conn.rollback(); return refusal(404, kind === 'course' ? 'Course not found' : 'Bundle not found'); }

    const impact = await certificateImpact(conn, tenantId, id);
    const label = kind === 'course' ? 'الكورس' : 'المسار';
    if (impact.total > 0 && ![KEEP, MOVE].includes(choice)) {
      await conn.rollback();
      return refusal(409, `${label} ده عليه ${impact.total} شهادة (${impact.issued} صادرة و${impact.requested} طلب). اختار هتبقى الشهادات إزاي: تفضل باسمه القديم، أو تتنقل لكورس أو مسار تاني.`,
        { code: 'CERTIFICATES_NEED_CHOICE', certificates: impact });
    }

    let moved = { completions: 0, requests: 0 };
    let keptBack = 0;
    if (impact.total > 0 && choice === MOVE) {
      if (!moveToId || moveToId === id) { await conn.rollback(); return refusal(400, 'اختار كورس أو مسار تاني تتنقل له الشهادات', { code: 'CERTIFICATES_TARGET_REQUIRED' }); }
      let targetKind = 'course';
      let target = await loadItem(conn, 'course', tenantId, moveToId);
      if (!target) { targetKind = 'bundle'; target = await loadItem(conn, 'bundle', tenantId, moveToId); }
      if (!target) { await conn.rollback(); return refusal(404, 'الكورس أو المسار اللي اخترته مش موجود', { code: 'CERTIFICATES_TARGET_MISSING' }); }
      // A client who already holds a certificate of the target keeps that one: his certificate of the deleted item cannot join it (one per client and item),
      // so it stays behind and keeps the deleted item's name below.
      await conn.query('UPDATE IGNORE course_completions SET course_id=? WHERE tenant_id=? AND course_id=?', [moveToId, tenantId, id]);
      await conn.query(
        `UPDATE IGNORE certificate_requests SET course_id=?, bundle_id=? WHERE tenant_id=? AND (course_id=? OR bundle_id=?)`,
        [targetKind === 'course' ? moveToId : null, targetKind === 'bundle' ? moveToId : null, tenantId, id, id]);
      // affectedRows counts matches, not changes (see memory): count what still points at the old item.
      const left = await certificateImpact(conn, tenantId, id);
      keptBack = left.total;
      moved = { completions: Math.max(0, impact.issued - left.issued), requests: Math.max(0, impact.requested - left.requested) };
    }
    if (impact.total > 0 && (choice === KEEP || keptBack > 0)) {
      const isTrack = kind === 'bundle' ? 1 : 0;
      await conn.query(
        'UPDATE course_completions SET item_title=?, item_title_en=?, item_hours=?, item_is_track=? WHERE tenant_id=? AND course_id=?',
        [item.title, item.title_en || null, item.hours == null ? null : Number(item.hours), isTrack, tenantId, id]);
      await conn.query(
        'UPDATE certificate_requests SET item_title=?, item_title_en=?, item_is_track=? WHERE tenant_id=? AND (course_id=? OR bundle_id=?)',
        [item.title, item.title_en || null, isTrack, tenantId, id, id]);
    }

    // A payment keeps the name of what it paid for: the delete empties its course_id (a foreign key), and nothing else said what the money was for (1 Dec 2026).
    await conn.query(`UPDATE payments SET item_title=? WHERE tenant_id=? AND ${kind === 'course' ? 'course_id' : 'bundle_id'}=? AND COALESCE(item_title, '')=''`, [item.title, tenantId, id]);

    const [r] = await conn.query(`DELETE FROM ${TABLES[kind]} WHERE id=? AND tenant_id=?`, [id, tenantId]);
    if (!r.affectedRows) { await conn.rollback(); return refusal(404, kind === 'course' ? 'Course not found' : 'Bundle not found'); }
    if (typeof afterDelete === 'function') await afterDelete(conn);

    await writeAuditEvent({
      action: kind === 'course' ? 'catalog.course.deleted' : 'catalog.bundle.deleted',
      entityType: kind,
      entityId: id,
      severity: impact.total > 0 ? 'warning' : 'info',
      metadata: { title: item.title, certificates: impact, choice: impact.total > 0 ? choice : null, movedTo: choice === MOVE ? moveToId : null, moved, keptBack },
      req,
      db: conn,
    });
    await conn.commit();
    return { ok: true, certificates: impact, choice: impact.total > 0 ? choice : null, moved, keptBack };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = { KEEP, MOVE, certificateImpact, deleteCatalogItem };
