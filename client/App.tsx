import React, { useEffect, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Header from './components/Header';
import Footer from './components/Footer';
import Home from './pages/Home';
import { siteDesign, DEFAULT_DESIGN, type SiteDesignId } from '../shared/siteDesigns';
// The home page as it was before the redesign, kept as a design the panel can switch back to.
const HomeClassic = React.lazy(() => import('./pages/HomeClassic'));
import { LeadCaptureWidget } from './shell/LeadCaptureWidget';
import { WaFloat, NotFound } from './shell/SiteExtras';
import { ScrollToTop, RouteTracker, ServerKeepalive } from './shell/RouteEffects';
import { SessionTimeoutWarner, SessionEndedNotice } from './shell/SessionNotices';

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
const ThankYou = React.lazy(() => import('./pages/ThankYou'));
const CommunityQuiz = React.lazy(() => import('./pages/CommunityQuiz'));
const Instructors = React.lazy(() => import('./pages/Instructors'));
const InstructorDetails = React.lazy(() => import('./pages/InstructorDetails'));
const AboutUs = React.lazy(() => import('./pages/AboutUs'));
const Policies = React.lazy(() => import('./pages/Policies'));
const InstituteGallery = React.lazy(() => import('./pages/InstituteGallery'));
const Contact = React.lazy(() => import('./pages/Contact'));
const Faq = React.lazy(() => import('./pages/Faq'));
const TicketRating = React.lazy(() => import('./pages/TicketRating'));
const Activate = React.lazy(() => import('./pages/Activate'));
const ConsultationRating = React.lazy(() => import('./pages/ConsultationRating'));
const ConsultationReschedule = React.lazy(() => import('./pages/ConsultationReschedule'));
const JoinTeaching = React.lazy(() => import('./pages/JoinTeaching'));
const JoinStaff = React.lazy(() => import('./pages/JoinStaff'));
const Enrollment = React.lazy(() => import('./pages/Enrollment'));
const Courses = React.lazy(() => import('./pages/Courses'));
const CertificateVerify = React.lazy(() => import('./pages/CertificateVerify'));
const RateRound = React.lazy(() => import('./pages/RateRound'));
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
import { AuthProvider } from './context/AuthContext';
import EmailVerifyNotice from './components/EmailVerifyNotice';
import ErrorBoundary from '../shared/ui/ErrorBoundary';
import { ToastProvider } from '../shared/ui/Toast';
import { useArabicValidation } from './lib/useArabicValidation';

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

/** Routes where a minimal 2-line footer is shown (no distraction during payment) */
const MINI_FOOTER_ROUTES = ['/enroll', '/checkout', '/success', '/thank-you'];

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
              {/* A link built from nothing leads to the courses, as the server answers it (api/routes/seo-pages.js). */}
              {['/c/null', '/c/undefined', '/course/null', '/course/undefined'].map(path => <Route key={path} path={path} element={<Navigate to="/courses" replace />} />)}
              {['/bundle/null', '/bundle/undefined'].map(path => <Route key={path} path={path} element={<Navigate to="/bundles" replace />} />)}
              <Route path="/c/:slug" element={lazyPage(<CourseDetails />)} />
              <Route path="/bundles" element={lazyPage(<Bundles />)} />
              <Route path="/bundle/:id" element={lazyPage(<BundleDetails />)} />
              <Route path="/consultations" element={lazyPage(<Consultations />)} />
              <Route path="/community" element={lazyPage(<Community />)} />
              {/* Each section and each event has its own address, to link to and share. */}
              <Route path="/community/events/:slug" element={lazyPage(<CommunityEvent />)} />
              {/* An interactive quiz, each at its own address (18 Dec 2026). */}
              <Route path="/community/quiz/:slug" element={lazyPage(<CommunityQuiz />)} />
              <Route path="/community/:section" element={lazyPage(<Community />)} />
              <Route path="/institute-gallery" element={lazyPage(<InstituteGallery />)} />
              <Route path="/instructors" element={lazyPage(<Instructors />)} />
              <Route path="/instructor/:id" element={lazyPage(<InstructorDetails />)} />
              <Route path="/therapist-portal" element={<Navigate to="/" replace />} />
              <Route path="/lead/:id" element={<Navigate to="/" replace />} />
              <Route path="/subscriber/:id" element={<Navigate to="/" replace />} />
              <Route path="/dashboard" element={<Navigate to="/" replace />} />
              {/* «/register» and «/signup» were typed and linked to (6 visits in the nginx log, 9 Dec 2026) and answered «الصفحة غير موجودة»: the sign-up form is /auth. */}
              {['/register', '/signup'].map(path => <Route key={path} path={path} element={<Navigate to="/auth?mode=register" replace />} />)}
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
              {/* The thank-you pages, each its own address for the ad accounts (lib/thankYou.ts). /success stays Paymob's return and moves on to one of them. */}
              <Route path="/thank-you" element={lazyPage(<ThankYou />)} />
              <Route path="/thank-you/payment" element={lazyPage(<PaymentSuccess />)} />
              <Route path="/thank-you/subscription" element={lazyPage(<PaymentSuccess />)} />
              <Route path="/policies" element={lazyPage(<Policies />)} />
              <Route path="/privacy" element={<Navigate to="/policies" replace />} />
              <Route path="/terms" element={<Navigate to="/policies" replace />} />
              {/* The addresses the policies are looked for at: the page that holds them, not a copy of the front page answered 200. */}
              <Route path="/policies/privacy" element={<Navigate to="/policies" replace />} />
              <Route path="/policies/terms" element={<Navigate to="/policies" replace />} />
              <Route path="/contact" element={lazyPage(<Contact />)} />
              <Route path="/faq" element={lazyPage(<Faq />)} />
              <Route path="/ticket-rating" element={lazyPage(<TicketRating />)} />
              <Route path="/activate" element={lazyPage(<Activate />)} />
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
