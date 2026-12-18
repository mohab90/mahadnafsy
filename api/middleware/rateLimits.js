'use strict';

const rateLimit = require('express-rate-limit');
const { distributedRateLimitStore } = require('../lib/rateLimitStore');
const { pendingTokenIdentity } = require('../lib/pendingTokenIdentity');
const { isKnownLogin } = require('../lib/knownLogin');
const { toIdentity } = require('../lib/phoneNumber');

const ipKeyGenerator = rateLimit.ipKeyGenerator || (ip => ip || 'unknown');
const safe = value => String(value || 'anonymous').toLowerCase().replace(/[^a-z0-9@._:/-]/g, '').slice(0, 160) || 'anonymous';
const normalizedAction = req => {
  const path = `${req.baseUrl || ''}${req.route?.path || req.path || ''}`
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ':id')
    .replace(/\/\d+(?=\/|$)/g, '/:id')
    .replace(/\/[a-z0-9_-]{24,}(?=\/|$)/gi, '/:token');
  return safe(`${req.method}:${path}`);
};
const tenant = req => safe(req.tenantId || 'tenant-public');
// A phone typed as the login name counts as one account however it is
// written (010…, +2010…, 002010…, Arabic digits, spaces): the limit was
// counted per spelling, so nine spellings gave nine times the tries (QA 17).
const loginName = value => {
  const text = String(value || '').trim();
  if (!text || text.includes('@')) return text;
  const phone = toIdentity(text);
  return phone ? `phone:${phone}` : text;
};
const actor = req => safe(
  req.user?.uid || req.signedUid || req.user?.email || loginName(req.body?.email) || loginName(req.body?.phone)
  || pendingTokenIdentity(req.body?.pendingToken) || 'anonymous'
);
const ip = req => safe(ipKeyGenerator(req.ip));
// 'ip': one network. 'user': one account from one network. 'account': one
// account from every network — what stops guessing spread over many addresses.
const keyBy = mode => req => {
  const parts = [tenant(req)];
  if (mode === 'user' || mode === 'account') parts.push(actor(req));
  if (mode !== 'account') parts.push(ip(req));
  parts.push(normalizedAction(req));
  return parts.join(':');
};
const tooMany = message => (_req, res) => res.status(429).json({ error: message, code: 'RATE_LIMITED' });

function limiter(name, { windowMs, max, message, mode = 'ip', skip, skipSuccessfulRequests = false }) {
  const store = distributedRateLimitStore(name);
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: keyBy(mode),
    validate: { ip: false },
    handler: tooMany(message),
    passOnStoreError: false,
    skipSuccessfulRequests,
    ...(skip ? { skip } : {}),
    ...(store ? { store } : {}),
  });
}

const minute = 60 * 1000;
const hour = 60 * minute;
const retryMinute = 'طلبات كثيرة جدًا، انتظر دقيقة وحاول مرة أخرى';
const positiveInt = (value, fallback) => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};
const publicRequestMax = req => /^(GET|HEAD)$/i.test(req.method)
  ? positiveInt(process.env.PUBLIC_READ_RATE_LIMIT_PER_MINUTE, 600)
  : positiveInt(process.env.PUBLIC_WRITE_RATE_LIMIT_PER_MINUTE, 60);

const adminLimiter = limiter('privileged', {
  windowMs: minute, max: 400, mode: 'user', message: retryMinute,
  // originalUrl, not path: inside app.use('/api/admin') the path is already
  // relative to the mount ('/server-status'), so the old comparison never matched
  // and the status poll was counted like any other call.
  skip: req => String(req.originalUrl || '').split('?')[0] === '/api/admin/server-status',
});
// Wrong passwords from strangers lock out strangers. A browser that signed in
// to this account before (lib/knownLogin.js) is not counted with them — fifteen
// wrong guesses from a shared office or mobile network used to refuse the
// owner's right password for fifteen minutes — and has a bucket of its own.
// The account-wide bucket (every network) is what slows guessing spread over
// many addresses; it never blocks the owner's known browser either.
const knownLogin = req => isKnownLogin(req);
const loginLimiter = [
  limiter('login-ip', {
    windowMs: 15 * minute, max: 50,
    skipSuccessfulRequests: true, skip: knownLogin,
    message: 'محاولات دخول كثيرة من الشبكة، انتظر 15 دقيقة',
  }),
  limiter('login-account', {
    windowMs: 15 * minute, max: 15, mode: 'user',
    skipSuccessfulRequests: true, skip: knownLogin,
    message: 'محاولات كثيرة للحساب، انتظر 15 دقيقة وحاول مرة أخرى',
  }),
  limiter('login-account-any-ip', {
    windowMs: hour, max: 60, mode: 'account',
    skipSuccessfulRequests: true, skip: knownLogin,
    message: 'محاولات كثيرة للحساب، انتظر ساعة أو ادخل من جهاز دخلت منه قبل كده',
  }),
  limiter('login-known-device', {
    windowMs: 15 * minute, max: 30, mode: 'account',
    skipSuccessfulRequests: true, skip: req => !knownLogin(req),
    message: 'محاولات كثيرة للحساب، انتظر 15 دقيقة وحاول مرة أخرى',
  }),
];
// Setting a new password with a reset token carries no account name, so it
// keeps the network buckets only (an account-wide one would be one shared
// anonymous bucket for the whole tenant).
const resetPasswordLimiter = [
  limiter('reset-password-ip', {
    windowMs: 15 * minute, max: 50, skipSuccessfulRequests: true,
    message: 'محاولات كثيرة من الشبكة، انتظر 15 دقيقة',
  }),
];
const otpLimiter = [
  limiter('otp-ip', {
    windowMs: 10 * minute, max: 30, message: 'محاولات OTP كثيرة من الشبكة، انتظر 10 دقائق',
  }),
  limiter('otp-account', {
    windowMs: 10 * minute, max: 10, mode: 'user', message: 'محاولات OTP كثيرة للحساب، انتظر 10 دقائق',
  }),
];
// Checking a password-reset code: also counted per account across every
// network, so new addresses do not buy new guesses (each code also burns
// after five wrong tries — routes/auth/passwordReset.js).
const resetOtpLimiter = [
  ...otpLimiter,
  limiter('reset-otp-account-any-ip', {
    windowMs: hour, max: 20, mode: 'account', skipSuccessfulRequests: true,
    message: 'محاولات كثيرة لرمز الاسترجاع على الحساب، انتظر ساعة واطلب رمز جديد',
  }),
];
const forgotPasswordLimiter = [
  limiter('forgot-password-ip', {
    windowMs: hour, max: 20, message: 'محاولات استعادة كثيرة من الشبكة، انتظر ساعة',
  }),
  limiter('forgot-password-account', {
    windowMs: hour, max: 8, mode: 'user', message: 'محاولات استعادة كثيرة للحساب، انتظر ساعة',
  }),
  limiter('forgot-password-account-any-ip', {
    windowMs: hour, max: 15, mode: 'account', message: 'محاولات استعادة كثيرة للحساب، انتظر ساعة',
  }),
];
const registerLimiter = limiter('register', {
  windowMs: hour, max: 10, message: 'عدد تسجيلات كثير، انتظر ساعة وحاول مرة أخرى',
});
// The online client's activation page: each code locks itself after five wrong tries, so here only failed answers count, generously (a family on one
// line, a page opened again), apart from sign-ups.
const activationLimiter = limiter('activation', {
  windowMs: 15 * minute, max: 40, skipSuccessfulRequests: true, message: 'محاولات كتير، استنى ربع ساعة وجرّب تاني',
});
const paymobLimiter = limiter('paymob', {
  windowMs: minute, max: 60, message: 'طلبات دفع كثيرة، حاول بعد دقيقة',
});
// Catalog hydration is read-heavy and many branch employees share one NAT IP.
// Keep mutations conservative while preventing successful office traffic from
// exhausting the same per-action bucket used by public GET endpoints.
const publicLimiter = limiter('public', { windowMs: minute, max: publicRequestMax, message: retryMinute });
// The site's lead forms (QA 55): sixty a minute let one script fill the sales list and the ads with made-up leads. A person fills one a few times at
// most; the hour's allowance is per network, wide enough for the phones of one carrier that share an address (LEAD_FORM_RATE_LIMIT_PER_HOUR).
const leadFormLimiter = limiter('lead-form', {
  windowMs: hour, max: () => positiveInt(process.env.LEAD_FORM_RATE_LIMIT_PER_HOUR, 20),
  message: 'اتبعت طلبات كتير من نفس الشبكة، استنى شوية وجرّب تاني أو كلّمنا على واتساب',
});
// A visit sends about ten steps; the phones of one carrier share an address, so the allowance is per network and generous, and it is far below a flood.
const funnelStepLimiter = limiter('funnel-step', { windowMs: minute, max: 120, message: retryMinute });
const contactLimiter = limiter('contact', {
  windowMs: hour, max: 5, message: 'عدد كبير من الرسائل، انتظر ساعة وحاول مرة أخرى',
});
const whatsappSendLimiter = limiter('whatsapp-send', {
  windowMs: minute, max: 30, mode: 'user', message: 'الحد الأقصى 30 رسالة واتساب في الدقيقة',
});
const whatsappWebhookLimiter = limiter('whatsapp-webhook', {
  windowMs: minute, max: 240, message: retryMinute,
});
const connectorDiagnosticLimiter = limiter('connector-test', {
  windowMs: 10 * minute, max: 8, mode: 'user', message: 'تم تجاوز حد اختبارات الربط. حاول لاحقًا.',
});
const uploadLimiter = limiter('upload', {
  windowMs: hour, max: 10, mode: 'user', message: 'تم تجاوز الحد المسموح لرفع الملفات.',
});
const bulkOperationLimiter = limiter('bulk-export', {
  windowMs: 10 * minute, max: 20, mode: 'user', message: 'عدد كبير من العمليات الجماعية أو التصدير. حاول لاحقًا.',
});
const communityPostLimiter = limiter('community-post', {
  windowMs: hour, max: 10, mode: 'user', message: 'عدد كبير من المشاركات. حاول لاحقًا.',
});
// Interest in a community event: a name and a number from anyone, so kept to
// a handful an hour from one address.
const eventRegistrationLimiter = limiter('event-registration', {
  windowMs: hour, max: 10, message: 'عدد كبير من التسجيلات، حاول بعد شوية',
});
// A community quiz sent (routes/communityQuizzes.js): a visitor retakes it a few times, a script does not fill the attempts table.
const quizAttemptLimiter = limiter('quiz-attempt', {
  windowMs: hour, max: 30, message: 'عدد كبير من المحاولات، حاول بعد شوية',
});
const imageProxyLimiter = limiter('image-proxy', {
  windowMs: minute, max: 600, message: retryMinute,
});
// The customer-service assistant answers anyone who opens the site, so it is bounded per address, by the minute and by the hour (routes/customer-assistant.js).
const customerAiLimiters = [
  limiter('customer-ai', { windowMs: minute, max: 8, message: retryMinute }),
  limiter('customer-ai-hour', { windowMs: hour, max: 60, message: 'عدد الأسئلة كبير، حاول بعد شوية أو كلّمنا على الواتساب' }),
];
const aiLimiter = limiter('admin-ai', {
  windowMs: minute, max: 12, mode: 'user', message: retryMinute,
});

module.exports = {
  adminLimiter,
  loginLimiter,
  resetPasswordLimiter,
  otpLimiter,
  resetOtpLimiter,
  forgotPasswordLimiter,
  registerLimiter,
  activationLimiter,
  paymobLimiter,
  publicLimiter,
  leadFormLimiter,
  funnelStepLimiter,
  contactLimiter,
  whatsappSendLimiter,
  whatsappWebhookLimiter,
  connectorDiagnosticLimiter,
  uploadLimiter,
  communityPostLimiter,
  eventRegistrationLimiter,
  quizAttemptLimiter,
  bulkOperationLimiter,
  imageProxyLimiter,
  aiLimiter,
  customerAiLimiters,
  keyBy,
  normalizedAction,
  publicRequestMax,
};
