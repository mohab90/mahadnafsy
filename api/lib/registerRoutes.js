'use strict';

const routeModules = [
  ['/', '../routes/auth'],
  ['/', '../routes/public'],
  ['/', '../routes/automation'],
  ['/', '../routes/abandoned-checkout'],
  ['/', '../routes/campaigns'],
  ['/', '../routes/support'],
  ['/', '../routes/admin-utils'],
  ['/', '../routes/privacy'],
  ['/', '../routes/finance'],
  ['/', '../routes/finance-operations'],
  ['/', '../routes/finance-documents'],
  ['/', '../routes/finance-planning'],
  ['/', '../routes/finance-payments-register'],
  ['/', '../routes/analytics'],
  ['/', '../routes/crm-advanced'],
  ['/', '../routes/management-reports'],
  ['/', '../routes/management-hub'],
  ['/', '../routes/finance-summary'],
  ['/', '../routes/ai-autopilot'],
  ['/', '../routes/crm-sequences'],
  ['/', '../routes/crm-quotes'],
  ['/', '../routes/crm-coaching'],
  ['/', '../routes/misc'],
  ['/', '../routes/notifications'],
  ['/', '../routes/loyalty'],
  ['/', '../routes/orders'],
  ['/', '../routes/orders-page'],
  ['/', '../routes/push'],
  ['/', '../routes/upload'],
  ['/', '../routes/course-documents'],
  ['/', '../routes/admin-bootstrap'],
  ['/', '../routes/branch-books'],
  ['/', '../routes/config'],
  ['/', '../routes/community'],
  ['/', '../routes/communityQuizzes'],
  ['/', '../routes/inbox'],
  ['/', '../routes/daqqi-rounds'],
  ['/', '../routes/clientRatings'],
  ['/', '../routes/liveStreams'],
  ['/', '../routes/lecturer-portal'],
  ['/', '../routes/dokkiReports'],
  ['/', '../routes/dokki-operations'],
  ['/', '../routes/public-orders'],
  ['/', '../routes/public-pricing'],
  ['/', '../routes/catalog-pricing'],
  ['/', '../routes/permissions-review'],
  ['/', '../routes/egyptian-pricing'],
  ['/', '../routes/imageProxy'],
  ['/', '../routes/media'],
  ['/', '../routes/certificates'],
  ['/', '../routes/warehouse-certificates'],
  ['/', '../routes/instituteCertificates'],
  ['/', '../routes/dokkiCertificateRequests'],
  ['/', '../routes/dokkiRoundCertificates'],
  ['/', '../routes/client-maintenance'],
  ['/', '../routes/accounting'],
  ['/', '../routes/server-monitor'],
  ['/', '../routes/promo-codes'],
  ['/', '../routes/crm-ops'],
  ['/', '../routes/communication-admin'],
  ['/', '../routes/admin-operations'],
  ['/', '../routes/lead-capture-crm'],
  ['/', '../routes/registrations'],
  ['/', '../routes/section-tabs'],
  ['/', '../routes/table-layouts'],
  ['/', '../routes/collection-distribution'],
  ['/', '../routes/follow-up-pool'],
  ['/', '../routes/admin-ai-agent'],
  ['/', '../routes/facebook-leads-webhook'],
  ['/', '../routes/whatsapp-webhook'],
  ['/', '../routes/messenger-webhook'],
  ['/', '../routes/email-webhook'],
  ['/', '../routes/messaging-channels'],
  ['/', '../routes/whatsapp-campaigns'],
  ['/', '../routes/messaging-inbox'],
  ['/', '../routes/whatsapp-web'],
  ['/', '../routes/whatsapp-web-crm'],
  ['/', '../routes/staff-announcements'],
  ['/', '../routes/team-inbox'],
  ['/', '../routes/social-contacts'],
  ['/', '../routes/social-posts'],
  ['/', '../routes/google-analytics'],
  ['/', '../routes/extra-requests'],
  ['/', '../routes/inbox-bot'],
  ['/', '../routes/page-audience'],
  ['/', '../routes/payment-corrections'],
  ['/', '../routes/profile'],
  ['/', '../routes/staff'],
  ['/', '../routes/core'],
  ['/', '../routes/subscriber-qr'],
  ['/', '../routes/admin'],
  ['/', '../routes/lms-admin'],
  ['/', '../routes/payments'],
  ['/', '../routes/installments'],
  ['/', '../routes/crm-tools'],
  ['/', '../routes/subscriber-payments'],
  ['/', '../routes/payment-intents'],
  ['/', '../routes/payment-proofs'],
  ['/', '../routes/accounting-erp'],
  ['/', '../routes/monitoring'],
  ['/', '../routes/integrity-repair'],
  ['/', '../routes/funnel'],
  ['/', '../routes/lms'],
  ['/api/customer-assistant', '../routes/customer-assistant'],
  ['/', '../routes/gsheets'],
  ['/', '../routes/hr'],
  ['/', '../routes/docs'],
  ['/', '../routes/payments-admin'],
  ['/', '../routes/connector-diagnostics'],
  ['/', '../routes/branding-assets'],
  ['/', '../routes/seo-pages'],
  ['/', '../routes/me-next-step'],
  ['/', '../routes/me-payments'],
  ['/', '../routes/me-photos'],
];

// Express 4 does not forward a rejected Promise from an async route to the
// application error middleware. Wrap every async endpoint once at registration
// time so connection failures and unexpected exceptions cannot become unhandled
// rejections. Nested routers are traversed as well.
function wrapAsyncRouteHandlers(router, visited = new WeakSet()) {
  if (!router || typeof router !== 'function' || visited.has(router)) return router;
  visited.add(router);
  for (const layer of router.stack || []) {
    if (layer.route) {
      for (const routeLayer of layer.route.stack || []) {
        const original = routeLayer.handle;
        if (original?.constructor?.name !== 'AsyncFunction' || original.length === 4) continue;
        routeLayer.handle = function asyncRouteBoundary(req, res, next) {
          return Promise.resolve(original(req, res, next)).catch(next);
        };
      }
    } else if (layer.handle?.stack) {
      wrapAsyncRouteHandlers(layer.handle, visited);
    }
  }
  return router;
}

function registerRoutes(app) {
  for (const [mountPath, modulePath] of routeModules) {
    app.use(mountPath, wrapAsyncRouteHandlers(require(modulePath)));
  }
}

module.exports = { registerRoutes, routeModules, wrapAsyncRouteHandlers };
