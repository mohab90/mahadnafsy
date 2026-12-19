'use strict';
// Periodic money-model integrity monitor. Runs the shared reconcile checks a few
// minutes after boot and then daily, logging any violation and raising an admin
// notification on a CRITICAL one (cross-tenant money). Read-only; never mutates.
const logger = require('./logger');

// What each check found, in the words the staff read (26 Nov 2026, logic sweep: the bell said «فحص المطابقة اكتشف خللاً حرجاً: paid/refunded payments have an
// immutable numbered invoice …» — the check's English name). The log keeps the English names.
const CHECK_IN_WORDS = Object.freeze({
  payment_tenant_match: 'دفعات متسجلة على حساب معهد غير معهد العميل',
  enrollment_tenant_match: 'اشتراكات متسجلة على حساب معهد غير معهد العميل',
  crmjson_payment_ahead_of_table: 'عملاء ملفهم فيه دفعات أكتر من جدول المدفوعات',
  nonpositive_paid: 'دفعات مدفوعة بمبلغ صفر أو بالسالب',
  dup_transaction: 'رقم عملية متكرر على أكتر من دفعة',
  payment_without_invoice: 'دفعات مدفوعة من غير فاتورة مرقّمة',
  refund_without_credit_note: 'استردادات من غير إشعار دائن مربوط بفاتورتها',
  invoice_standing_on_money_not_received: 'فواتير قايمة على دفعات اتمسحت أو رجعت للمراجعة أو اترفضت من غير إشعار دائن',
  unlinkable_paid_orders: 'طلبات كورس مدفوعة ناقصها الدفعة أو القيد أو العميل أو الاشتراك',
  orphan_customer_users: 'حسابات سجّلت لوحدها ولسه مستنية حد يراجعها',
  converted_leads_without_subscriber: 'ليدز اتحولت لعملاء من غير ملف عميل مربوط',
  full_access_below_price: 'وصول كامل لكورس أكتر من اللي العميل دفعه',
  paid_course_no_access_at_all: 'دفعة كورس مدفوعة والعميل مش قادر يفتح أي حاجة',
  test_account_active: 'حسابات تجربة لسه تقدر تدخل على السيستم الحقيقي',
  payment_course_differs_from_enrollment: 'دفعة على كورس غير الكورس اللي العميل مشترك فيه',
  agreed_price_two_copies: 'السعر المتفق عليه مختلف بين الدفعات',
  client_money_readings_differ: 'اللي على العميل بيظهر برقمين مختلفين في الشاشات',
  certificate_price_two_copies: 'سعر الشهادة المتفق عليه مختلف عن طلبها',
});
const { runReconcile } = require('./reconcileChecks');
const { DEFAULT_TENANT } = require('../middleware/tenantContext');

const DAY_MS = 24 * 60 * 60 * 1000;
const TITLE = 'تنبيه سلامة البيانات المالية';
/** An unchanged finding is raised again after this many days, so it is not forgotten once read. */
const REMIND_AFTER_DAYS = 7;
/** Where the alert leads: the reconciliation screen, with the repair of students who paid and can open nothing. */
const FIX_PATH = '/dashboard/financial/reconciliation';

async function runOnce(pool) {
  let results;
  try { results = await runReconcile(pool); }
  catch (e) { logger.warn('[reconcile-job] run failed:', e.message); return; }

  const violations = results.filter(r => !r.error && r.n > 0);
  const criticals = violations.filter(r => r.severity === 'critical');

  if (violations.length === 0) { logger.info('[reconcile-job] integrity OK — no violations'); return; }
  for (const v of violations) {
    const lvl = v.severity === 'critical' ? 'error' : 'warn';
    logger[lvl](`[reconcile-job] ${v.severity.toUpperCase()} ${v.key}: ${v.n} row(s) — ${v.name}`);
  }
  if (criticals.length > 0) {
    try {
      const { createNotification } = require('./notification');
      const keys = criticals.map(c => c.key).sort();
      // One notification per finding set, not per run and not per day.
      //
      // This job runs three minutes after every boot as well as daily, so each
      // deploy or restart raised another identical alert: 732 of them, 633 of
      // those unread, a sixth of every notification in the system. A one-day
      // window then made it one a day — the same «3 ليدز … و10 دفعوا ومش قادرين
      // يفتحوا» on 15, 16 and 17 Dec 2026, which nobody closed because each new
      // one read as the same old news. Now the newest alert is compared with
      // today's findings and their counts: unchanged, it is updated in place
      // (the date of the last check), and a new one is raised only when the
      // findings change — or a week on, so a problem nobody fixed is not
      // forgotten once its alert is read.
      // Compared as text, not with JSON_EXTRACT: `CAST(? AS JSON)` is a parse
      // error on MariaDB, and a throw here lands in the catch below and loses
      // the alert entirely — silence being the one outcome worse than repeats.
      // The keys are sorted so the same findings always serialise the same way.
      const counts = Object.fromEntries(keys.map(key => [key, criticals.find(c => c.key === key).n]));
      const payload = JSON.stringify({ checks: keys, counts, path: FIX_PATH, pathLabel: 'افتح المطابقة والإصلاح' });
      // Scoped to the tenant the notification is written under. The checks
      // themselves are deliberately global — several exist to catch rows that
      // crossed tenants — but the alert about them belongs to one, and a
      // lookup on title alone would let the first tenant's alert silence the
      // rest. Both sides say DEFAULT_TENANT rather than leaving the write
      // implicit and the read unscoped.
      const [[dupe]] = await pool.query(
        `SELECT id FROM notifications
          WHERE tenant_id = ? AND title = ? AND created_at > DATE_SUB(NOW(), INTERVAL ${REMIND_AFTER_DAYS} DAY)
            AND data_json = ?
          ORDER BY created_at DESC LIMIT 1`,
        [DEFAULT_TENANT, TITLE, payload],
      );
      const summary = criticals.map(c => `${CHECK_IN_WORDS[c.key] || 'فحص تاني'} (${c.n})`).join('؛ ');
      if (dupe) {
        logger.info(`[reconcile-job] نفس ${keys.length} نتيجة اتبلّغت قبل كده ومتغيرتش — اتحدّث تاريخ آخر فحص بس`);
        await pool.query('UPDATE notifications SET message = ? WHERE id = ? AND tenant_id = ?',
          [alertMessage(summary, new Date()), dupe.id, DEFAULT_TENANT]);
      } else {
        await createNotification('system', TITLE, alertMessage(summary, null), JSON.parse(payload), DEFAULT_TENANT);
      }
    } catch (e) { logger.warn('[reconcile-job] notify failed:', e.message); }
  }
}

/** The alert's words: what was found, what to do, and — on an alert kept from an earlier run — when it was last found unchanged. */
function alertMessage(summary, checkedAgainAt) {
  const again = checkedAgainAt
    ? ` — لسه زي ما هي في آخر فحص ${checkedAgainAt.toLocaleString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short' })}`
    : '';
  return `فحص المطابقة اكتشف خللاً حرجاً: ${summary}${again}. الإصلاح من «المالية ← المطابقة».`;
}

function startReconcileMonitor(pool) {
  // First pass 3 min after boot (let migrations/warmup settle), then every 24h.
  setTimeout(() => runOnce(pool), 3 * 60 * 1000).unref?.();
  setInterval(() => runOnce(pool), DAY_MS).unref?.();
}

module.exports = { startReconcileMonitor, runOnce, alertMessage, REMIND_AFTER_DAYS };
