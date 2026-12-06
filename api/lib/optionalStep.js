'use strict';

/**
 * A step inside a money transaction that may fail without failing the money (a notification, an audit line, the refunds ledger): its error is swallowed — unless the
 * database ended the whole transaction. A deadlock rolls every statement before it back, and carrying on would commit what follows in autocommit, half a correction or a
 * refund without its ledger row (code review, 6 Dec 2026). Those are thrown, so the caller's rollback runs and the user is asked to try again.
 */
const ENDS_THE_TRANSACTION = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT', 'ER_QUERY_INTERRUPTED', 'PROTOCOL_CONNECTION_LOST', 'ECONNRESET']);

function optionalStep(promise, fallback = undefined) {
  return Promise.resolve(promise).catch(error => {
    if (ENDS_THE_TRANSACTION.has(error?.code)) throw error;
    return fallback;
  });
}

/** The same, as a .catch handler: `step().catch(ignoreUnlessFatal)`. */
function ignoreUnlessFatal(error) {
  if (ENDS_THE_TRANSACTION.has(error?.code)) throw error;
}

module.exports = { optionalStep, ignoreUnlessFatal, ENDS_THE_TRANSACTION };
