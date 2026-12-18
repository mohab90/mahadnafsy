'use strict';

const { promoteLegacyEmailSequenceQueue } = require('./emailSequence');
const { syncAllConfiguredSheets } = require('./sheets');

function recurring(queue, type, everyMs, options = {}) {
  return queue.enqueue(type, {}, {
    ...options,
    dedupeKey: queue.recurringDedupeKey(type, everyMs),
  });
}

function startBackgroundScheduler({ pool, logger, port }) {
  require('./dbBackup').scheduleDbBackup();
  require('./errorMonitor').initErrorMonitor();

  if (process.env.ARCHIVE_ACTIVITY_LOGS === 'true') {
    const archive = () => require('./archiveJob').archiveActivityLogs(pool).catch(() => {});
    setTimeout(archive, 10 * 60 * 1000).unref?.();
    const interval = setInterval(archive, 24 * 60 * 60 * 1000);
    interval.unref?.();
  }

  const enabled = process.env.NODE_ENV === 'production' || process.env.ENABLE_LOCAL_JOBS === '1';
  if (!enabled) {
    logger.info('[jobs] background scheduler disabled outside production');
    return { enabled: false };
  }

  const queue = require('./jobQueue');
  const scheduledJobs = require('./scheduledJobHandlers').createScheduledJobHandlers({ pool, logger });
  const subscriptionBilling = require('./subscriptionBilling');
  const { lockedJob } = require('./jobLock');
  const intervals = [];
  const timeouts = [];
  const later = (fn, delay) => {
    const timer = setTimeout(fn, delay);
    timer.unref?.();
    timeouts.push(timer);
  };
  const repeat = (fn, everyMs) => {
    const timer = setInterval(fn, everyMs);
    timer.unref?.();
    intervals.push(timer);
  };
  const schedule = (type, everyMs, delay = 0, options = {}) => {
    const enqueue = () => recurring(queue, type, everyMs, options).catch(error =>
      logger.warn(`[jobs] enqueue ${type} failed:`, error.message));
    if (delay) later(enqueue, delay); else enqueue();
    repeat(enqueue, everyMs);
  };

  require('./hrAuditRetentionJob').scheduleHrAuditRetention({ pool, logger });
  // Daily trim of the tables that only grew (lib/dataRetention.js), half an
  // hour after boot so a deploy is long settled.
  later(() => {
    const trim = lockedJob('data_retention', () => require('./dataRetention').runDataRetention({ pool, logger }));
    trim();
    repeat(trim, 24 * 60 * 60 * 1000);
  }, 30 * 60 * 1000);

  // Yesterday's unmarked working days, for tenants that switched automatic
  // absence on (lib/autoAbsence.js — off by default). Hourly and idempotent: the
  // insert ignores a day that already has a row, so repeats and a second instance
  // change nothing.
  later(() => {
    const run = lockedJob('auto_absence', async () => {
      try {
        const { markAutoAbsences } = require('./autoAbsence');
        const [tenants] = await pool.query("SELECT id FROM tenants WHERE status='active'").catch(() => [[]]);
        for (const tenant of (tenants.length ? tenants : [{ id: process.env.DEFAULT_TENANT_ID || 'tenant-default' }])) {
          const result = await markAutoAbsences({ pool, tenantId: tenant.id });
          if (result.marked) logger.info(`[jobs] auto-absence ${tenant.id} ${result.date}: ${result.marked}`);
        }
      } catch (error) { logger.warn('[jobs] auto-absence failed:', error.message); }
    });
    run();
    repeat(run, 60 * 60 * 1000);
  }, 5 * 60 * 1000);

  later(() => {
    const sync = lockedJob('sheets_sync', () => syncAllConfiguredSheets(undefined, { autoOnly: true })
      .then(result => {
        if (result?.imported) logger.info(`[jobs] Google Sheets imported=${result.imported}`);
      })
      .catch(error => logger.warn('[jobs] Google Sheets sync failed:', error.message)));
    sync();
    repeat(sync, 30 * 60 * 1000);
  }, 20000);
  // Collection officers' linked sheets (lib/collectionSheets.js), offset from
  // the leads sync above.
  later(() => {
    const sync = lockedJob('collection_sheets_sync', () => require('./collectionSheets').syncAllCollectionSheets()
      .then(result => {
        if (result?.created) logger.info(`[jobs] collection sheets created=${result.created}`);
      })
      .catch(error => logger.warn('[jobs] collection sheets sync failed:', error.message)));
    sync();
    repeat(sync, 30 * 60 * 1000);
  }, 5 * 60 * 1000);

  schedule('installment_reminder', 60 * 60 * 1000);
  schedule('pending_payment_reminder', 24 * 60 * 60 * 1000, 2 * 60 * 1000);
  schedule('fx_refresh', 24 * 60 * 60 * 1000, 30000);
  // Hourly, and soon after boot: the CRM screens read leads.score instead of
  // computing the formula live, so the column must be current — after a deploy
  // too, not six hours later.
  schedule('lead_score_refresh', 60 * 60 * 1000, 90 * 1000);
  // Daily, and offset well past the score refresh so the two are not
  // rewriting the same rows at once.
  schedule('lead_auto_archive', 24 * 60 * 60 * 1000, 20 * 60 * 1000);
  // Daily, past the score refresh: recounts the lead counters behind GET /api/admin/leads/stats (lib/leadsStatsAgg.js).
  schedule('leads_stats_reconcile', 24 * 60 * 60 * 1000, 35 * 60 * 1000);
  schedule('subscription_billing', 24 * 60 * 60 * 1000, 5 * 60 * 1000, { tenantId: 'system' });

  const automation = lockedJob('automation', () => require('./automationEngine')
    .runAutomationWorkflows({ actor: 'scheduled-automation' })
    .catch(error => logger.warn('[jobs] automation failed:', error.message)));
  later(() => { automation(); repeat(automation, 24 * 60 * 60 * 1000); }, 90000);
  later(() => {
    const reminder = lockedJob('daqqi_session_reminder', scheduledJobs.daqqiSessionReminder);
    reminder();
    repeat(reminder, 60 * 60 * 1000);
  }, 3 * 60 * 1000);
  // Paymob's settlements to the bank, recorded as transfers out of the Paymob box (lib/paymobSettlements.js), every six hours for the institutes that turned it on.
  later(() => {
    const settle = () => require('./scheduledJob').runScheduled(async function paymobSettlements(tenantId) {
      const paymob = require('./paymobSettlements');
      const settings = await paymob.getSettings(tenantId);
      if (!settings.auto_pull || !settings.bank_box) return;
      const result = await paymob.pullFromPaymob(tenantId, { actor: 'Paymob (تلقائي)' });
      if (!result.ok) logger.warn(`[jobs] paymob settlements: ${result.error}`);
    }, pool).catch(error => logger.warn('[jobs] paymob settlements failed:', error.message));
    settle();
    repeat(settle, 6 * 60 * 60 * 1000);
  }, 9 * 60 * 1000);
  // Leads left waiting once every rep reached the day's cap (lib/leadBacklog.js).
  later(() => {
    const backlog = lockedJob('lead_backlog', () => require('./leadBacklog').runLeadBacklog()
      .catch(error => logger.warn('[jobs] lead backlog failed:', error.message)));
    backlog();
    repeat(backlog, 60 * 60 * 1000);
  }, 8 * 60 * 1000);
  later(() => {
    const retargeting = lockedJob('lead_retargeting', scheduledJobs.leadRetargeting);
    retargeting();
    repeat(retargeting, 24 * 60 * 60 * 1000);
  }, 5 * 60 * 1000);
  later(() => {
    const waitlist = lockedJob('waitlist_notify', scheduledJobs.waitlistNotify);
    waitlist();
    repeat(waitlist, 30 * 60 * 1000);
  }, 7 * 60 * 1000);
  const dripCampaigns = lockedJob('crm_drip', () => require('./dripCampaigns')
    .processDripCampaigns({ pool, logger })
    .catch(error => logger.warn('[jobs] CRM drip failed:', error.message)));
  later(() => {
    dripCampaigns();
    repeat(dripCampaigns, 15 * 60 * 1000);
  }, 2 * 60 * 1000);

  // «يبعتي تقرير يومي علي الواتس اب بتاعي»: queued once its hour has come,
  // one a day by its dedupe key.
  const ownerReports = require('./ownerDailyReport');
  later(() => {
    const tick = () => ownerReports.queueDueOwnerReports({ queue, logger })
      .catch(error => logger.warn('[jobs] owner report tick failed:', error.message));
    tick();
    repeat(tick, 10 * 60 * 1000);
  }, 4 * 60 * 1000);

  // The assistant's daily report (lib/dailyChecksJob.js, the owner 3 Dec 2026): bookings at odd prices and what clients owe, from 10:00 Cairo, once a day.
  later(() => {
    const tick = lockedJob('daily_checks', () => require('./dailyChecksJob').runDailyChecksIfDue({ logger })
      .catch(error => logger.warn('[jobs] daily checks failed:', error.message)));
    tick();
    repeat(tick, 30 * 60 * 1000);
  }, 6 * 60 * 1000);

  // The signing secrets refuse the boot at 370 days and nobody was told
  // beforehand (lib/secretRotationAlert.js). From day 330 the owner hears it on
  // WhatsApp; asked every six hours, sent once a week per number by the
  // outbox's dedupe key.
  later(() => {
    const tick = lockedJob('secret_rotation_alert', () => require('./secretRotationAlert')
      .queueSecretRotationAlerts({ logger })
      .then(queued => { if (queued) logger.warn(`[jobs] signing secrets due for rotation — owner warned on ${queued} number(s)`); })
      .catch(error => logger.warn('[jobs] secret rotation alert failed:', error.message)));
    tick();
    repeat(tick, 6 * 60 * 60 * 1000);
  }, 12 * 60 * 1000);

  // A disk at DISK_ALERT_PERCENT (80%) or more WhatsApps the owner-report
  // numbers, once a week per disk by its dedupe key (lib/diskUsage.js).
  later(() => {
    const check = lockedJob('disk_alert', () => require('./diskUsage').alertOnFullDisks({ pool, logger })
      .catch(error => logger.warn('[jobs] disk check failed:', error.message)));
    check();
    repeat(check, 6 * 60 * 60 * 1000);
  }, 12 * 60 * 1000);

  // STORAGE_DRIVER=s3: new uploads move to the bucket as they arrive
  // (lib/storedFiles.js); this picks up any a restart or a bucket outage left
  // on the disk. Off, and not even scheduled, with the default local driver.
  if (require('./objectStorage').writesToBucket()) {
    later(() => {
      const sweep = lockedJob('storage_offload', async () => {
        const { createDbLedger } = require('./storageLedger');
        const result = await require('./storageOffload').offloadPendingUploads({
          client: require('./objectStorage').remoteStore(), ledger: createDbLedger(pool), logger,
        });
        if (result.moved || result.failed) logger.info(`[jobs] storage offload moved=${result.moved} failed=${result.failed}`);
      });
      sweep();
      repeat(sweep, 10 * 60 * 1000);
    }, 3 * 60 * 1000);
  }

  // The delete right that followed a spelling of a name becomes a saved list of those accounts, once per tenant (lib/deleteRights.js).
  later(() => lockedJob('delete_rights_freeze', async () => {
    const [tenants] = await pool.query('SELECT DISTINCT tenant_id FROM staff WHERE is_active=1 AND deleted_at IS NULL');
    for (const { tenant_id: tenantId } of tenants) {
      const result = await require('./deleteRights').freezeDefaultDeleteRights(tenantId);
      if (result.frozen) logger.info(`[delete-rights] the name rule became a saved list for ${tenantId}: ${result.names.join('، ')}`);
    }
  })().catch(error => logger.warn('[jobs] delete rights freeze failed:', error.message)), 4 * 60 * 1000);

  // «مراقبة وتنبيهات»: every five minutes — errors, request storms, slowness, the nightly backup and its off-site copy, the stuck outbox. Each
  // finding is one WhatsApp to the owner-report numbers per quiet window (lib/opsWatchdog.js); OPS_HEARTBEAT_URL adds the outside dead-man's switch.
  later(() => {
    const watch = lockedJob('ops_watchdog', () => require('./opsWatchdog').runOpsWatchdog({ pool, logger })
      .catch(error => logger.warn('[jobs] ops watchdog failed:', error.message)));
    watch();
    repeat(watch, 5 * 60 * 1000);
  }, 2 * 60 * 1000);

  // On the dashboard, not on WhatsApp or e-mail — the channels that fail: a message channel that is down (lib/channelHealth.js) and an urgent
  // consultation past its hour (lib/urgentConsultations.js), every ten minutes, each told once (17 Dec 2026 live test).
  later(() => {
    const tenantId = process.env.DEFAULT_TENANT_ID || 'tenant-default';
    const alerts = lockedJob('dashboard_alerts', async () => {
      await require('./channelHealth').alertDownChannels(pool, tenantId)
        .catch(error => logger.warn('[jobs] channel health alert failed:', error.message));
      await require('./urgentConsultations').alertOverdueUrgentConsultations(pool, tenantId)
        .catch(error => logger.warn('[jobs] urgent consultation alert failed:', error.message));
    });
    alerts();
    repeat(alerts, 10 * 60 * 1000);
  }, 5 * 60 * 1000);

  later(() => {
    const tick = () => require('./aiAutopilot').queueDueAutopilot({ queue, logger })
      .catch(error => logger.warn('[jobs] ai autopilot tick failed:', error.message));
    tick();
    repeat(tick, 15 * 60 * 1000);
  }, 6 * 60 * 1000);

  const outbox = require('./outbox');
  const email = require('./email');
  const { outboxResultOf } = require('./emailDelivery');
  const sms = require('./otpProvider');
  const messenger = require('./messenger');
  const financeOutbox = require('./financeOutbox');
  const leadDealValue = require('./leadDealValue');
  const commissionCalc = require('./commissionCalc');
  const connectorEvents = require('./connectorEvents');
  const { processFacebookLeadEvent } = require('./facebookLeadEvents');
  const handlers = {
    fx_refresh: scheduledJobs.refreshFxRates,
    installment_reminder: scheduledJobs.installmentReminder,
    pending_payment_reminder: scheduledJobs.pendingPaymentReminder,
    lead_score_refresh: scheduledJobs.leadScoreRefresh,
    lead_auto_archive: scheduledJobs.leadAutoArchive,
    leads_stats_reconcile: scheduledJobs.leadsStatsReconcile,
    subscription_billing: () => subscriptionBilling.runSubscriptionBilling(),
    // «خلي السيستم يفيد نفسه»: SEO, community posts, study articles, quizzes.
    ai_autopilot: ({ tenantId, date, only }) => require('./aiAutopilot').runAutopilot({ tenantId, date, only }),
    // Built here, delivered by the outbox: one per number per day by its key,
    // and a number it did not reach is retried there, not by rebuilding the
    // report. A switched-off report queues nothing.
    owner_daily_report: async ({ tenantId, date }) => {
      await ownerReports.sendOwnerDailyReport({ tenantId, date, queue: true });
    },
  };
  // Three ticks, each its own lock (lib/jobLock.js exclusiveTick), so none
  // overlaps itself and none waits on another. Commission and a lead's deal
  // value used to share one tick with the WhatsApp sends: a provider hanging
  // for its 20 seconds a message held what a rep was owed behind the queue.
  const { exclusiveTick } = require('./jobLock');
  const messageWorker = exclusiveTick('message_outbox', async () => {
    await promoteLegacyEmailSequenceQueue();
    await outbox.drain({
      // A category queued with the message (a receipt is 'payment') survives
      // EMAIL_OUTBOUND_CATEGORIES the way the direct send does.
      email: async ({ recipient, subject, body, html, tenantId, category }) =>
        outboxResultOf(await email.sendEmail(recipient, subject, html || body || '', { tenantId, category })),
      // channelId decides which identity it goes out from — the company
      // number, or the rep's own WhatsApp the campaign was composed against.
      // The category the message was queued with. Every queued message was
      // sent as 'broadcast' — a receipt, a welcome, a reply to a ticket, an
      // alert to a rep — so the gate refused them all as bulk messaging, and
      // opening 'payment' could never have let a receipt through.
      // A message on an approved Meta template carries it in the payload (or
      // its kind has one set in «قوالب ميتا»); the text beside it is what a
      // number on any other provider receives (lib/whatsapp.js sendQueuedWhatsApp).
      whatsapp: ({ recipient, message, template, tenantId, channelId, staffId, category }) =>
        require('./whatsapp').sendQueuedWhatsApp(recipient, {
          message, template, tenantId, channelId, staffId, category: category || 'broadcast',
        }),
      messenger: async ({ recipient, message, tenantId, channelId }) => {
        const { getSendableChannel } = require('./messagingChannels');
        const resolved = await getSendableChannel({ tenantId, channelId, kind: 'messenger' });
        if (!resolved) return { ok: false, reason: 'not_configured' };
        return messenger.sendMessengerMessage(recipient, message || '', resolved.credentials, { automatic: true });
      },
      sms: ({ recipient, message, tenantId }) =>
        sms.sendSms({ phone: recipient, message: message || '', tenantId }),
    });
  });
  const financeWorker = exclusiveTick('finance_outbox', () => financeOutbox.drainFinanceOutbox({
    sync_lead_deal_value: ({ tenant_id: tenantId, payload }) =>
      leadDealValue.syncLeadDealValue(payload.subscriberId, tenantId, true),
    // Commission used to be computed in a setImmediate off the Paymob
    // callback whose catch only logged, so any fault silently dropped what a
    // rep was owed. Here a fault is retried by the outbox instead.
    record_commission: ({ tenant_id: tenantId, payload }) =>
      commissionCalc.recordCommissionForPayment({
        tenantId,
        paymentId: payload.paymentId,
        subscriberId: payload.subscriberId,
        amount: payload.amount,
        branchId: payload.branchId,
      }),
  }));
  const jobWorker = exclusiveTick('job_queue', async () => {
    await connectorEvents.drainConnectorEvents({
      facebook_leads: processFacebookLeadEvent,
    });
    await queue.processBatch(handlers, `srv-${process.pid}`);
  });
  repeat(messageWorker, 60 * 1000);
  repeat(financeWorker, 60 * 1000);
  repeat(jobWorker, 60 * 1000);

  const lifecycle = () => require('./lifecycle').scanScheduled()
    .catch(error => logger.warn('[lifecycle] scan failed:', error.message));
  later(() => { lifecycle(); repeat(lifecycle, 60 * 60 * 1000); }, 10 * 60 * 1000);

  const selfPing = () => {
    const delay = 10 * 60 * 1000 + Math.floor(Math.random() * 3 * 60 * 1000);
    later(() => {
      const request = require('http').get(
        `http://127.0.0.1:${port}/api/health`,
        { timeout: 5000 },
        response => response.resume()
      );
      request.on('error', () => {});
      request.end();
      selfPing();
    }, delay);
  };
  selfPing();
  logger.info('[jobs] background scheduler started');
  return { enabled: true, intervals, timeouts };
}

module.exports = { startBackgroundScheduler };
