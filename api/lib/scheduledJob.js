'use strict';

const { pool } = require('./db');
const logger = require('./logger');
const { DEFAULT_TENANT } = require('../middleware/tenantContext');

/**
 * Run a scheduled job for the institute (one institute: 16 Dec 2026, the owner «خليه مركز علي معهد واحد»).
 *
 * Nothing stops two API processes running the same job at the same minute. Staging runs with NODE_ENV=production on purpose, background
 * jobs included, so wherever two processes reach one database each customer got each reminder twice. A named lock that is not waited for
 * lets the first process run the job and the other skip it. A failure is logged, never thrown: every caller fires it without awaiting.
 */
async function runScheduled(task, db = pool) {
  const job = String(task.name || 'job').slice(0, 40);
  // Per database: named locks are server-wide (lib/lockName.js).
  const lockKey = require('./lockName').scopedLockName(`scheduled:${job}`);
  let lockConn = null;
  try {
    lockConn = await db.getConnection();
    const [[lock]] = await lockConn.query('SELECT GET_LOCK(?, 0) AS acquired', [lockKey]);
    if (Number(lock?.acquired) !== 1) {
      logger.info(`[scheduled] ${job} is running in another process — skipped here`);
      return;
    }
    await task(DEFAULT_TENANT);
  } catch (error) {
    logger.error(`[scheduled] ${job} failed`, { error: error.message });
  } finally {
    if (lockConn) {
      await lockConn.query('SELECT RELEASE_LOCK(?)', [lockKey]).catch(() => {});
      lockConn.release();
    }
  }
}

module.exports = { runScheduled };
