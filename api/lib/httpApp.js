'use strict';

const path = require('path');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const express = require('express');
const compression = require('compression');
const { recordRouteUsage } = require('./routeUsage');
const cors = require('cors');
const helmet = require('helmet');
const logger = require('./logger');
const errorMonitor = require('./errorMonitor');
const perfMonitor = require('./performanceMonitor');
const { cacheInvalidateLocal } = require('./db');
const { uuidv4 } = require('./id');
const { publishRealtimeEvent } = require('./realtime');
const { registerRoutes } = require('./registerRoutes');
const { createAdminAuditMiddleware } = require('../middleware/adminAudit');
const { sanitizeBody, sanitizeQuery, securityHeaders } = require('../middleware/sanitize');
const { resolveTenant } = require('../middleware/tenantContext');
const { legacyTenantContainment } = require('../middleware/legacyTenantContainment');
const { enforceAdminIpWhitelist } = require('../middleware/ipWhitelist');
const { adminLimiter } = require('../middleware/rateLimits');
const { adminFeatureGate, isPublicAdminPath } = require('./adminFeatureGate');
const { requireAuth, hasSignedToken } = require('../middleware/auth');
const { deleteRightsGuard } = require('./deleteRights');
const { cleanupMemoryPresence } = require('./onlineUsers');
const { flushPresence } = require('./staffPresence');
const { isDraining } = require('./processLifecycle');
const { instanceGuard: whatsappWebInstanceGuard } = require('./whatsappWeb');
const { speakArabic } = require('./arabicErrors');

const eventLoopDelay = monitorEventLoopDelay({ resolution: 20 });
eventLoopDelay.enable();

function originPolicy() {
  const configured = (process.env.ALLOWED_ORIGINS || '').split(',').map((value) => value.trim());
  const allowed = process.env.NODE_ENV === 'production'
    ? configured.filter((origin) => origin && !origin.includes('localhost') && !origin.includes('127.0.0.1'))
    : configured;
  const local = (origin) => process.env.NODE_ENV !== 'production'
    && /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin);
  return (origin) => !origin || allowed.includes(origin) || local(origin);
}

/**
 * A browser request that changes something, carries the session cookie, and
 * names an Origin the institute does not own is refused.
 *
 * The session cookie is SameSite=None (the admin and the API live on different
 * hosts), so a page on any other site can make the browser attach it. CORS stops
 * that page READING the answer; it does not stop the request being made, and a
 * write does not need its answer read. Browsers always send Origin on a
 * cross-site write, so checking it closes that without a token. Same-origin
 * requests (Origin host = the host asked), the allow-list in ALLOWED_ORIGINS and
 * requests with no cookie — webhooks, provider callbacks, scripts using a bearer
 * header — are untouched.
 */
function csrfOriginGuard() {
  const isAllowed = originPolicy();
  const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
  return (req, res, next) => {
    if (SAFE.has(req.method)) return next();
    const origin = req.headers.origin;
    const hasSession = /(?:^|;\s*)authToken=/.test(req.headers.cookie || '');
    // No Origin on a write is rare from a browser, but it happens (some
    // privacy extensions and older engines strip it). Sec-Fetch-Site cannot be
    // set by a page and still says where the request came from: a cross-site
    // write carrying the session is refused on that alone.
    if (!origin && hasSession && String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site'
        && String(process.env.CSRF_ORIGIN_ENFORCE || '').toLowerCase() !== 'false') {
      return res.status(403).json({ error: 'Origin not allowed', code: 'ORIGIN_NOT_ALLOWED' });
    }
    if (!origin || !hasSession) return next();
    if (isAllowed(origin)) return next();
    try {
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
      if (host && new URL(origin).host.toLowerCase() === host) return next();
    } catch (_) { /* a malformed Origin is refused below */ }
    // Refused unless CSRF_ORIGIN_ENFORCE=false (MED-12 of the 7 Oct 2026 audit).
    // It shipped report-only: behind the reference nginx the Host the API sees
    // is the upstream's, so a deployment whose ALLOWED_ORIGINS did not list its
    // own admin and site origins would have had every write refused. Neither
    // production nor staging logged one such write from August to October, and
    // production turned enforcement on. A new deployment that needs the old
    // behaviour while it lists its origins sets the variable to false.
    if (String(process.env.CSRF_ORIGIN_ENFORCE || '').toLowerCase() === 'false') {
      require('./logger').warn('[csrf] write from an unlisted origin (not blocked: CSRF_ORIGIN_ENFORCE=false)', {
        origin, method: req.method, path: req.path,
      });
      return next();
    }
    return res.status(403).json({ error: 'Origin not allowed', code: 'ORIGIN_NOT_ALLOWED' });
  };
}

function corsConfig() {
  const isAllowed = originPolicy();
  return {
    origin: (origin, callback) => callback(null, isAllowed(origin)),
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS', 'PUT'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Cookie', 'X-Tenant-Id', 'Idempotency-Key', 'X-Preview-Staff'],
    credentials: true,
  };
}

// The internals (memory, CPU, pool, queue depths, Redis) are for the people who run
// the server. A caller on the box itself, or one holding HEALTH_TOKEN, gets them;
// anybody else gets only whether the service is up — which is all an uptime
// monitor needs, and nothing a stranger can use to time an attack.
function privilegedHealthCaller(req) {
  const token = String(process.env.HEALTH_TOKEN || '');
  const given = String(req.headers['x-health-token'] || '');
  if (token && given.length === token.length
    && require('crypto').timingSafeEqual(Buffer.from(given), Buffer.from(token))) return true;
  const ip = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  const forwarded = Boolean(req.headers['x-forwarded-for']);
  return !forwarded && (ip === '127.0.0.1' || ip === '::1');
}

function registerHealthRoutes(app, pool) {
  app.get('/api/health/live', (_req, res) => {
    res.json({ status: 'ok', service: 'mahad-api', time: new Date().toISOString() });
  });
  app.get('/api/health/detailed', async (req, res) => {
    const started = Date.now();
    let db = { ok: false, ms: null, error: null };
    try {
      await pool.query('SELECT 1');
      db = { ok: true, ms: Date.now() - started, error: null };
    } catch (error) {
      db = { ok: false, ms: Date.now() - started, error: error.code || error.message };
    }
    const redis = await require('./rateLimitStore').redisHealth();
    const dependenciesOk = db.ok && (!redis.enabled || redis.ok);
    if (!privilegedHealthCaller(req)) {
      return res.status(dependenciesOk ? 200 : 503).json({ status: dependenciesOk ? 'ok' : 'degraded' });
    }
    const memory = process.memoryUsage();
    const rawPool = pool.pool || {};
    const totalConnections = rawPool._allConnections?.length || 0;
    const freeConnections = rawPool._freeConnections?.length || 0;
    const cpu = process.cpuUsage();
    const uptimeSec = Math.max(process.uptime(), 0.001);
    res.status(dependenciesOk ? 200 : 503).json({
      status: dependenciesOk ? 'ok' : 'degraded',
      service: 'mahad-api',
      db,
      redis,
      uptimeSec: Math.round(uptimeSec),
      rssMB: Math.round(memory.rss / 1048576),
      cpuAveragePercent: Number((((cpu.user + cpu.system) / 1e6) / uptimeSec * 100).toFixed(2)),
      eventLoop: {
        p95Ms: Number((eventLoopDelay.percentile(95) / 1e6).toFixed(2)),
        maxMs: Number((eventLoopDelay.max / 1e6).toFixed(2)),
      },
      dbPool: {
        active: Math.max(totalConnections - freeConnections, 0),
        free: freeConnections,
        total: totalConnections,
        queued: rawPool._connectionQueue?.length || 0,
        limit: rawPool.config?.connectionLimit || null,
      },
      errorMonitor: errorMonitor.isActive() ? 'active' : 'logs-only',
      // From day 330 of the signing secrets. It does not turn the status to
      // degraded — the service is fine today — but the next restart after day
      // 370 is refused, and this is where whoever runs the box looks first.
      secretRotation: require('./productionConfig').secretRotationStatus(),
      time: new Date().toISOString(),
    });
  });
  app.get('/api/health/queues', async (req, res) => {
    try {
      const jobs = await require('./jobQueue').healthSnapshot();
      const ok = jobs.stale === 0 && jobs.dead === 0;
      if (!privilegedHealthCaller(req)) return res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded' });
      res.status(ok ? 200 : 503).json({
        status: ok ? 'ok' : 'degraded',
        backend: 'mysql',
        jobs,
        time: new Date().toISOString(),
      });
    } catch (error) {
      res.status(503).json({
        status: 'unavailable',
        backend: 'mysql',
        error: error.code || error.message,
        time: new Date().toISOString(),
      });
    }
  });
}

// How long each request took, how much of it was the database, how many queries it made and how much it
// sent — kept per endpoint for «مراقبة السيرفر» (lib/performanceMonitor.js). First in the chain after
// compression, so the tenant lookup and the body parsing count too.
function timeRequests(req, res, next) {
  if (req.path === '/api/health/live' || req.path === '/api/health') return next();
  const started = Date.now();
  let bytes = 0;
  const count = chunk => { if (chunk && typeof chunk !== 'function') bytes += typeof chunk === 'string' ? Buffer.byteLength(chunk) : (chunk.length || 0); };
  const write = res.write.bind(res);
  const end = res.end.bind(res);
  res.write = (chunk, ...rest) => { count(chunk); return write(chunk, ...rest); };
  res.end = (chunk, ...rest) => { count(chunk); return end(chunk, ...rest); };
  return perfMonitor.runInRequest(store => {
    res.on('finish', () => {
      // The pattern that matched (`/api/admin/join-us/:id`), so ids do not make a route per row.
      const matched = req.route && req.route.path !== undefined ? `${req.baseUrl || ''}${String(req.route.path)}` : null;
      perfMonitor.recordRequest({
        method: req.method, route: matched || (req.path.startsWith('/api/') ? 'unmatched /api' : 'static or other'),
        status: res.statusCode, ms: Date.now() - started, bytes, store,
      });
      // Kept per day across restarts (lib/routeUsage.js): the only way to know which routes nobody calls.
      if (matched) recordRouteUsage(req.method, matched, res.statusCode);
    });
    next();
  });
}

// The panel's counters (lead statistics, the follow-up bell, today's revenue) are held for a few seconds under
// «figures:». Any write that succeeded after they were computed may have changed them — a status moved, a lead assigned or captured by the website
// form — so the first one drops them, and the next read counts again.
//
// Not every write changes a figure. A student's open account page posts /api/me/heartbeat every minute, a lecture being watched patches its
// progress, a staff session renews its token every half hour: with thirty people online that was a write every two seconds, each one
// emptying the counters of everybody's screen, so the held figures were never held and every dashboard recounted its tables on every read
// (1 Nov 2026: «السيستم بيفضل يعمل ريفريش كتير لكل الموظفين»). These writes touch no lead, client, payment, ticket or inbox count. Nor does a visitor's
// step through the ad funnel (routes/funnel.js), posted on every page and click of the site. Nor a message arriving from WhatsApp, Messenger or
// the mail service: each one emptied every dashboard's counters, many times a minute on a busy inbox (7 Dec 2026 review, P1); the board's own
// 20-second hold covers its inbox number. Paymob's and the lead forms' webhooks still drop them: they bring money and leads.
const QUIET_WRITES = /^\/api\/(me\/(heartbeat|progress)|lectures\/[^/]+\/view|push\/(subscribe|test-send)|auth\/(refresh|logout)|staff\/(me\/preferences|presence)|admin\/hr\/staff-messages\/mark-read|staff\/announcements\/[^/]+\/seen|public\/funnel-step|webhooks\/(whatsapp\/meta|messenger|brevo))\/?$/;
const isQuietWrite = path => QUIET_WRITES.test(String(path || '').split('?')[0]);

function dropFiguresAfterWrites(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS' && !isQuietWrite(req.originalUrl || req.url)) {
    res.on('finish', () => {
      if (res.statusCode < 400) {
        cacheInvalidateLocal('figures:');
        // only a write that can change a client's list row makes the next list wait for fresh facts (lib/clientListFacts.js)
        const facts = require('./clientListFacts');
        if (facts.changesClientFacts(req)) facts.noteWrite(req.staffRecord?.id || req.user?.uid || null);
      }
    });
  }
  next();
}

// From SIGTERM to exit (lib/processLifecycle.js): close each connection after
// its answer, so nginx opens a fresh one — to the other instance, since this
// one no longer listens — and report «draining» to health checks. Each answer
// also names the instance (MAHAD_INSTANCE), to see which one served it.
function drainingAnswers(req, res, next) {
  if (process.env.MAHAD_INSTANCE) res.setHeader('X-Mahad-Instance', process.env.MAHAD_INSTANCE);
  if (!isDraining()) return next();
  res.setHeader('Connection', 'close');
  if (req.path === '/api/health' || req.path.startsWith('/api/health/')) {
    return res.status(503).json({ status: 'draining' });
  }
  return next();
}

function createHttpApp({ pool, brandAssetRoot }) {
  const app = express();
  const proxyHops = Number(process.env.TRUST_PROXY_HOPS);
  app.set('trust proxy', Number.isInteger(proxyHops) && proxyHops >= 0 ? proxyHops : 1);
  app.use(drainingAnswers);
  app.use(compression());
  app.use(timeRequests);
  app.use(dropFiguresAfterWrites);

  const corsOptions = corsConfig();
  app.options('*', cors(corsOptions));
  app.use(cors(corsOptions));
  app.use(csrfOriginGuard());
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'none'"], objectSrc: ["'none'"],
        frameSrc: ["'none'"], baseUri: ["'self'"],
      },
    },
  }));
  // 10 MB is for signed-in users (a transfer receipt, a picture); a request with
  // no session — every public form, webhook and scan — gets 1 MB. The body used
  // to be read in full up to 10 MB for anyone, before any rate limit could look at
  // it, so a stranger could make the server buffer and parse ten megabytes a call.
  // The token is verified, not just looked for: `Cookie: authToken=anything`
  // used to be enough for the 10 MB limit.
  const keepRaw = (req, _res, buffer) => { req.rawBody = buffer; };
  const signedInParser = express.json({ limit: '10mb', verify: keepRaw });
  const anonymousParser = express.json({ limit: '1mb', verify: keepRaw });
  app.use((req, res, next) => (hasSignedToken(req) ? signedInParser : anonymousParser)(req, res, next));
  app.use(sanitizeBody);
  app.use(sanitizeQuery);
  app.use(securityHeaders);
  app.use((req, res, next) => {
    req.reqId = uuidv4();
    res.setHeader('X-Request-ID', req.reqId);
    next();
  });
  app.use(resolveTenant);
  app.use(legacyTenantContainment);
  app.use((req, res, next) => {
    if (req.path === '/api/health/live' || req.path === '/api/health') return next();
    const started = Date.now();
    // Why a request was refused, on its log line: 80 of 103 sign-ups and 29 of 45 code checks were refused on 1–9 Dec 2026 with nothing to say
    // why (report code item 13). The answer's own code, or its message cut short, is kept; emails and phone numbers in it are masked.
    let reason = null;
    const json = res.json.bind(res);
    res.json = body => {
      if (res.statusCode >= 400 && body && typeof body === 'object') {
        const said = body.code || body.error || body.message;
        if (said) reason = String(said).replace(/[^\s@]+@[^\s@]+/g, '[EMAIL]').replace(/\+?\d[\d\s-]{6,}\d/g, '[PHONE]').slice(0, 120);
      }
      return json(body);
    };
    res.on('finish', () => {
      const meta = { reqId: req.reqId, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - started };
      if (reason && res.statusCode >= 400) meta.reason = reason;
      // A refusal says which role asked, so a screen that asks for what its user may not have can be found (9 Dec 2026: 88 refusals, no way to tell whose).
      if (res.statusCode === 403 && req.staffRecord?.role) meta.role = String(req.staffRecord.role).slice(0, 40);
      if (res.statusCode >= 500) {
        logger.error('http', meta);
        try { errorMonitor.recordError(meta); } catch { /* optional monitor */ }
      } else if (res.statusCode >= 400) logger.warn('http', meta);
      else logger.info('http', meta);
    });
    next();
  });
  registerHealthRoutes(app, pool);
  app.use((req, res, next) => {
    res.setTimeout(45000, () => {
      if (!res.headersSent) res.status(408).json({ error: 'Request timeout' });
    });
    next();
  });

  for (const { key, purpose } of [
    { key: 'DB_HOST', purpose: 'MySQL DB connection' },
    { key: 'DB_USER', purpose: 'MySQL DB connection' },
    { key: 'DB_PASSWORD', purpose: 'MySQL DB connection' },
    { key: 'DB_NAME', purpose: 'MySQL DB connection' },
  ]) {
    if (!process.env[key]) logger.error(`[CONFIG] ⚠️  ${key} is not set in .env (${purpose}) — server may fail to start correctly.`);
  }

  // The staff routes write too — a welcome login, a leave, a resignation, a
  // client's contact — and none of it reached the activity log (MED-13).
  // The reps' linked WhatsApp lives in one process (lib/whatsappWeb.js waWebMode).
  app.use('/api/staff/whatsapp-web', whatsappWebInstanceGuard);
  const auditWrites = createAdminAuditMiddleware({ pool, uuidv4, publishRealtimeEvent });
  // Staff read every refusal in Arabic (lib/arabicErrors.js).
  app.use('/api/admin', speakArabic);
  app.use('/api/staff', speakArabic);
  app.use('/api/admin', auditWrites);
  app.use('/api/staff', auditWrites);
  // Every act on a client, in their history and the activity log (lib/clientActs.js).
  app.use(require('./clientActs').recordClientActs);
  app.use('/api/admin', adminLimiter);
  app.use('/api/staff', adminLimiter);
  app.use('/api/admin', (req, res, next) => {
    const pathname = req.originalUrl?.split('?')[0] || req.path || '';
    return isPublicAdminPath(pathname) ? next() : requireAuth(req, res, next);
  });
  app.use('/api/admin', adminFeatureGate);
  // «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان» (the
  // owner, 12 Oct 2026). Every HTTP DELETE a member of staff can send goes
  // through this one door, ahead of every router, so a route added tomorrow is
  // covered without anyone remembering to. The exemptions and the list live in
  // lib/deleteRights.js.
  app.use('/api/admin', deleteRightsGuard);
  app.use('/api/staff', deleteRightsGuard);
  // Unref'd like every timer here: the listening server keeps the process up,
  // and an app built without one (a test) must be able to exit.
  setInterval(() => { cleanupMemoryPresence(); flushPresence(); }, 60 * 1000).unref?.();
  app.use(enforceAdminIpWhitelist);
  app.use('/uploads/branding', express.static(brandAssetRoot, {
    dotfiles: 'deny', etag: true, immutable: true, maxAge: '365d', fallthrough: true,
  }));

  registerRoutes(app);
  app.get('/favicon.ico', (_req, res) => res.status(204).end());
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
  if (process.env.STATIC_DIR) {
    app.get('*', (_req, res) => {
      res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.set('Pragma', 'no-cache');
      res.sendFile(path.resolve(process.env.STATIC_DIR, 'index.html'));
    });
  } else {
    app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  }
  app.use((error, req, res, _next) => {
    // The body parser's own refusals (too large, bad encoding) are the client's
    // doing: answer with their status rather than a 500 that also pages us.
    if (error?.type === 'entity.too.large' || error?.status === 413) {
      if (res.headersSent) return;
      return res.status(413).json({ error: 'حجم الطلب أكبر من المسموح.', code: 'PAYLOAD_TOO_LARGE' });
    }
    if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
      if (res.headersSent) return;
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
    if (error?.type && error.expose && error.status >= 400 && error.status < 500 && !res.headersSent) {
      return res.status(error.status).json({ error: 'Invalid request body' });
    }
    logger.error('unhandled route error', {
      reqId: req.reqId, method: req.method, path: req.path, msg: error.message, stack: error.stack,
    });
    errorMonitor.captureException(error, { reqId: req.reqId, method: req.method, path: req.path });
    if (res.headersSent) return;
    res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}

module.exports = { createHttpApp, corsConfig, csrfOriginGuard, registerHealthRoutes, timeRequests, dropFiguresAfterWrites, drainingAnswers, isQuietWrite };
