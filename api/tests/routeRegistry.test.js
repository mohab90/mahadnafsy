'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { routeModules } = require('../lib/registerRoutes');

test('route registry preserves one ordered mount for every router module', () => {
  // 96 since ../routes/email-webhook; 95 since ../routes/me-payments and ../routes/public-pricing; 93 since ../routes/lecturer-portal; 92 since ../routes/staff-announcements; 91 since ../routes/whatsapp-web-crm; 90 since ../routes/seo-pages and ../routes/me-next-step; 88 since ../routes/dokkiReports; 87 since ../routes/liveStreams; 86 since ../routes/instituteCertificates; 85 since ../routes/clientRatings; 84 since ../routes/payment-corrections; 83 with ../routes/page-audience (82 with ../routes/inbox-bot, 81 with ../routes/catalog-pricing). The count is pinned
  // so a module cannot be dropped from the registry unnoticed — a route file
  // that exists and is never mounted answers 404 with nothing anywhere saying why.
  assert.equal(routeModules.length, 114); // 114 since ../routes/integrity-repair (the repairs for «تنبيه سلامة البيانات المالية», 17 Dec 2026); 113 since ../routes/communityQuizzes (the community's interactive quizzes, 18 Dec 2026); 112 since the SaaS control plane (../routes/saas-admin, ../routes/tenant-domains) was removed on 16 Dec 2026 («خليه مركز علي معهد واحد»); 114 since ../routes/permissions-review («مراجعة الصلاحيات»: who can take data out or move money); 111 since ../routes/social-posts (the Facebook and Instagram posts); 110 since ../routes/warehouse-certificates («شهادات المخزن»: the warehouse sheet's certificates, each tied to its client); 109 since ../routes/social-contacts («عملاء السوشيال»: the people who wrote on Messenger, WhatsApp or Instagram, and adding one as a lead); 108 since ../routes/dokkiRoundCertificates (a Dokki round's clients with their certificates, and the round's batch print); 107 since ../routes/branch-books (the branch manager's boxes and month); 106 since ../routes/me-photos (a client's own photo and identity card → Drive); 105 since ../routes/management-hub and ../routes/finance-summary; 103 since ../routes/dokkiCertificateRequests; 102 since ../routes/student-ai was folded into ../routes/customer-assistant; 103 since ../routes/customer-assistant; 102 since ../routes/admin-ai-agent; 101 since ../routes/follow-up-pool; 100 since ../routes/table-layouts; 99 since ../routes/egyptian-pricing; 98 since ../routes/orders-page; 97 since ../routes/admin-bootstrap; 96 since ../routes/course-documents
  assert.deepEqual(routeModules[0], ['/', '../routes/auth']);
  assert.deepEqual(routeModules.at(-1), ['/', '../routes/me-photos']);

  const modules = routeModules.map(([, modulePath]) => modulePath);
  assert.equal(new Set(modules).size, modules.length);
  assert.ok(routeModules.some(([mountPath, modulePath]) => (
    mountPath === '/' && modulePath === '../routes/whatsapp-webhook'
  )));
  // Messaging channels, the Messenger webhook and WhatsApp campaigns all mount
  // at the root alongside the existing webhooks.
  for (const modulePath of [
    '../routes/messenger-webhook',
    '../routes/messaging-channels',
    '../routes/whatsapp-campaigns',
    '../routes/messaging-inbox',
  ]) {
    assert.ok(routeModules.some(([mountPath, candidate]) => (
      mountPath === '/' && candidate === modulePath
    )), modulePath);
  }
  for (const modulePath of [
    '../routes/crm-sequences',
    '../routes/crm-quotes',
    '../routes/crm-coaching',
    '../routes/finance-operations',
  ]) {
    assert.ok(routeModules.some(([mountPath, candidate]) => (
      mountPath === '/' && candidate === modulePath
    )));
  }
});
