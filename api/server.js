'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
// The process clock is UTC, whatever the host is set to. Storage is UTC and the
// Cairo day and hour are asked for explicitly (lib/dates.js); a few readers use
// Date's local getters on values the pool returns (lib/helpers.js ymd(), the
// booking hour in routes/core/staffacct.js), and on a VPS set to Africa/Cairo
// those moved by the host's offset. Assigned before anything builds a Date.
process.env.TZ = 'UTC';

const logger = require('./lib/logger');
const { pool } = require('./lib/db');
const { ROOT: brandAssetRoot } = require('./lib/brandAssetStorage');
const { loadBlacklistFromDB } = require('./lib/token');
const { registerProcessLifecycle } = require('./lib/processLifecycle');
const { createHttpApp } = require('./lib/httpApp');
const { startProductionRuntimeGuard } = require('./lib/productionRuntimeGuard');
const { startBackgroundScheduler } = require('./lib/backgroundScheduler');

const PORT = Number.parseInt(process.env.PORT || '3001', 10);
// Which address to listen on (QA 56). Unset keeps every interface, as it always was: the Docker setup reaches the API across its network.
// A server where only nginx on the same machine talks to the API sets LISTEN_HOST=127.0.0.1, so port 3001 is not open to the internet.
const LISTEN_HOST = String(process.env.LISTEN_HOST || '').trim();
const role = require('./lib/processRole').processRole();
if (role === 'worker') {
  logger.error('[FATAL] MAHAD_ROLE=worker is started with worker.js; server.js serves HTTP');
  process.exit(1);
}
const criticalConfig = require('./lib/productionConfig').criticalProductionPolicy();
if (!criticalConfig.ok) {
  logger.error('[FATAL] Production secret policy failed', { errors: criticalConfig.errors });
  process.exit(1);
}
if (!process.env.DB_USER || !process.env.DB_PASSWORD || !process.env.DB_NAME) {
  logger.error('[FATAL] DB_USER / DB_PASSWORD / DB_NAME must be set in .env');
  process.exit(1);
}

const processLifecycle = registerProcessLifecycle({ logger, pool });
startProductionRuntimeGuard({ logger });
// Caches dropped in step with the other processes, if any (lib/cacheBus.js).
require('./lib/cacheBus').startCacheBus();

// Numbered migrations are the only schema authority. Runtime DDL is never
// registered by the HTTP process, including when legacy environment flags exist.
logger.info('[startup] numbered migrations are the exclusive schema authority');

const runMigrationsOnStartup = process.env.RUN_MIGRATIONS_ON_STARTUP == null
  ? process.env.NODE_ENV !== 'production'
  : process.env.RUN_MIGRATIONS_ON_STARTUP === 'true';
const migrationReady = runMigrationsOnStartup
  ? require('./lib/migrationRunner').runMigrations(pool)
  : Promise.resolve({ baseline: 0, applied: 0, failed: 0, bootstrapped: 0, unavailable: false, skipped: true });
if (!runMigrationsOnStartup) logger.info('[startup] migrations are delegated to the release job');
const app = createHttpApp({ pool, brandAssetRoot });
const listenOn = (cb) => (LISTEN_HOST ? app.listen(PORT, LISTEN_HOST, cb) : app.listen(PORT, cb));

migrationReady.then(migrationResult => {
  if (migrationResult.failed > 0) {
    throw new Error(`database preparation failed (${migrationResult.failed} migration error(s))`);
  }
  if (migrationResult.unavailable) {
    logger.warn('[migrate] database unavailable; API will start unready until MySQL recovers');
  }

  const server = listenOn(() => {
    server.keepAliveTimeout = 65000;
    server.headersTimeout = 66000;
    processLifecycle.setHttpServer(server);
    logger.info(`Mahad API running on port ${PORT}`);
    logger.info(`Live: http://localhost:${PORT}/api/health/live`);
    logger.info(`Ready: http://localhost:${PORT}/api/health`);

    loadBlacklistFromDB().catch(() => {});
    require('./lib/db').clockContract().then(clock => {
      if (clock.ok && clock.dbServerIsUtc !== false) logger.info('[clock] process and database sessions run in UTC', clock);
      else logger.warn('[clock] a clock is not UTC — see «مراقبة السيرفر» → ساعة السيستم', clock);
    }).catch(() => {});
    require('./lib/rbacOverrides').startRbacRefresh();
    // Which routes are called, per day, kept (migration 363); and the client lists' kept facts read in before the first list (lib/clientListFacts.js). Production only.
    if (process.env.NODE_ENV === 'production') { require('./lib/routeUsage').startRouteUsage({ pool, logger }); require('./routes/admin/stafflists').staffClientTools.warmClientFacts(pool, process.env.DEFAULT_TENANT_ID || 'tenant-default'); }
    require('./lib/messageTemplates').startTemplatesRefresh();
    // MAHAD_ROLE=web leaves the jobs to worker.js (lib/processRole.js).
    if (role === 'all') {
      startBackgroundScheduler({ pool, logger, port: PORT });
      require('./lib/routeJobs').startRouteJobs({ logger }); // once per deployment
      // After the migrations, not beside them: its whole-table checks held the
      // tables a migration's CREATE INDEX was waiting for.
      require('./lib/reconcileJob').startReconcileMonitor(pool);
    } else logger.info('[jobs] MAHAD_ROLE=web: background jobs run in worker.js');
    // Reps' linked WhatsApp sessions (the «واتساب» tab).
    require('./lib/whatsappWeb').startWhatsappWeb();
  });
}).catch(error => {
  logger.error('[FATAL] API not started because database preparation failed:', error.message);
  process.exitCode = 1;
  // Exit rather than linger. The process used to stay alive on its open pool and
  // timers after this — an API with no port, still running its integrity
  // monitor against the database — until someone noticed and killed it.
  setTimeout(() => process.exit(1), 500).unref?.();
});
