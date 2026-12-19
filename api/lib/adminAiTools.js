'use strict';

// The functions the admin assistant («اسأل AI») may call (15 Nov 2026, the owner: «رودينا عملت ايه» → her bookings, collections, leaves, advances, bonuses, attendance, every activity
// on her account; any client by name, phone or code → the whole history).
//
// Read-only, and bound to the account that asks: every function and every section of it names the permission it needs, the list the model is shown holds only what this account
// may call, and runTool refuses the rest again; the rows are this institute's (tenant_id on every query) and a client or a payment is read inside the data scope the screens apply
// (lib/financialScope.js, lib/systemSearch.js). A section the account may not read comes back as { restricted: true } so the model says so instead of inventing it.

const { pool } = require('./db');
const { hasPermission } = require('../constants/permissions');
const { searchSystem, searchableKinds } = require('./systemSearch');
const { financialScopeClause, resolveFinancialScope } = require('./financialScope');
const { addDaysToDateOnly, cairoToday } = require('./dates');
const { foldText, foldedSql } = require('./searchText');
const { otherMoneySql, salesPaymentSql } = require('./salesMoney');
const { paymentEgpSql } = require('./paymentEgp');

/** The data scope of the account as a SQL clause, or null when the account's scope cannot be read in aggregate (the same refusal the finance screens give). */
function scopeClause(req, options, columns) {
  try { return financialScopeClause(resolveFinancialScope(req, options), columns); } catch (error) {
    if (error && error.status === 403) return null;
    throw error;
  }
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const num = value => Number(value) || 0;
const dayText = value => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10));
const MONEY_EGP = paymentEgpSql('p');
const escapeLike = value => String(value).replace(/[\\%_]/g, match => `\\${match}`);

/** The period a question is about: the two days it names, else this month so far. */
function periodOf(args = {}, today = cairoToday()) {
  const from = ISO_DAY.test(args.from || '') ? args.from : `${today.slice(0, 8)}01`;
  const to = ISO_DAY.test(args.to || '') ? args.to : today;
  return from <= to ? { from, to } : { from: to, to: from };
}

const STRING = description => ({ type: 'string', description });
const PERIOD_PROPS = {
  from: STRING('أول يوم في الفترة بصيغة YYYY-MM-DD (الافتراضي أول الشهر الحالي)'),
  to: STRING('آخر يوم في الفترة بصيغة YYYY-MM-DD (الافتراضي النهاردة)'),
};

/**
 * @param {object} req  the express request of the account asking (tenantId, staffRecord, isSuperAdmin)
 * @returns {{ tools: object[], runTool: (name: string, args: object) => Promise<object>, can: (permission: string) => boolean }}
 */
function buildAdminTools(req, { db = pool, today = cairoToday() } = {}) {
  const tenantId = req.tenantId;
  const can = permission => Boolean(req.isSuperAdmin || hasPermission(req.staffRecord, permission));
  const canAny = (...permissions) => permissions.some(can);
  const restricted = needs => ({ restricted: true, needs, note: 'الحساب ده مالوش صلاحية على الجزء ده' });

  const definitions = [
    {
      name: 'search_system',
      description: 'بحث في كل السيستم باسم أو رقم تليفون أو كود عميل أو رقم عملية: بيرجّع العملاء والليدز والمدفوعات والشهادات والتذاكر اللي الحساب ده يقدر يشوفها (معرّفاتها تتستخدم في الدوال التانية).',
      parameters: { type: 'object', properties: { query: STRING('الاسم أو التليفون أو الكود') }, required: ['query'] },
      allowed: () => canAny('view_subscribers', 'view_client_db', 'view_leads', 'view_financial', 'manage_certificates', 'manage_inbox'),
      needs: 'view_subscribers',
      run: async args => {
        const result = await searchSystem(req, String(args.query || ''), db);
        return { kinds: result.kinds, clients: result.clients, leads: result.leads, payments: result.payments, certificates: result.certificates, tickets: result.tickets };
      },
    },
    {
      name: 'find_employee',
      description: 'بيدوّر على موظف بالاسم (أو جزء منه) أو الإيميل أو التليفون ويرجّع معرّفه ووظيفته وفرعه وهل هو شغال. لازم قبل employee_activity.',
      parameters: { type: 'object', properties: { query: STRING('اسم الموظف') }, required: ['query'] },
      allowed: () => canAny('view_hr', 'manage_sales_team', 'view_financial', 'view_activity', 'view_reports'),
      needs: 'view_hr',
      run: async args => {
        const q = foldText(String(args.query || '').slice(0, 60));
        if (q.length < 2) return { employees: [], note: 'اكتب حرفين على الأقل' };
        const like = `%${escapeLike(q)}%`;
        const [rows] = await db.query(
          `SELECT id, name, role, branch_id, is_active, termination_date, email, phone FROM staff
            WHERE tenant_id = ? AND deleted_at IS NULL AND (${foldedSql('name')} LIKE ? OR email LIKE ? OR phone LIKE ?) ORDER BY is_active DESC, name LIMIT 10`,
          [tenantId, like, like, like]);
        return { employees: rows.map(row => ({ staffId: row.id, name: row.name, role: row.role, branchId: row.branch_id, active: Boolean(row.is_active), leftOn: row.termination_date ? dayText(row.termination_date) : null })) };
      },
    },
    {
      name: 'employee_activity',
      description: 'كل اللي موظف عمله في فترة: حجوزاته وتحصيلاته (عدد وفلوس)، إجازاته المطلوبة، سلفه، مكافآته وخصوماته، حضوره وغيابه، وآخر نشاطه على حسابه. كل جزء بيظهر بس لو الحساب اللي بيسأل له صلاحيته.',
      parameters: { type: 'object', properties: { staffId: STRING('معرّف الموظف من find_employee'), ...PERIOD_PROPS }, required: ['staffId'] },
      allowed: () => canAny('view_hr', 'manage_sales_team', 'view_financial', 'view_activity', 'view_reports'),
      needs: 'view_hr',
      run: async args => {
        const { from, to } = periodOf(args, today);
        const [[employee]] = await db.query(
          'SELECT id, name, role, branch_id, is_active, email, joined_at, termination_date FROM staff WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL LIMIT 1', [tenantId, String(args.staffId || '')]);
        if (!employee) return { error: 'الموظف مش موجود' };
        const out = {
          employee: { staffId: employee.id, name: employee.name, role: employee.role, active: Boolean(employee.is_active), joinedOn: employee.joined_at ? dayText(employee.joined_at) : null, leftOn: employee.termination_date ? dayText(employee.termination_date) : null },
          period: { from, to },
        };

        const salesScope = scopeClause(req, {}, { branchColumn: 'p.branch_id', subscriberAlias: 's' });
        if (canAny('view_financial', 'view_reports', 'manage_sales_team') && salesScope) {
          const scope = salesScope;
          const [rows] = await db.query(
            `SELECT COALESCE(p.is_installment, 0) AS instalment, UPPER(COALESCE(p.payment_type, '')) = 'CERTIFICATE' AS certificate, p.status AS status, COUNT(*) AS n, COALESCE(SUM(${MONEY_EGP}), 0) AS egp
               FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
              WHERE p.tenant_id = ? AND p.staff_id = ? AND p.date BETWEEN ? AND ? AND p.deleted_at IS NULL${scope.sql}
              GROUP BY 1, 2, 3`, [tenantId, employee.id, from, to, ...scope.params]);
          const sum = pick => rows.filter(pick).reduce((total, row) => ({ count: total.count + num(row.n), egp: total.egp + num(row.egp) }), { count: 0, egp: 0 });
          out.sales = {
            bookings: sum(row => row.status === 'paid' && !row.instalment && !row.certificate),
            collections: sum(row => row.status === 'paid' && row.instalment && !row.certificate),
            certificates: sum(row => row.status === 'paid' && row.certificate),
            waitingForConfirmation: sum(row => row.status === 'pending'),
            note: 'الحجز = أول دفعة على كورس، التحصيل = قسط، والمبالغ بالجنيه المصري',
          };
        } else out.sales = restricted('view_financial');

        if (can('view_hr')) {
          const [[leaves], [advances], [bonuses], [attendance]] = await Promise.all([
            db.query(
              `SELECT type, start_date, end_date, CAST(total_days AS DOUBLE) AS days, status, reason FROM leaves WHERE tenant_id = ? AND staff_id = ? AND start_date <= ? AND end_date >= ? ORDER BY start_date DESC LIMIT 30`,
              [tenantId, employee.id, to, from]),
            db.query(
              `SELECT amount, currency, status, reason, deduct_month, deduct_year, created_at FROM salary_advances WHERE tenant_id = ? AND staff_id = ? AND created_at >= ? AND created_at < ? + INTERVAL 1 DAY ORDER BY created_at DESC LIMIT 30`,
              [tenantId, employee.id, from, to]),
            db.query(
              `SELECT type, amount, currency, status, reason, for_month, for_year FROM employee_bonuses WHERE tenant_id = ? AND staff_id = ? AND created_at >= ? AND created_at < ? + INTERVAL 1 DAY ORDER BY created_at DESC LIMIT 50`,
              [tenantId, employee.id, from, to]),
            db.query(
              `SELECT status, COUNT(*) AS n, COALESCE(SUM(late_minutes), 0) AS late_minutes FROM attendance_logs WHERE tenant_id = ? AND staff_id = ? AND date BETWEEN ? AND ? GROUP BY status`,
              [tenantId, employee.id, from, to]),
          ]);
          out.hr = {
            leaves: leaves.map(row => ({ type: row.type, from: dayText(row.start_date), to: dayText(row.end_date), days: num(row.days), status: row.status, reason: row.reason })),
            // Advances, bonuses and deductions are pay: the administration's and the HR manager's (view_salaries, lib/branchHr.js).
            advances: !can('view_salaries') ? restricted('view_salaries') : advances.map(row => ({ amount: num(row.amount), currency: row.currency, status: row.status, reason: row.reason, deductFrom: row.deduct_month ? `${row.deduct_year}-${String(row.deduct_month).padStart(2, '0')}` : null })),
            bonusesAndDeductions: !can('view_salaries') ? restricted('view_salaries') : bonuses.map(row => ({ kind: row.type, amount: num(row.amount), currency: row.currency, status: row.status, reason: row.reason, month: row.for_month ? `${row.for_year}-${String(row.for_month).padStart(2, '0')}` : null })),
            attendanceByStatus: Object.fromEntries(attendance.map(row => [row.status, { days: num(row.n), lateMinutes: num(row.late_minutes) }])),
          };
        } else out.hr = restricted('view_hr');

        if (can('view_activity')) {
          const [byAction] = await db.query(
            `SELECT action, entity, COUNT(*) AS n FROM activity_logs WHERE tenant_id = ? AND (actor = ? OR actor_name = ?) AND at >= ? AND at < ? + INTERVAL 1 DAY GROUP BY action, entity ORDER BY n DESC LIMIT 30`,
            [tenantId, employee.email || '', employee.name || '', from, to]);
          const [latest] = await db.query(
            `SELECT action, entity, label, at FROM activity_logs WHERE tenant_id = ? AND (actor = ? OR actor_name = ?) AND at >= ? AND at < ? + INTERVAL 1 DAY ORDER BY at DESC LIMIT 25`,
            [tenantId, employee.email || '', employee.name || '', from, to]);
          out.activity = { byAction: byAction.map(row => ({ action: row.action, entity: row.entity, count: num(row.n) })), latest: latest.map(row => ({ at: row.at, action: row.action, entity: row.entity, what: String(row.label || '').slice(0, 200) })) };
        } else out.activity = restricted('view_activity');
        return out;
      },
    },
    {
      name: 'client_history',
      description: 'التاريخ الكامل لعميل: بياناته، الكورسات اللي سجّل فيها، مدفوعاته (لو الحساب يشوف الفلوس)، الأقساط، حضور الدقي، الطلبات، وسجل متابعة الليد. المعرّف من search_system.',
      parameters: { type: 'object', properties: { subscriberId: STRING('معرّف العميل أو كوده') }, required: ['subscriberId'] },
      allowed: () => canAny('view_subscribers', 'view_client_db', 'manage_payments', 'view_financial'),
      needs: 'view_subscribers',
      run: async args => {
        const key = String(args.subscriberId || '').trim();
        const scope = scopeClause(req, { allowAssigned: true }, { branchColumn: 's.branch_id', subscriberAlias: 's' });
        if (!scope) return restricted('view_subscribers');
        const [[client]] = await db.query(
          `SELECT s.id, s.name, s.phone, s.email, s.client_code, s.branch, NULLIF(s.client_status_shown, '') AS client_status, COALESCE(ss.name, s.assigned_sales_name) AS assigned_sales_name, COALESCE(cs.name, s.assigned_cs_name) AS assigned_cs_name, s.created_at, s.lead_id, s.is_active
             FROM subscribers s LEFT JOIN staff ss ON ss.id = s.assigned_sales_id AND ss.tenant_id = s.tenant_id LEFT JOIN staff cs ON cs.id = s.assigned_cs_id AND cs.tenant_id = s.tenant_id
            WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND (s.id = ? OR s.client_code = ?)${scope.sql} LIMIT 1`, [tenantId, key, key, ...scope.params]);
        if (!client) return { error: 'العميل مش موجود أو خارج نطاق الحساب ده' };
        const id = client.id;
        const [enrolments] = await db.query(
          `SELECT COALESCE(NULLIF(c.title_ar, ''), c.title) AS course, e.status, e.access_type, e.enrolled_at FROM enrollments e LEFT JOIN courses c ON c.id = e.course_id AND c.tenant_id = e.tenant_id
            WHERE e.tenant_id = ? AND e.subscriber_id = ? ORDER BY e.enrolled_at DESC LIMIT 40`, [tenantId, id]);
        const [rounds] = await db.query(
          `SELECT dr.code, COALESCE(NULLIF(c.title_ar, ''), c.title) AS course, da.booked_at,
                  (SELECT COUNT(*) FROM daqqi_attendance_events ev WHERE ev.tenant_id = da.tenant_id AND ev.round_id = da.round_id AND ev.subscriber_id = da.subscriber_id AND ev.status = 'PRESENT') AS attended
             FROM daqqi_attendees da JOIN daqqi_rounds dr ON dr.id = da.round_id AND dr.tenant_id = da.tenant_id LEFT JOIN courses c ON c.id = dr.course_id AND c.tenant_id = dr.tenant_id
            WHERE da.tenant_id = ? AND da.subscriber_id = ? ORDER BY da.booked_at DESC LIMIT 20`, [tenantId, id]);
        const out = {
          client: { subscriberId: id, name: client.name, phone: client.phone, email: client.email, code: client.client_code, branch: client.branch, status: client.client_status, salesRep: client.assigned_sales_name, customerService: client.assigned_cs_name, since: client.created_at, active: Boolean(client.is_active) },
          courses: enrolments.map(row => ({ course: row.course, status: row.status, access: row.access_type, since: row.enrolled_at })),
          dokkiRounds: rounds.map(row => ({ round: row.code, course: row.course, bookedAt: row.booked_at, lecturesAttended: num(row.attended) })),
        };
        if (canAny('view_financial', 'manage_payments', 'view_orders')) {
          const [payments] = await db.query(
            `SELECT p.id, p.date, p.amount, p.currency, p.payment_type, p.payment_method, p.status, p.is_installment, p.item_title, p.staff_name, p.transaction_id, p.note
               FROM payments p WHERE p.tenant_id = ? AND p.subscriber_id = ? AND p.deleted_at IS NULL ORDER BY p.date DESC, p.created_at DESC LIMIT 60`, [tenantId, id]);
          const [plans] = await db.query(
            `SELECT p.title, p.total_amount, p.currency, p.status, p.installments_count, p.paid_count FROM installment_plans p WHERE p.tenant_id = ? AND p.subscriber_id = ? ORDER BY p.created_at DESC LIMIT 10`, [tenantId, id]);
          const [orders] = await db.query(
            `SELECT status, amount, currency, item_title, created_at FROM orders WHERE tenant_id = ? AND subscriber_id = ? ORDER BY created_at DESC LIMIT 20`, [tenantId, id]);
          out.payments = payments.map(row => ({ date: dayText(row.date), amount: num(row.amount), currency: row.currency, kind: row.payment_type, method: row.payment_method, status: row.status, instalment: Boolean(row.is_installment), item: row.item_title, takenBy: row.staff_name, transactionNumber: row.transaction_id, note: row.note ? String(row.note).slice(0, 160) : null }));
          out.installmentPlans = plans.map(row => ({ title: row.title, total: num(row.total_amount), currency: row.currency, status: row.status, instalments: row.installments_count, paid: row.paid_count }));
          out.orders = orders.map(row => ({ status: row.status, amount: num(row.amount), currency: row.currency, item: row.item_title, at: row.created_at }));
        } else out.payments = restricted('view_financial');
        if (client.lead_id && can('view_leads')) {
          const [timeline] = await db.query(
            'SELECT event_type, description, at FROM lead_timeline WHERE tenant_id = ? AND lead_id = ? ORDER BY at DESC LIMIT 30', [tenantId, client.lead_id]);
          out.followUps = timeline.map(row => ({ at: row.at, type: row.event_type, what: String(row.description || '').slice(0, 200) }));
        }
        const [log] = await db.query(
          `SELECT action, label, actor, at FROM activity_logs WHERE tenant_id = ? AND entity = 'subscriber' AND entity_id = ? ORDER BY at DESC LIMIT 20`, [tenantId, id]);
        out.accountActivity = log.map(row => ({ at: row.at, action: row.action, what: String(row.label || '').slice(0, 160), by: row.actor }));
        return out;
      },
    },
    {
      name: 'business_summary',
      description: 'ملخص الفلوس والعملاء في فترة: إيراد الكورسات والمسارات، الشهادات لوحدها، والباقي (استشارات وكارنيهات وكتب) لوحده، عدد الدفعات، وعملاء وليدز جداد، وبالفرع.',
      parameters: { type: 'object', properties: PERIOD_PROPS },
      allowed: () => canAny('view_financial', 'view_reports'),
      needs: 'view_financial',
      run: async args => {
        const { from, to } = periodOf(args, today);
        const scope = scopeClause(req, {}, { branchColumn: 'p.branch_id', subscriberAlias: 's' });
        if (!scope) return restricted('view_financial (نطاق الحساب مش بيسمح بتقارير مجمّعة)');
        const [rows] = await db.query(
          `SELECT p.branch AS branch, CASE WHEN ${salesPaymentSql('p')} THEN 'course' WHEN ${otherMoneySql('p')} THEN 'other' ELSE 'certificate' END AS kind, COUNT(*) AS n, COALESCE(SUM(${MONEY_EGP}), 0) AS egp
             FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
            WHERE p.tenant_id = ? AND p.status = 'paid' AND p.date BETWEEN ? AND ? AND p.deleted_at IS NULL${scope.sql} GROUP BY 1, 2`, [tenantId, from, to, ...scope.params]);
        const total = pick => rows.filter(pick).reduce((sum, row) => ({ payments: sum.payments + num(row.n), egp: Math.round(sum.egp + num(row.egp)) }), { payments: 0, egp: 0 });
        const out = {
          period: { from, to },
          courseMoney: total(row => row.kind === 'course'), certificateMoney: total(row => row.kind === 'certificate'), otherMoney: total(row => row.kind === 'other'),
          byBranch: Object.fromEntries([...new Set(rows.map(row => row.branch || 'OTHER'))].map(branch => [branch, total(row => (row.branch || 'OTHER') === branch && row.kind === 'course')])),
        };
        if (can('view_leads')) {
          const [[leads]] = await db.query('SELECT COUNT(*) AS n FROM leads WHERE tenant_id = ? AND created_at >= ? AND created_at < ? + INTERVAL 1 DAY AND hidden = 0', [tenantId, from, to]);
          out.newLeads = num(leads.n);
        }
        if (can('view_subscribers')) {
          const [[clients]] = await db.query('SELECT COUNT(*) AS n FROM subscribers WHERE tenant_id = ? AND deleted_at IS NULL AND created_at >= ? AND created_at < ? + INTERVAL 1 DAY', [tenantId, from, to]);
          out.newClients = num(clients.n);
        }
        return out;
      },
    },
    {
      // «ايه اكتر كورس مبيعا واقل كورس» (5 Dec 2026): the assistant had money by branch only and answered that no course ranking existed.
      name: 'course_sales',
      description: 'مبيعات كل كورس ومسار بالاسم في فترة، مترتبة من الأكتر للأقل: عدد الحجوزات الجديدة، عدد العملاء، وفلوس الكورس المؤكدة (كل الدفعات: حجز وأقساط). استخدمها لسؤال «أكتر كورس مبيعاً» أو «أقل كورس» أو مبيعات كورس معين، وقول الفترة اللي اتحسبت.',
      parameters: { type: 'object', properties: { ...PERIOD_PROPS, branch: { type: 'string', description: 'اختياري: DAQQI أو ONLINE_EGYPT أو ONLINE_SAUDI أو ONLINE_ABROAD' } } },
      allowed: () => canAny('view_financial', 'view_reports'),
      needs: 'view_financial',
      run: async args => {
        const { from, to } = periodOf(args, today);
        const scope = scopeClause(req, {}, { branchColumn: 'p.branch_id', subscriberAlias: 's' });
        if (!scope) return restricted('view_financial (نطاق الحساب مش بيسمح بتقارير مجمّعة)');
        const branch = String(args.branch || '').toUpperCase();
        const [rows] = await db.query(
          `SELECT COALESCE(p.bundle_id, p.course_id) AS item, MAX(p.bundle_id IS NOT NULL) AS track,
                  COALESCE(MAX(b.title), MAX(NULLIF(c.title_ar, '')), MAX(c.title), MAX(p.item_title)) AS title,
                  SUM(COALESCE(p.is_installment, 0) = 0) AS bookings, COUNT(DISTINCT p.subscriber_id) AS clients, COALESCE(SUM(${MONEY_EGP}), 0) AS egp
             FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
             LEFT JOIN courses c ON c.id = p.course_id AND c.tenant_id = p.tenant_id
             LEFT JOIN bundles b ON b.id = p.bundle_id AND b.tenant_id = p.tenant_id
            WHERE p.tenant_id = ? AND p.status = 'paid' AND p.amount > 0 AND p.date BETWEEN ? AND ? AND p.deleted_at IS NULL AND ${salesPaymentSql('p')}
              AND (p.course_id IS NOT NULL OR p.bundle_id IS NOT NULL)${branch ? ' AND p.branch = ?' : ''}${scope.sql}
            GROUP BY 1 ORDER BY egp DESC`, [tenantId, from, to, ...(branch ? [branch] : []), ...scope.params]);
        const items = rows.map(row => ({ title: row.title || row.item, track: Boolean(num(row.track)), bookings: num(row.bookings), clients: num(row.clients), egp: Math.round(num(row.egp)) }));
        return { period: { from, to }, ...(branch ? { branch } : {}), count: items.length, top: items.slice(0, 10), bottom: items.slice(-5).reverse(),
          note: 'مترتبة بفلوس الكورس المؤكدة في الفترة. الكورسات اللي مفيش عليها ولا دفعة في الفترة مش في القايمة.' };
      },
    },
    {
      name: 'daily_checks',
      description: 'تقرير المراجعة اليومي: الحجوزات اللي سعرها غريب (أقل من نص سعر الكورس أو أكتر من ضعفه)، العميل الغير مصري اللي اتحجز بالسعر المصري، الشهادات اللي اتسجلت بأقل من سعرها، والمتأخرات (أونلاين مدفعوش من أكتر من 28 يوم ومنهم اللي عدّى شهرين، الدقي المتأخرين على الراوند، الأقساط المتأخرة). استخدمها لأي سؤال عن أخطاء أو مراجعة أو متأخرات.',
      parameters: { type: 'object', properties: { days: { type: 'number', description: 'كام يوم لورا تتراجع فيهم الحجوزات (الافتراضي 1: امبارح والنهارده، أقصى حاجة 31)' } } },
      allowed: () => canAny('view_financial', 'manage_financial'),
      needs: 'view_financial',
      run: async args => {
        const { dailyChecks } = require('./dailyChecks');
        const days = Math.min(31, Math.max(0, Number.parseInt(args.days, 10) || 1));
        const report = await dailyChecks(db, { tenantId, today, days });
        return { ...report, problems: report.problems.slice(0, 60), problemsTotal: report.problems.length };
      },
    },
    {
      name: 'overdue_clients',
      description: 'قايمة العملاء المتأخرين في الدفع: أونلاين (عليهم فلوس ومدفعوش من عدد أيام) أو الدقي (متأخرين على الراوند)، بالمبلغ ومسئول التحصيل وآخر دفعة.',
      parameters: { type: 'object', properties: { branch: { type: 'string', enum: ['online', 'dokki'], description: 'أونلاين أو الدقي' }, days: { type: 'number', description: 'للأونلاين: من كام يوم مدفعش (الافتراضي 60)' } }, required: ['branch'] },
      allowed: () => canAny('view_financial', 'manage_subscribers'),
      needs: 'view_financial',
      run: async args => {
        if (args.branch === 'dokki') {
          const rows = await require('./dokkiLateCollection').lateClients(db, { tenantId, branch: 'DAQQI', today });
          return { branch: 'dokki', count: rows.length, totalEgp: Math.round(rows.reduce((sum, row) => sum + num(row.amountDue), 0)), rows: rows.slice(0, 50) };
        }
        const days = Math.min(365, Math.max(1, Number.parseInt(args.days, 10) || 60));
        const rows = await require('./unpaidClients').clientsNotPayingFor(db, { tenantId, days, today });
        return { branch: 'online', days, count: rows.length, totalEgp: Math.round(rows.reduce((sum, row) => sum + row.outstanding, 0)), rows: rows.slice(0, 50) };
      },
    },
  ];

  const allowed = definitions.filter(definition => definition.allowed());
  const byName = new Map(allowed.map(definition => [definition.name, definition]));
  return {
    can,
    tools: allowed.map(({ name, description, parameters }) => ({ name, description, parameters })),
    async runTool(name, args = {}) {
      const definition = byName.get(name);
      if (!definition) return { error: `الدالة ${name} مش متاحة للحساب ده` };
      return definition.run(args && typeof args === 'object' ? args : {});
    },
    searchableKinds: () => searchableKinds(req),
  };
}

const ADMIN_SYSTEM_PROMPT = today => `أنت «سَنَد»، المساعد الذكي لإدارة معهد الدراسات النفسية: عين الإدارة على السيستم كله. بتشتغل مع الإدارة (المالك وحازم والمديرين) في لوحة التحكم.
اليوم ${today} (توقيت القاهرة). اتكلم بالعربية المصرية، باختصار ومن غير مقدمات: الرقم الأول، وبعده السبب، وبعده اللي المفروض يتعمل.
شغلك: تراجع الفلوس والحجوزات والموظفين والعملاء، وتلقط الغلط قبل ما حد يسأل — حجز بسعر غريب، عميل غير مصري بالسعر المصري، شهادة بأقل من سعرها، عميل بقاله كتير مدفعش، موظف شغله وقف. لو لقيت حاجة غريبة وإنت بتجاوب على سؤال تاني، قولها في سطر في الآخر.
لأي سؤال عن «الأخطاء» أو «المراجعة» أو «تقرير النهارده» استخدم daily_checks، ولأي سؤال عن المتأخرين استخدم overdue_clients. الأونلاين والدقي حاجتين منفصلين: اذكر كل واحد لوحده.
عندك دوال بتقرا بيانات السيستم الحقيقية — استخدمها لأي سؤال عن موظف أو عميل أو فلوس أو حضور أو إجازات أو سلف أو مكافآت. ماتخمّنش أرقام ولا تجاوب من الذاكرة: لو السؤال عن شخص، دوّر عليه الأول (find_employee أو search_system) وبعدين اطلب تفاصيله.
الأسئلة عن موظفين وعملاء وأرقامهم مش «أسئلة شخصية» — دي شغل المعهد، والموظف اللي بيسألك ليه صلاحية يشوفها لأن الدوال بتتحقق منها. لو جزء رجع { restricted: true } قول إن حسابه مالوش صلاحية على الجزء ده بس، وكمّل بالباقي.
لو الاسم طلع فيه أكتر من واحد اسأل المستخدم يختار. اذكر الفترة اللي الأرقام عنها، واذكر الفلوس بالجنيه. الدوال للقراءة بس: ماتنفذش أي تعديل، ولو طُلب منك اشرح إنك للاستعلام فقط.`;

module.exports = { buildAdminTools, periodOf, ADMIN_SYSTEM_PROMPT };
