import React, { useEffect, useState, Suspense } from 'react';
import { useSeo } from './lib/useSeo';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, Link } from 'react-router-dom';
import Header from './components/Header';
import Footer from './components/Footer';
import Home from './pages/Home';
import { siteDesign, DEFAULT_DESIGN, type SiteDesignId } from '../shared/siteDesigns';
// The home page as it was before the redesign, kept as a design the panel can switch back to.
const HomeClassic = React.lazy(() => import('./pages/HomeClassic'));
import { useVisibleInterval } from '../shared/useVisibleInterval';
import { trackLead, trackPageView } from './lib/tracking';

// ── Lazily-loaded pages ────────────────────────────────────────────────────────
const UserDashboard = React.lazy(() => import('./pages/UserDashboard'));
const Community = React.lazy(() => import('./pages/Community'));
const CommunityEvent = React.lazy(() => import('./pages/CommunityEvent'));
const Checkout = React.lazy(() => import('./pages/Checkout'));
const StandalonePayment = React.lazy(() => import('./pages/StandalonePayment'));
const Auth = React.lazy(() => import('./pages/Auth'));
const CourseDetails = React.lazy(() => import('./pages/CourseDetails'));
const Bundles = React.lazy(() => import('./pages/Bundles'));
const BundleDetails = React.lazy(() => import('./pages/BundleDetails'));
const Consultations = React.lazy(() => import('./pages/Consultations'));
const PaymentSuccess = React.lazy(() => import('./pages/PaymentSuccess'));
const Instructors = React.lazy(() => import('./pages/Instructors'));
const InstructorDetails = React.lazy(() => import('./pages/InstructorDetails'));
const AboutUs = React.lazy(() => import('./pages/AboutUs'));
const Policies = React.lazy(() => import('./pages/Policies'));
const InstituteGallery = React.lazy(() => import('./pages/InstituteGallery'));
const Contact = React.lazy(() => import('./pages/Contact'));
const Faq = React.lazy(() => import('./pages/Faq'));
const TicketRating = React.lazy(() => import('./pages/TicketRating'));
const ConsultationRating = React.lazy(() => import('./pages/ConsultationRating'));
const ConsultationReschedule = React.lazy(() => import('./pages/ConsultationReschedule'));
const JoinTeaching = React.lazy(() => import('./pages/JoinTeaching'));
const JoinStaff = React.lazy(() => import('./pages/JoinStaff'));
const Enrollment = React.lazy(() => import('./pages/Enrollment'));
const Courses = React.lazy(() => import('./pages/Courses'));
const CertificateVerify = React.lazy(() => import('./pages/CertificateVerify'));
const RateRound = React.lazy(() => import('./pages/RateRound'));
const CustomerAssistantWidget = React.lazy(() => import('./components/CustomerAssistantWidget'));
const SpecialOffer = React.lazy(() => import('./components/SpecialOffer'));

/** Minimal spinner shown while lazy pages load */
// A full screen tall: a short placeholder put the footer on screen, and when the
// page arrived the footer jumped down — the largest layout shift on every inner page.
const PageSpinner: React.FC = () => (
  <div className="flex min-h-screen items-start justify-center bg-paper pt-[30vh]">
    <div className="h-10 w-10 animate-spin rounded-full border-4 border-primary-100 border-t-primary-700" />
  </div>
);

const lazyPage = (element: React.ReactNode) => (
  <Suspense fallback={<PageSpinner />}>{element}</Suspense>
);
import { SiteDataProvider, useSiteData } from './context/SiteDataContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import EmailVerifyNotice from './components/EmailVerifyNotice';
import ErrorBoundary from '../shared/ui/ErrorBoundary';
import { ToastProvider } from '../shared/ui/Toast';
import { instituteWhatsApp } from './lib/whatsappLink';
import { useArabicValidation } from './lib/useArabicValidation';

const ENQUIRY_TOKEN_KEY = 'mahad-enquiry-token';

type EnquiryThread = {
  subject: string;
  status: string;
  messages: { from: 'staff' | 'you'; author: string; body: string; at: string }[];
};

/** Lead Capture Widget — floating "استفسر الآن" form for public visitors */
const LeadCaptureWidget: React.FC = () => {
  const { isAdmin, authUser } = useSiteData();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState('');
  // Which queue the question belongs in. Everything still shows in the unified
  // customer-service inbox; this only decides who owns it first.
  const [department, setDepartment] = useState<'support' | 'sales' | 'hr'>('support');
  const [routedTo, setRoutedTo] = useState('');
  const [sent, setSent] = useState(false);
  // An open conversation from a previous visit, if this browser has one.
  const [threadToken, setThreadToken] = useState<string>(() => {
    try { return localStorage.getItem(ENQUIRY_TOKEN_KEY) || ''; } catch { return ''; }
  });
  const [thread, setThread] = useState<EnquiryThread | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // Every hook must run before the visibility check below. This effect was
  // added after it, so the moment a visitor signed in and `authUser` became
  // truthy the component returned early and React saw fewer hooks than on the
  // previous render — error #300, thrown on the first render after login.
  //
  // Load the existing conversation whenever the panel is opened with one.
  useEffect(() => {
    if (!open || !threadToken) return;
    let cancelled = false;
    fetch(`/api/public/enquiry/${encodeURIComponent(threadToken)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled) return;
        if (data?.ok) setThread(data as EnquiryThread);
        // A token the server no longer recognises (deleted ticket, rotated
        // secret) should not strand the visitor on a dead conversation.
        else { setThread(null); setThreadToken(''); try { localStorage.removeItem(ENQUIRY_TOKEN_KEY); } catch { /* ignore */ } }
      })
      .catch(() => { /* leave the form available */ });
    return () => { cancelled = true; };
  }, [open, threadToken, sent]);

  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reply.trim() || !threadToken) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/public/enquiry/${encodeURIComponent(threadToken)}/reply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: reply.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'تعذر إرسال رسالتك');
      setReply('');
      setThread(prev => (prev
        ? { ...prev, messages: [...prev.messages, { from: 'you', author: 'أنت', body: reply.trim(), at: new Date().toISOString() }] }
        : prev));
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : 'تعذر إرسال رسالتك');
    } finally { setBusy(false); }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim() || !msg.trim()) return;
    setBusy(true);
    setSubmitError('');
    try {
      const res = await fetch('/api/public/enquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(), phone: phone.trim(), email: email.trim(),
          message: msg.trim(), department,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'تعذر إرسال استفسارك حالياً.');
      setRoutedTo(String(data.department || ''));
      // Remember the conversation so a returning visitor sees the reply here
      // rather than only in an email. The token proves nothing except that this
      // browser opened this one enquiry.
      if (data.token) {
        try { localStorage.setItem(ENQUIRY_TOKEN_KEY, String(data.token)); } catch { /* private mode */ }
        setThreadToken(String(data.token));
      }
      trackLead({ source: `enquiry:${department}` });
      setSent(true);
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : 'تعذر إرسال طلبك حاليًا. حاول مرة أخرى أو تواصل معنا عبر واتساب.');
    } finally { setBusy(false); }
  };

  // Visibility decided here, after every hook has run: this widget is for
  // visitors who are not signed in, and signing in flips the condition. Placing
  // it above the hooks is what broke login.
  if (isAdmin || authUser) return null;

  return (
    <>
      {/* Floating button */}
      <button
        onClick={() => setOpen(o => !o)}
        aria-label="استفسر الآن"
        className="floating-action floating-inquiry fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 bg-primary-600 hover:bg-primary-700 text-white rounded-full shadow-2xl font-bold text-sm transition-transform hover:scale-105">
        💬 استفسر الآن
      </button>

      {/* Slide-up card */}
      {open && (
        <div className="fixed bottom-20 right-6 z-50 w-80 bg-white rounded-2xl shadow-2xl border border-gray-200 overflow-hidden" dir="rtl">
          <div className="bg-gradient-to-r from-primary-600 to-primary-500 px-4 py-3 flex items-center justify-between">
            <p className="text-white font-bold text-sm">💬 هل لديك استفسار؟ ابعت لنا</p>
            <button onClick={() => setOpen(false)} className="text-white/70 hover:text-white text-lg leading-none">×</button>
          </div>
          <div className="p-4">
            {thread ? (
              /* An open conversation: the reply from the institute is read
                 here, not only in the email that also goes out. */
              <div className="space-y-3">
                <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                  <p className="text-[11px] text-gray-400 text-center">{thread.subject}</p>
                  {thread.messages.length === 0 && (
                    <p className="text-xs text-gray-500 text-center py-4">
                      وصلنا استفسارك وهيتم الرد قريباً — هيظهر الرد هنا وعلى واتساب.
                    </p>
                  )}
                  {thread.messages.map((m, i) => (
                    <div key={i} className={`flex ${m.from === 'staff' ? 'justify-start' : 'justify-end'}`}>
                      <div className={`max-w-[85%] rounded-xl px-3 py-2 ${m.from === 'staff' ? 'bg-primary-50 text-primary-900' : 'bg-gray-100 text-gray-800'}`}>
                        <p className="text-[10px] font-bold opacity-60 mb-0.5">{m.author}</p>
                        <p className="text-sm whitespace-pre-line">{m.body}</p>
                      </div>
                    </div>
                  ))}
                </div>
                {submitError && <p role="alert" className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-700">{submitError}</p>}
                <form onSubmit={sendReply} className="flex gap-2">
                  <input value={reply} onChange={e => setReply(e.target.value)}
                    placeholder="اكتب رسالتك..."
                    className="flex-1 border border-gray-200 rounded-xl px-3 py-2 text-sm focus:border-primary-400 outline-none" />
                  <button type="submit" disabled={busy || !reply.trim()}
                    className="bg-primary-600 text-white px-3 rounded-xl font-bold text-sm hover:bg-primary-700 disabled:opacity-50">
                    إرسال
                  </button>
                </form>
                <button type="button"
                  onClick={() => { setThread(null); setThreadToken(''); setSent(false); try { localStorage.removeItem(ENQUIRY_TOKEN_KEY); } catch { /* ignore */ } }}
                  className="w-full text-xs text-gray-400 hover:text-primary-600">ابدأ استفسار جديد</button>
              </div>
            ) : sent ? (
              <div className="text-center py-6">
                <p className="text-3xl mb-2">✅</p>
                <p className="font-bold text-gray-800 mb-1">تم استلام استفسارك</p>
                <p className="text-xs text-gray-500">
                  {routedTo ? `تم تحويله إلى قسم ${routedTo}. ` : ''}هيوصلك الرد على واتساب والبريد.
                </p>
                <button onClick={() => { setOpen(false); setSent(false); setName(''); setPhone(''); setEmail(''); setMsg(''); setRoutedTo(''); }}
                  className="mt-4 text-xs text-primary-600 hover:underline">إغلاق</button>
              </div>
            ) : (
              <form onSubmit={submit} className="space-y-3">
                {submitError && <p role="alert" className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-xs text-red-700">{submitError}</p>}
                <div>
                  <label className="text-xs font-bold text-gray-600 mb-1 block">الاسم *</label>
                  <input required value={name} onChange={e => setName(e.target.value)}
                    placeholder="اسمك الكريم"
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:border-primary-400 outline-none" />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-600 mb-1 block">رقم الهاتف *</label>
                  <input required value={phone} onChange={e => setPhone(e.target.value)}
                    placeholder="01XXXXXXXXX" dir="ltr"
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:border-primary-400 outline-none" />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-600 mb-1 block">البريد الإلكتروني (اختياري)</label>
                  <input type="email" value={email} onChange={e => setEmail(e.target.value)}
                    placeholder="name@example.com" dir="ltr"
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:border-primary-400 outline-none" />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-600 mb-1 block">استفسارك بخصوص</label>
                  <select value={department} onChange={e => setDepartment(e.target.value as 'support' | 'sales' | 'hr')}
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:border-primary-400 outline-none bg-white">
                    <option value="support">خدمة العملاء والدعم</option>
                    <option value="sales">المبيعات والاشتراك في الدورات</option>
                    <option value="hr">الموارد البشرية والتوظيف</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-600 mb-1 block">رسالتك *</label>
                  <textarea required value={msg} onChange={e => setMsg(e.target.value)}
                    rows={3} placeholder="اكتب استفسارك بالتفصيل..."
                    className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm resize-none focus:border-primary-400 outline-none" />
                </div>
                <button type="submit" disabled={busy}
                  className="w-full bg-primary-600 text-white py-2.5 rounded-xl font-bold text-sm hover:bg-primary-700 transition disabled:opacity-60">
                  {busy ? 'جاري الإرسال...' : 'أرسل استفساري'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
};

/** WhatsApp floating button — visible for non-staff/non-admin users only */

const WaFloat: React.FC = () => {
  const { content, isStaff, isAdmin } = useSiteData();
  const phone = instituteWhatsApp(content);
  if (isAdmin || isStaff) return null;
  return (
    <a
      href={`https://wa.me/${phone}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="تواصل عبر واتساب"
      className="floating-action floating-wa fixed bottom-6 left-6 z-50 w-14 h-14 bg-green-500 hover:bg-green-600 text-white rounded-full shadow-2xl flex items-center justify-center transition-transform hover:scale-110"
    >
      <svg viewBox="0 0 24 24" className="w-7 h-7 fill-current" xmlns="http://www.w3.org/2000/svg">
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
      </svg>
    </a>
  );
};

/** 404 Not Found page */
const NotFound: React.FC = () => {
  // Without a title of its own the tab kept the last page's.
  useSeo({ title: 'الصفحة غير موجودة | معهد الدراسات النفسية', noindex: true });
  return (
  <div className="flex min-h-[60vh] flex-col items-center justify-center bg-paper px-4 py-16 text-center">
    <p className="mb-2 text-8xl font-black leading-none text-primary-100">404</p>
    <h1 className="mb-2 text-3xl font-black text-ink">الصفحة غير موجودة</h1>
    <p className="mb-8 text-base text-muted-body">الرابط الذي تطلبته غير موجود أو تم حذفه.</p>
    <div className="flex flex-wrap justify-center gap-3">
      <Link to="/" className="inline-flex min-h-[52px] items-center rounded-2xl bg-primary-700 px-7 font-black text-white transition hover:bg-primary-800">الرئيسية</Link>
      <Link to="/courses" className="inline-flex min-h-[52px] items-center rounded-2xl border-[1.5px] border-ink/15 bg-white px-7 font-extrabold text-ink transition hover:border-ink/40">تصفح الكورسات</Link>
    </div>
  </div>
  );
};

const DESIGN_KEY = 'mahad.design';

/**
 * The home page in the design chosen in the panel («تصميم الموقع», site.design).
 * Until the site content has loaded, the design this browser saw last is drawn,
 * so a returning visitor never sees one design swap for the other.
 */
const HomeByDesign: React.FC = () => {
  const { content, remoteReady } = useSiteData();
  let remembered: SiteDesignId = DEFAULT_DESIGN;
  try { if (window.localStorage.getItem(DESIGN_KEY) === 'classic') remembered = 'classic'; } catch { /* private mode */ }
  const design = remoteReady ? siteDesign(content) : remembered;
  useEffect(() => {
    if (!remoteReady) return;
    try { window.localStorage.setItem(DESIGN_KEY, design); } catch { /* private mode */ }
  }, [remoteReady, design]);
  return design === 'classic' ? lazyPage(<HomeClassic />) : <Home />;
};

/** Legacy locale URLs redirect only; the server owns customer currency. */
const LocaleRoute: React.FC<{ locale: 'EGP' | 'SAR' | 'USD' }> = () => <Navigate to="/" replace />;

const ScrollToTop = () => {
  const { pathname, hash } = useLocation();
  const prevPathnameRef = React.useRef(pathname);
  useEffect(() => {
    const prev = prevPathnameRef.current;
    prevPathnameRef.current = pathname;
    if (prev === pathname) return;
    // A link that names a section goes to that section. react-router does not
    // scroll to a hash on its own, and this used to force 0 regardless — so
    // «سجل بياناتك للتواصل» on /bundles, which points at #register-form, landed
    // the visitor at the top of a long page with the form far below and nothing
    // to say it was there.
    //
    // Looked up after paint, because the target belongs to the page being
    // navigated to and that page has not mounted while this effect runs.
    if (!hash) { window.scrollTo(0, 0); return; }
    const id = decodeURIComponent(hash.slice(1));
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (target) target.scrollIntoView({ behavior: 'smooth' });
      else window.scrollTo(0, 0);
    });
  }, [pathname, hash]);
  return null;
};

// A page view for every route, the landing one included — the tags in
// index.html sent only that first one (lib/tracking.ts).
const RouteTracker = () => {
  const { pathname, search } = useLocation();
  useEffect(() => { trackPageView(pathname + search); }, [pathname, search]);
  return null;
};

/** Server keepalive — silently pings /api/health every 5 minutes to prevent Hostinger shared
 *  hosting from suspending the Node.js process between requests */
const ServerKeepalive: React.FC = () => {
  const API = import.meta.env.VITE_API_URL || '/api';
  // A keepalive for a tab nobody is looking at keeps nothing alive: it was
  // 1,197 health calls a day across the two apps, most from backgrounded tabs.
  useVisibleInterval(() => {
    fetch(`${API}/health`, { method: 'GET', cache: 'no-store' })
      .catch(() => { /* silent — watchdog will restart if truly down */ });
  }, 5 * 60 * 1000);
  return null;
};

/** Routes where a minimal 2-line footer is shown (no distraction during payment) */
const MINI_FOOTER_ROUTES = ['/enroll', '/checkout', '/success'];

/** Session Timeout Warning — shows banner 5 min before JWT expiry */
const SessionTimeoutWarner: React.FC = () => {
  const [showWarning, setShowWarning] = React.useState(false);
  const [countdown, setCountdown] = React.useState(300);
  const { logout } = useSiteData();

  useEffect(() => {
    const check = () => {
      // Read the expiry from the companion cookie the API sets alongside the
      // httpOnly session cookie. This used to decode a JWT out of localStorage;
      // once logins stopped writing one, the value was always null and this
      // banner never fired again — sessions just ended without warning.
      const match = document.cookie.match(/(?:^|;\s*)authExpiresAt=(\d+)/);
      if (!match) { setShowWarning(false); return; }
      const expiresIn = Number(match[1]) - Date.now();
      if (expiresIn <= 0) { setShowWarning(false); return; }
      if (expiresIn <= 5 * 60 * 1000) { // 5 minutes
        setShowWarning(true);
        setCountdown(Math.floor(expiresIn / 1000));
      } else {
        setShowWarning(false);
      }
    };
    check();
    const id = setInterval(check, 30000); // check every 30s
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!showWarning) return;
    const id = setInterval(() => setCountdown(c => {
      if (c <= 1) { clearInterval(id); return 0; }
      return c - 1;
    }), 1000);
    return () => clearInterval(id);
  }, [showWarning]);

  if (!showWarning) return null;
  const mins = Math.floor(countdown / 60);
  const secs = countdown % 60;
  return (
    <div className="fixed bottom-4 right-4 z-50 bg-amber-50 border border-amber-300 rounded-2xl shadow-lg p-4 max-w-xs" dir="rtl">
      <p className="text-amber-800 font-bold text-sm mb-1">⚠️ ستنتهي جلستك قريباً</p>
      <p className="text-amber-700 text-xs mb-3">
        الجلسة تنتهي خلال {mins > 0 ? `${mins} دقيقة و` : ''}{secs} ثانية
      </p>
      <div className="flex gap-2">
        <button onClick={() => window.location.reload()}
          className="flex-1 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold py-1.5 rounded-lg transition">
          تجديد الجلسة
        </button>
        <button onClick={() => { logout(); setShowWarning(false); }}
          className="flex-1 bg-white border border-amber-300 text-amber-700 text-xs font-bold py-1.5 rounded-lg hover:bg-amber-50 transition">
          تسجيل الخروج
        </button>
      </div>
    </div>
  );
};

/**
 * Why a student who was signed in a moment ago no longer is.
 *
 * An account holds one session at a time, so a sign-in on another phone, another
 * browser or inside WhatsApp's own browser ends this one. Said plainly, it is
 * something a student can act on; left unsaid, it looked like «الفيديوهات مش
 * شغالة» and sent people to try another browser — which only worked because it
 * meant signing in again.
 */
const SessionEndedNotice: React.FC = () => {
  const { sessionEnded, dismissSessionEnded } = useAuth();
  const { pathname, search } = useLocation();
  // Not on the sign-in page itself: the student is already where the notice
  // would send them, and on a phone it covered «الدخول برقم الواتساب».
  if (!sessionEnded || pathname === '/auth') return null;
  return (
    <div className="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:right-4 z-50 sm:max-w-sm bg-white border border-amber-300 rounded-2xl shadow-lg p-4" dir="rtl" role="alert">
      <div className="flex items-start gap-2">
        <p className="flex-1 text-sm text-gray-800 leading-relaxed">
          <span className="block font-bold text-amber-700 mb-1">تم تسجيل الخروج من هذا الجهاز</span>
          تم فتح حسابك من جهاز أو متصفح آخر، والحساب يعمل على جهاز واحد في نفس الوقت.
          سجّل الدخول هنا مرة أخرى لمتابعة المحاضرات.
        </p>
        <button type="button" onClick={dismissSessionEnded} aria-label="إغلاق" className="text-gray-400 hover:text-gray-600 text-lg leading-none">×</button>
      </div>
      <Link
        to={`/auth?redirect=${encodeURIComponent(pathname + search)}`}
        className="mt-3 block text-center bg-primary-600 hover:bg-primary-700 text-white text-sm font-bold py-2 rounded-xl transition"
      >
        تسجيل الدخول
      </Link>
    </div>
  );
};

const useMiniFooter = () => {
  const { pathname } = useLocation();
  return MINI_FOOTER_ROUTES.some(r => pathname === r || pathname.startsWith(r));
};


// Applies the tenant's own uploaded favicon (SaaS setup wizard, ARC-07) over the
// static default in index.html — every tenant otherwise shared the same icon
// regardless of what they uploaded in Settings.
const useTenantFavicon = () => {
  const { content } = useSiteData();
  const faviconUrl = content['institute.favicon'];
  useEffect(() => {
    if (!faviconUrl) return;
    const links = document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]');
    const previous = Array.from(links).map(link => link.href);
    links.forEach(link => { link.href = faviconUrl; });
    return () => { links.forEach((link, i) => { link.href = previous[i]; }); };
  }, [faviconUrl]);
};

const AppShell: React.FC = () => {
  const miniFooter = useMiniFooter();
  const location = useLocation();
  useTenantFavicon();
  useArabicValidation();
  // Booking and paying are where a floating button covers the form's own button on a phone (index.css hides them there).
  const noFloating = ['/enroll', '/checkout', '/pay', '/payments'].includes(location.pathname.replace(/\/+$/, ''));

  return (
    <>
      <ScrollToTop />
      <RouteTracker />
      <ServerKeepalive />
      <ErrorBoundary key={location.pathname}>
        <div className="min-h-screen flex flex-col font-sans" data-no-floating={noFloating || undefined}>
          <Header />
          <main className="flex-grow">
            <Routes>
              <Route path="/eg" element={<LocaleRoute locale="EGP" />} />
              <Route path="/sa" element={<LocaleRoute locale="SAR" />} />
              <Route path="/usd" element={<LocaleRoute locale="USD" />} />
              <Route path="/" element={<HomeByDesign />} />
              {/* The redesigned home page, beside the real one — not linked from the menu, not indexed. */}
              <Route path="/new" element={<Navigate to="/" replace />} />
              <Route path="/about" element={lazyPage(<AboutUs />)} />
              <Route path="/courses" element={lazyPage(<Courses />)} />
              <Route path="/course/:id" element={lazyPage(<CourseDetails />)} />
              <Route path="/c/:slug" element={lazyPage(<CourseDetails />)} />
              <Route path="/bundles" element={lazyPage(<Bundles />)} />
              <Route path="/bundle/:id" element={lazyPage(<BundleDetails />)} />
              <Route path="/consultations" element={lazyPage(<Consultations />)} />
              <Route path="/community" element={lazyPage(<Community />)} />
              {/* Each section and each event has its own address, to link to and share. */}
              <Route path="/community/events/:slug" element={lazyPage(<CommunityEvent />)} />
              <Route path="/community/:section" element={lazyPage(<Community />)} />
              <Route path="/institute-gallery" element={lazyPage(<InstituteGallery />)} />
              <Route path="/instructors" element={lazyPage(<Instructors />)} />
              <Route path="/instructor/:id" element={lazyPage(<InstructorDetails />)} />
              <Route path="/therapist-portal" element={<Navigate to="/" replace />} />
              <Route path="/lead/:id" element={<Navigate to="/" replace />} />
              <Route path="/subscriber/:id" element={<Navigate to="/" replace />} />
              <Route path="/dashboard" element={<Navigate to="/" replace />} />
              <Route path="/dashboard/:tab" element={<Navigate to="/" replace />} />
              <Route path="/staff/:id" element={<Navigate to="/" replace />} />
              <Route path="/client/:code" element={<Navigate to="/" replace />} />
              <Route path="/auth" element={lazyPage(<Auth />)} />
              {/* «/login» is the address people type and old links carry: it is a page of the site, answered 200, that opens the sign-in (16 Nov 2026 full test: it answered 404). */}
              <Route path="/login" element={<Navigate to="/auth" replace />} />
              <Route path="/my-account" element={lazyPage(<UserDashboard />)} />
              <Route path="/checkout" element={lazyPage(<Checkout />)} />
              <Route path="/pay" element={lazyPage(<StandalonePayment />)} />
              <Route path="/payments" element={lazyPage(<StandalonePayment />)} />
              <Route path="/standalone-payment" element={lazyPage(<StandalonePayment />)} />
              <Route path="/success" element={lazyPage(<PaymentSuccess />)} />
              <Route path="/policies" element={lazyPage(<Policies />)} />
              <Route path="/privacy" element={<Navigate to="/policies" replace />} />
              <Route path="/terms" element={<Navigate to="/policies" replace />} />
              <Route path="/contact" element={lazyPage(<Contact />)} />
              <Route path="/faq" element={lazyPage(<Faq />)} />
              <Route path="/ticket-rating" element={lazyPage(<TicketRating />)} />
              <Route path="/consultation-rating" element={lazyPage(<ConsultationRating />)} />
              <Route path="/consultation-reschedule" element={lazyPage(<ConsultationReschedule />)} />
              <Route path="/join" element={lazyPage(<JoinTeaching />)} />
              <Route path="/join-us" element={lazyPage(<JoinStaff />)} />
              <Route path="/enroll" element={lazyPage(<Enrollment />)} />
              <Route path="/certificate" element={lazyPage(<CertificateVerify />)} />
              <Route path="/certificate/:code" element={lazyPage(<CertificateVerify />)} />
              <Route path="/rate/:roundId" element={lazyPage(<RateRound />)} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </main>
          <Footer mini={miniFooter} />
          <LeadCaptureWidget />
          <Suspense fallback={null}><CustomerAssistantWidget /></Suspense>
          <Suspense fallback={null}><SpecialOffer /></Suspense>
          <WaFloat />
          <SessionTimeoutWarner />
          <SessionEndedNotice />
          <EmailVerifyNotice />
        </div>
      </ErrorBoundary>
    </>
  );
};

const routerBasename = import.meta.env.VITE_ROUTER_BASENAME || '/';

const App: React.FC = () => (
  <Router basename={routerBasename}>
    <AuthProvider>
      <SiteDataProvider>
        <ToastProvider>
          <AppShell />
        </ToastProvider>
      </SiteDataProvider>
    </AuthProvider>
  </Router>
);

export default App;
