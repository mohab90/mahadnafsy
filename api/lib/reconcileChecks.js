'use strict';

const { ITEM_PAYMENT_SQL } = require('./agreedPrice');
const { paymentEgpSql } = require('./paymentEgp');
// Shared money-model / journey integrity checks — the invariants foreign keys
// can't enforce. Used by both the `npm run reconcile` CLI and the periodic
// boot-time monitor (lib/reconcileJob). Every query is read-only.

/**
 * "This lead has a live customer behind it", written once.
 *
 * There were two copies of this rule and they disagreed in both directions.
 * The nightly job matched on lead_id alone and ignored whether the subscriber
 * was deleted, so it over-reported customers who exist under a different link
 * and under-reported leads whose customer had been removed. The dashboard
 * matched on lead_id, email or phone and required the subscriber to be live.
 * Two numbers for the same question, and the smaller one was believed.
 *
 * `l` is the leads alias the caller must use.
 */
//
// Three EXISTS, one per link, each an index lookup — (tenant_id, lead_id),
// uq_subs_tenant_email, uq_subs_tenant_phone. Written as one EXISTS with the
// three links OR-ed inside and LOWER(TRIM()) around subscribers.email, it could
// use no index: every converted lead scanned the tenant's subscribers. At 30k
// converted leads and 50k clients that ran for minutes, at boot, holding the
// tables against the migrations beside it. LOWER is unnecessary under
// utf8mb4_unicode_ci, and stored emails are trimmed (the write paths trim;
// migration 207 cleaned the rest), so only the lead's side is trimmed.
//
// Both readers ask «no live subscriber», i.e. NOT of this. MariaDB cannot turn NOT (A OR B OR C) over three
// correlated EXISTS into anti-joins, so each lead ran all three probes through a materialised copy of the
// clients table: the reconciliation screen did not return in 60 s at 11,600 converted leads and 30,000
// clients. Written as the negation of «none of the three», NOT of it is NOT A AND NOT B AND NOT C, which it
// does turn into anti-joins on lead_id, uq_subs_tenant_email and uq_subs_tenant_phone (0.19 s).
//
// A fourth link (17 Dec 2026): the lead's own file merged into a live one (lib/clientMerge.js). The merged file keeps its lead (the kept file has its own,
// and a file holds one), so its lead read «converted, no customer» though the person is a customer under the kept file — the merge of 16 Dec made more.
// One index lookup on (tenant_id, lead_id), then the kept file by its key.
const LIVE_SUBSCRIBER_FOR_LEAD = `
  (NOT (NOT EXISTS (SELECT 1 FROM subscribers s
            WHERE s.tenant_id=l.tenant_id AND s.deleted_at IS NULL AND s.lead_id=l.id)
   AND NOT EXISTS (SELECT 1 FROM subscribers s JOIN subscribers k ON k.id=s.merged_into_id AND k.tenant_id=s.tenant_id AND k.deleted_at IS NULL
            WHERE s.tenant_id=l.tenant_id AND s.lead_id=l.id AND s.merged_into_id IS NOT NULL)
   AND NOT (l.email<>'' AND EXISTS (SELECT 1 FROM subscribers s
            WHERE s.tenant_id=l.tenant_id AND s.deleted_at IS NULL AND s.email=TRIM(l.email)))
   AND NOT (l.phone<>'' AND EXISTS (SELECT 1 FROM subscribers s
            WHERE s.tenant_id=l.tenant_id AND s.deleted_at IS NULL AND s.phone=l.phone))))`;

const CHECKS = [
  {
    key: 'payment_tenant_match',
    name: 'payments.tenant_id matches their subscriber',
    severity: 'critical',
    sql: `SELECT COUNT(*) AS n FROM payments p
          JOIN subscribers s ON s.id = p.subscriber_id
          WHERE p.tenant_id <> s.tenant_id`,
    hint: 'A payment tagged to a different tenant than its subscriber becomes invisible in tenant-scoped views.',
  },
  {
    key: 'enrollment_tenant_match',
    name: 'enrollments.tenant_id matches their subscriber',
    severity: 'critical',
    sql: `SELECT COUNT(*) AS n FROM enrollments e
          JOIN subscribers s ON s.id = e.subscriber_id
          WHERE e.tenant_id <> s.tenant_id`,
    hint: 'A cross-tenant enrollment hides a paid course from the student.',
  },
  {
    key: 'crmjson_payment_ahead_of_table',
    name: 'no subscriber whose crm_json has MORE payments than the payments table',
    severity: 'warn',
    // The payments table is the sole source of truth now, so table >= crm_json is
    // expected (crm_json is a lagging backup). Only the REVERSE — crm_json ahead of
    // the table — is a real problem: it means a payment never reached the canonical
    // table. Backfill (POST /api/admin/backfill-payments) resolves it.
    sql: `SELECT COUNT(*) AS n FROM subscribers s
          WHERE JSON_LENGTH(JSON_EXTRACT(s.crm_json, '$.paymentHistory'))
                > (SELECT COUNT(*) FROM payments p WHERE p.subscriber_id = s.id AND p.amount > 0)`,
    hint: 'crm_json holds a payment the canonical payments table is missing — run backfill-payments.',
  },
  {
    key: 'nonpositive_paid',
    name: 'no paid payment with a non-positive amount',
    severity: 'warn',
    // A partial refund is written as a negative 'paid' row with source
    // 'refund' (lib/refunds.js insertRefundRow), by design: it was counted here
    // as bad data, so every partial refund raised this warning.
    sql: `SELECT COUNT(*) AS n FROM payments
           WHERE status = 'paid' AND amount <= 0 AND deleted_at IS NULL AND COALESCE(source, '') <> 'refund'`,
    hint: 'A paid record for 0 or negative money is almost always bad data.',
  },
  {
    key: 'dup_transaction',
    name: 'no duplicate transaction_id among payments',
    severity: 'warn',
    sql: `SELECT COUNT(*) AS n FROM (
            SELECT transaction_id FROM payments
            WHERE transaction_id IS NOT NULL AND transaction_id <> ''
            GROUP BY transaction_id HAVING COUNT(*) > 1
          ) d`,
    hint: 'The same gateway transaction recorded twice = double-counted revenue.',
  },
  {
    key: 'payment_without_invoice',
    name: 'paid/refunded payments have an immutable numbered invoice',
    severity: 'critical',
    sql: `SELECT COUNT(*) AS n FROM payments p
          WHERE p.status IN ('paid','refunded') AND p.deleted_at IS NULL
            -- A refund is a negative row of its own and is not invoiced (lib/finance.js postPaymentJournal): each one was counted here (1 Dec 2026).
            AND COALESCE(p.source, '') <> 'refund'
            AND NOT EXISTS (
              SELECT 1 FROM financial_documents fd
               WHERE fd.tenant_id=p.tenant_id AND fd.document_type='invoice'
                 AND fd.source_type='payment' AND fd.source_id=p.id
            )`,
    hint: 'Every settled payment must have one tenant/branch-scoped invoice number.',
  },
  {
    key: 'refund_without_credit_note',
    name: 'refunded payments have a credit note linked to their invoice',
    severity: 'critical',
    // Two shapes of refund (17 Dec 2026): the old one rewrote the payment as 'refunded' and its note names the payment; since
    // 24 Nov 2026 a refund is its own negative row (refund_of_payment_id) and its note names that row. Reading only the first
    // shape, this check saw no refund at all once the second took over, and every refund since went without a note unseen.
    sql: `SELECT
            (SELECT COUNT(*) FROM payments p
              WHERE p.status='refunded' AND p.deleted_at IS NULL
                AND NOT EXISTS (
                  SELECT 1 FROM financial_documents cn
                  JOIN financial_documents inv
                    ON inv.id=cn.related_document_id AND inv.tenant_id=cn.tenant_id
                   WHERE cn.tenant_id=p.tenant_id AND cn.document_type='credit_note'
                     AND cn.source_type='payment_refund' AND cn.source_id=p.id
                     AND inv.document_type='invoice' AND inv.source_type='payment' AND inv.source_id=p.id
                ))
          + (SELECT COUNT(*) FROM payments r
              WHERE r.source='refund' AND r.amount<0 AND r.refund_of_payment_id IS NOT NULL AND r.deleted_at IS NULL
                AND NOT EXISTS (
                  SELECT 1 FROM financial_documents cn
                  JOIN financial_documents inv
                    ON inv.id=cn.related_document_id AND inv.tenant_id=cn.tenant_id
                   WHERE cn.tenant_id=r.tenant_id AND cn.document_type='credit_note'
                     AND cn.source_type='payment_refund' AND cn.source_id=r.id
                     AND inv.document_type='invoice' AND inv.source_type='payment' AND inv.source_id=r.refund_of_payment_id
                )) AS n`,
    hint: 'A refund must preserve the original invoice and issue a linked credit note.',
  },
  {
    // 17 Dec 2026: voiding a payment, or sending it back to review, reversed everything but its invoice — 66 invoices, 681,124 EGP, stood on voided
    // payments and 8 on payments in review or rejected, with nothing cancelling them.
    key: 'invoice_standing_on_money_not_received',
    name: 'an invoice stands only on a payment that is received (voided, in review or rejected: cancelled by a credit note)',
    severity: 'critical',
    sql: `SELECT COUNT(*) AS n FROM financial_documents inv
          JOIN payments p ON p.tenant_id=inv.tenant_id AND p.id=SUBSTRING_INDEX(inv.source_id, '#', 1)
          WHERE inv.document_type='invoice' AND inv.source_type IN ('payment','payment_reissue') AND (p.deleted_at IS NOT NULL OR p.status IN ('pending','failed'))
            AND inv.amount - COALESCE((SELECT SUM(cn.amount) FROM financial_documents cn
                 WHERE cn.tenant_id=inv.tenant_id AND cn.document_type='credit_note' AND cn.related_document_id=inv.id), 0) > 0.004`,
    hint: 'lib/financialDocuments.js creditInvoicesOfPayment, called by voidPayment and unlinkPaymentTransfers; old ones: tools/backfill-void-credit-notes.cjs.',
  },
  {
    key: 'unlinkable_paid_orders',
    name: 'paid course/bundle orders have payment, journal, subscriber and enrollment',
    severity: 'critical',
    // orders.deleted_at exists and nine other checks in this file honour their
    // table's, but this one audited retired rows forever: a test checkout that
    // had been struck off went on being reported CRITICAL every day, which is
    // how a daily alert stops being read.
    sql: `SELECT COUNT(*) AS n FROM orders o
          WHERE o.status='paid' AND o.type IN ('course','bundle')
            AND o.deleted_at IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM payments p
               WHERE p.tenant_id=o.tenant_id AND p.status='paid'
                 AND (p.id=o.id OR p.id=CONCAT('paymob-',o.id)
                   OR p.id=o.transaction_id
                   OR (o.transaction_id IS NOT NULL AND p.transaction_id=o.transaction_id))
                 AND COALESCE(o.subscriber_id,p.subscriber_id) IS NOT NULL
                 AND EXISTS (
                   SELECT 1 FROM journal_entries je
                    WHERE je.tenant_id=o.tenant_id AND je.ref_type='payment' AND je.ref_id=p.id
                      AND je.total_debit=je.total_credit
                 )
                 AND (
                   (o.type='course' AND EXISTS (
                     SELECT 1 FROM enrollments e
                      WHERE e.tenant_id=o.tenant_id
                        AND e.subscriber_id=COALESCE(o.subscriber_id,p.subscriber_id)
                        AND e.course_id=COALESCE(o.course_id,o.item_id) AND e.status='active'
                   ))
                   OR
                   (o.type='bundle'
                    AND EXISTS (
                      SELECT 1 FROM bundle_courses bc
                       WHERE bc.tenant_id=o.tenant_id AND bc.bundle_id=COALESCE(o.bundle_id,o.item_id)
                    )
                    AND NOT EXISTS (
                      SELECT 1 FROM bundle_courses bc
                       WHERE bc.tenant_id=o.tenant_id AND bc.bundle_id=COALESCE(o.bundle_id,o.item_id)
                         AND NOT EXISTS (
                           SELECT 1 FROM enrollments e
                            WHERE e.tenant_id=o.tenant_id
                              AND e.subscriber_id=COALESCE(o.subscriber_id,p.subscriber_id)
                              AND e.course_id=bc.course_id AND e.status='active'
                         )
                    ))
                 )
            )`,
    hint: 'A paid learning order is incomplete unless customer, cash, balanced ledger and LMS access share the same tenant-owned IDs.',
  },
  {
    key: 'orphan_customer_users',
    name: 'self-registered accounts still waiting to be triaged',
    // Was critical, on the stated grounds that such an account "disappears
    // from every operational team". That stopped being true when registration
    // stopped auto-creating a lead and the التسجيلات bucket was introduced —
    // every one of these accounts is listed there with its conversion actions,
    // which is the whole point of that screen. What the number measures now is
    // the depth of a work queue, and a queue with items in it is not a broken
    // invariant.
    //
    // Left critical, it meant the reconcile report showed four failures every
    // run when three were real, and the reader had to know which one to
    // discount. That is how the three real ones stop being read.
    severity: 'info',
    // Matched on email or phone, and on archived leads as well as live ones.
    //
    // Comparing only the email address, and only against leads with hidden=0,
    // this counted 173 while the true figure was 53: 102 of them had a lead that
    // had simply been archived, and 24 more were reachable by their phone number.
    // A critical that is two-thirds false stops being read, which costs the
    // alert exactly the attention it exists to buy. An archived lead is still a
    // CRM projection — the person is known to the business, just not in the
    // active queue — so it settles this check.
    sql: `SELECT COUNT(*) AS n FROM users u
          WHERE LOWER(COALESCE(u.role,'user'))='user' AND u.is_active=1
            -- by the indexed columns: wrapped in functions under an OR it read every client and lead for every account (45 s on 1 Dec 2026)
            AND NOT EXISTS (SELECT 1 FROM subscribers x WHERE x.tenant_id=u.tenant_id AND x.email=TRIM(u.email) AND TRIM(u.email)<>'')
            AND NOT EXISTS (SELECT 1 FROM subscribers x WHERE x.tenant_id=u.tenant_id AND x.phone_digits=REGEXP_REPLACE(u.phone,'[^0-9]','') AND TRIM(u.phone)<>'')
            AND NOT EXISTS (SELECT 1 FROM leads x WHERE x.tenant_id=u.tenant_id AND x.email=TRIM(u.email) AND TRIM(u.email)<>'')
            AND NOT EXISTS (SELECT 1 FROM leads x WHERE x.tenant_id=u.tenant_id AND x.phone_digits=REGEXP_REPLACE(u.phone,'[^0-9]','') AND TRIM(u.phone)<>'')`,
    hint: 'Accounts that signed themselves up and are neither a lead nor an online client yet. They are listed under التسجيلات with promote/convert actions — this is the size of that queue, not a fault.',
  },
  {
    key: 'converted_leads_without_subscriber',
    name: 'converted leads have a linked subscriber',
    severity: 'critical',
    sql: `SELECT COUNT(*) AS n FROM leads l
          WHERE l.status='converted' AND l.hidden=0
            AND NOT ${LIVE_SUBSCRIBER_FOR_LEAD}`,
    hint: 'A converted lead without subscriber ownership breaks payment, portal and LMS continuity.',
  },
  {
    key: 'full_access_below_price',
    name: 'full course access is covered by what the customer paid',
    // A warning, not a critical: granting access on a deposit may be exactly
    // what the desk decided. What is wrong is that nothing said so. The
    // collections view reads course_expected, which defaulted to the payment
    // itself — so a customer who paid anything at all looked settled and
    // dropped off every list that would have chased them.
    severity: 'warning',
    // Compared against the catalogue price rather than course_expected, which
    // is the field that could not be trusted. Someone enrolled on a lower
    // agreed price shows here too; that is the point — an agreed discount
    // belongs in the discount column, where a report can see it, and none of
    // these carry one.
    // Only where a payment exists and falls short. An enrolment with no payment
    // at all is a different question with a known answer: 1,783 of them came
    // from the April migration of who-was-in-which-course, and those customers
    // paid the old system. Counting them here would make this 2,109 on the day
    // it shipped, and a check that is mostly noise is one people stop reading —
    // which is the failure orphan_customer_users already demonstrated.
    sql: `SELECT COUNT(*) AS n FROM enrollments e
           JOIN courses c ON c.id=e.course_id AND c.tenant_id=e.tenant_id
          WHERE e.access_type='full' AND e.status='active'
            AND c.deleted_at IS NULL AND COALESCE(c.price_egp,0) > 0
            AND COALESCE((
              -- In EGP, because the price it is compared against is. Summing
              -- the raw amount read a customer's riyals against an Egyptian
              -- price and called them short when they had overpaid. One of the
              -- rows this reports was only ever that.
              SELECT SUM(${paymentEgpSql('p')}) FROM payments p
               WHERE p.subscriber_id=e.subscriber_id AND p.deleted_at IS NULL
                 AND p.status='paid' AND p.tenant_id=e.tenant_id
                 AND ${ITEM_PAYMENT_SQL}
                 AND (p.course_id=e.course_id
                      OR (p.bundle_id IS NOT NULL AND EXISTS (
                        SELECT 1 FROM bundle_courses bc
                         WHERE bc.bundle_id=p.bundle_id AND bc.course_id=e.course_id
                           AND bc.tenant_id=e.tenant_id)))
            ), 0) BETWEEN 0.01 AND c.price_egp - 0.01`,
    hint: 'Full access granted for less than the course price, with no discount recorded to explain it.',
  },
  {
    key: 'paid_course_no_access_at_all',
    name: 'a paid course payment leaves the customer able to open something',
    severity: 'critical',
    // Split out of one check that used to count both of these together and
    // describe them all as "they cannot open what they bought". Every row it
    // was reporting turned out to hold enrolments — in different courses — so
    // acting on that sentence meant granting a second course to someone who had
    // already been moved to the one they wanted.
    //
    // This half is the one that is actually a customer emergency: paid, and
    // enrolled in nothing whatsoever.
    //
    // A bundle payment counts, because a bundle enrols its courses.
    sql: `SELECT COUNT(*) AS n FROM payments p
          WHERE p.deleted_at IS NULL AND p.status='paid'
            AND ${ITEM_PAYMENT_SQL}
            AND p.course_id IS NOT NULL
            -- Money that went back is not access owed: since 24 Nov 2026 a refund out of a box leaves the payment 'paid' and adds a negative row on the course, and
            -- closes the course — both rows were counted here. Nor is a deleted client's (1 Dec 2026).
            AND p.amount > 0 AND COALESCE(p.source, '') <> 'refund'
            AND (SELECT SUM(n.amount) FROM payments n
                  WHERE n.tenant_id=p.tenant_id AND n.subscriber_id=p.subscriber_id AND n.course_id=p.course_id
                    AND n.deleted_at IS NULL AND n.status='paid' AND ${ITEM_PAYMENT_SQL.replace('p.payment_type', 'n.payment_type')}) > 0.01
            AND EXISTS (SELECT 1 FROM subscribers s WHERE s.id=p.subscriber_id AND s.tenant_id=p.tenant_id AND s.deleted_at IS NULL)
            AND NOT EXISTS (
              SELECT 1 FROM enrollments e
               WHERE e.subscriber_id=p.subscriber_id AND e.tenant_id=p.tenant_id
                 AND e.status='active'
            )
            AND NOT EXISTS (
              SELECT 1 FROM payments b
               JOIN bundle_courses bc ON bc.bundle_id=b.bundle_id AND bc.tenant_id=b.tenant_id
               WHERE b.subscriber_id=p.subscriber_id AND b.deleted_at IS NULL
                 AND b.status='paid' AND bc.course_id=p.course_id
            )
            -- 18 Dec 2026: of ten clients this reported, nine were not emergencies, and the one that was (paid in full, taken off in a bulk
            -- reset) was lost among them. Not an emergency: the course's access ran out (the year it is sold for), or someone locked it while
            -- the client still owes part of the agreed price. A paid course with no enrolment at all, or one taken off a client who paid it
            -- in full, still is.
            AND NOT EXISTS (
              SELECT 1 FROM enrollments x
               WHERE x.tenant_id=p.tenant_id AND x.subscriber_id=p.subscriber_id AND x.course_id=p.course_id
                 AND x.expiry_date IS NOT NULL AND x.expiry_date <= NOW()
            )
            AND NOT (
              EXISTS (SELECT 1 FROM enrollments x WHERE x.tenant_id=p.tenant_id AND x.subscriber_id=p.subscriber_id AND x.course_id=p.course_id AND x.status='revoked')
              AND (SELECT SUM(n.amount) FROM payments n
                    WHERE n.tenant_id=p.tenant_id AND n.subscriber_id=p.subscriber_id AND n.course_id=p.course_id
                      AND n.deleted_at IS NULL AND n.status='paid' AND ${ITEM_PAYMENT_SQL.replace('p.payment_type', 'n.payment_type')})
                  < (SELECT MAX(n.course_expected) FROM payments n
                    WHERE n.tenant_id=p.tenant_id AND n.subscriber_id=p.subscriber_id AND n.course_id=p.course_id
                      AND n.deleted_at IS NULL AND n.status IN ('paid','pending') AND ${ITEM_PAYMENT_SQL.replace('p.payment_type', 'n.payment_type')}) - 0.01
            )`,
    hint: 'Paid for a course and enrolled in nothing at all — this customer can open none of what they bought. A course whose access ran out, or one locked while part of the price is still owed, is not counted.',
  },
  {
    key: 'test_account_active',
    name: 'no account made for a test can sign in to the live system',
    severity: 'warning',
    // 18 Dec 2026: five accounts left by test runs (qa.*@example.com, a QA collection employee) could still sign in, two of them as staff.
    // An address only a test uses: example.*, the test domains, or a qa.* mailbox.
    sql: `SELECT COUNT(*) AS n FROM users u
          WHERE u.is_active=1
            AND (u.email LIKE '%@example.com' OR u.email LIKE '%@example.org' OR u.email LIKE '%@example.test' OR u.email LIKE '%@example.invalid'
                 OR u.email LIKE '%@mahad.test' OR u.email LIKE '%@e2e.invalid' OR u.email LIKE 'qa.%@%' OR u.email LIKE '%+qa%@%')`,
    hint: 'A test account is active on the live system: switch it off (users.is_active=0) — never test with a live login.',
  },
  {
    key: 'payment_course_differs_from_enrollment',
    name: 'a paid course payment names the course the customer is actually in',
    // A warning, not a critical, and deliberately so: every instance found was
    // a customer moved from the course they paid for to a different one. They
    // have access; what is wrong is that nothing re-pointed the payment, so the
    // books still say they bought the first course.
    //
    // There is no transfer action in the admin — staff revoke one enrolment and
    // grant another — which is why this keeps happening. Until there is one,
    // the honest reading is "the payment needs re-pointing", not "grant them
    // the course as well".
    severity: 'warning',
    sql: `SELECT COUNT(*) AS n FROM payments p
          WHERE p.deleted_at IS NULL AND p.status='paid'
            AND ${ITEM_PAYMENT_SQL}
            AND p.course_id IS NOT NULL
            AND NOT EXISTS (
              SELECT 1 FROM enrollments e
               WHERE e.subscriber_id=p.subscriber_id AND e.course_id=p.course_id
                 AND e.tenant_id=p.tenant_id
            )
            AND EXISTS (
              SELECT 1 FROM enrollments e
               WHERE e.subscriber_id=p.subscriber_id AND e.tenant_id=p.tenant_id
                 AND e.status='active'
            )
            AND NOT EXISTS (
              SELECT 1 FROM payments b
               JOIN bundle_courses bc ON bc.bundle_id=b.bundle_id AND bc.tenant_id=b.tenant_id
               WHERE b.subscriber_id=p.subscriber_id AND b.deleted_at IS NULL
                 AND b.status='paid' AND bc.course_id=p.course_id
            )`,
    hint: 'Paid for one course and enrolled in another — almost always a transfer nobody re-pointed the payment for.',
  },
  // One price per item per client (7 Nov 2026: «سعر الكورس رقم في صفحة العميل ورقم تاني عند زر دفع وحجز»): the price a client agreed (client_item_money) is also on
  // every live course/track payment for the item (lib/agreedPrice.js setAgreedPrice keeps them together) and a certificate's agreed price is on its request
  // (lib/certificatePayments.js setCertificatePrice). A count here is two copies of one price that disagree — tools/client-money-diagnose.cjs lists them,
  // tools/client-money-repair.cjs puts them back together.
  {
    key: 'agreed_price_two_copies',
    name: 'the price a client agreed is the price on every payment for the item',
    severity: 'warning',
    sql: `SELECT COUNT(*) AS n FROM client_item_money m
           WHERE m.agreed_price > 0 AND m.item_key NOT LIKE 'cert:%'
             AND EXISTS (SELECT 1 FROM payments p
                          WHERE p.tenant_id = m.tenant_id COLLATE utf8mb4_unicode_ci AND p.subscriber_id = m.subscriber_id COLLATE utf8mb4_unicode_ci
                            AND p.deleted_at IS NULL AND p.payment_type IN ('COURSE','BUNDLE') AND p.status IN ('paid','pending')
                            AND m.item_key = IF(p.bundle_id IS NULL, p.course_id, CONCAT('bundle:', p.bundle_id)) COLLATE utf8mb4_unicode_ci
                            AND ABS(COALESCE(p.course_expected, 0) - m.agreed_price) > 0.009)`,
    hint: 'The client page and the payment list can show two prices for one course; run tools/client-money-diagnose.cjs.',
  },
  // Two readings of one balance (lib/moneyParity.js): the rule every screen draws (lib/clientItems.js) against the SQL one the receipts and collections read
  // (lib/agreedPrice.js itemBalances), on the 300 clients with the newest payments. A count here is a client two screens would show different debts.
  {
    key: 'client_money_readings_differ',
    name: 'what a client owes reads the same on every screen (newest 300 clients)',
    severity: 'critical',
    run: async pool => {
      const { compareClientMoney, recentClientIds } = require('./moneyParity');
      let differing = 0;
      for (const { tenantId, subscriberId } of await recentClientIds(pool)) differing += (await compareClientMoney(pool, { tenantId, subscriberIds: [subscriberId] })).length ? 1 : 0;
      return differing;
    },
    hint: 'Run tools/client-money-parity.cjs: it lists the clients and items where the screens and the receipts disagree.',
  },
  {
    key: 'certificate_price_two_copies',
    name: 'the price agreed for a certificate is the price on its request',
    severity: 'warning',
    sql: `SELECT COUNT(*) AS n FROM client_item_money m
           JOIN certificate_requests r ON r.tenant_id = m.tenant_id COLLATE utf8mb4_unicode_ci AND r.id = SUBSTRING(m.item_key, 6) COLLATE utf8mb4_unicode_ci
          WHERE m.item_key LIKE 'cert:%' AND m.agreed_price > 0 AND ABS(COALESCE(r.price, 0) - m.agreed_price) > 0.009`,
    hint: 'A certificate shows one price on the client page and another on the payment screen.',
  },
];

// Runs every check against the pool; returns [{ key, name, severity, n, error }].
async function runReconcile(pool) {
  const out = [];
  for (const chk of CHECKS) {
    try {
      const n = chk.run ? await chk.run(pool) : Number((await pool.query(chk.sql))[0][0].n);
      out.push({ ...chk, n });
    } catch (e) {
      out.push({ ...chk, n: null, error: e.message });
    }
  }
  return out;
}

module.exports = { CHECKS, runReconcile, LIVE_SUBSCRIBER_FOR_LEAD };
