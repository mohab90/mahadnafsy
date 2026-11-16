import React, { useEffect, useRef, useState } from 'react';
import { Modal } from '../../shared/ui/Modal';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useVisibleInterval } from '../../shared/useVisibleInterval';
import { compressImage } from '../../shared/imageCompress';
import {
  BookOpen, Award, LogOut, User, CheckCircle,
  Bell, Settings, MessageSquare, CreditCard, Play, Edit3,
  Save, X, 
  FileText,
  Users, Sparkles, Radio, Share2, Gift,
} from 'lucide-react';
import { mysqlAuth, mysqlClient } from '../lib/mysqlapi';
import type { PaymentProof } from '../types';
import { useSiteData } from '../context/SiteDataContext';
import { usePaymentAvailability } from '../lib/usePaymentAvailability';
import { StudentJourneyTimeline } from '../components/student-dashboard/StudentJourneyTimeline';
import StudentEngagementHero from '../components/student-dashboard/StudentEngagementHero';
import { StudentNextStepCard } from '../components/student-dashboard/StudentNextStepCard';
import { StudentDashboardSectionNav } from '../components/student-dashboard/StudentDashboardSectionNav';
import { instituteWhatsApp } from '../lib/whatsappLink';
import { isCertificateEarned } from '../lib/certificateStatus';
import { adminDashboardUrl } from '../lib/adminDashboard';
import { cairoDateOnly } from '../../shared/cairoDate';
import { CAIRO_TIME_ZONE } from '../../shared/cairoDate';
import { useSeo } from '../lib/useSeo';
import { paidTotals } from '../lib/paidTotals';
import { balancesByCourse, moneySuffix, type InstallmentModalState } from '../lib/itemBalance';
import { cdnImg } from '../../shared/img';

const CourseCertificate = React.lazy(() => import('../components/CourseCertificate'));
const StudentCoursesTab = React.lazy(() => import('../components/student-dashboard/StudentCoursesTab').then((module) => ({ default: module.StudentCoursesTab })));
const StudentPaymentsTab = React.lazy(() => import('../components/student-dashboard/StudentPaymentsTab').then((module) => ({ default: module.StudentPaymentsTab })));
const StudentMaterialsTab = React.lazy(() => import('../components/student-dashboard/StudentMaterialsTab').then((module) => ({ default: module.StudentMaterialsTab })));
const StudentQuizTab = React.lazy(() => import('../components/student-dashboard/StudentQuizTab').then((module) => ({ default: module.StudentQuizTab })));
const StudentLoyaltyTab = React.lazy(() => import('../components/student-dashboard/StudentLoyaltyTab').then((module) => ({ default: module.StudentLoyaltyTab })));
const StudentSupportTab = React.lazy(() => import('../components/student-dashboard/StudentSupportTab').then((module) => ({ default: module.StudentSupportTab })));
const StudentReferralTab = React.lazy(() => import('../components/student-dashboard/StudentReferralTab').then((module) => ({ default: module.StudentReferralTab })));
const StudentConsultationsTab = React.lazy(() => import('../components/student-dashboard/StudentConsultationsTab').then((module) => ({ default: module.StudentConsultationsTab })));
const StudentNotificationsTab = React.lazy(() => import('../components/student-dashboard/StudentNotificationsTab').then((module) => ({ default: module.StudentNotificationsTab })));
const StudentLiveStreamsTab = React.lazy(() => import('../components/student-dashboard/StudentLiveStreamsTab').then((module) => ({ default: module.StudentLiveStreamsTab })));
const StudentCommunityTab = React.lazy(() => import('../components/student-dashboard/StudentCommunityTab').then((module) => ({ default: module.StudentCommunityTab })));
const StudentSettingsTab = React.lazy(() => import('../components/student-dashboard/StudentSettingsTab').then((module) => ({ default: module.StudentSettingsTab })));
const StudentCertificatesTab = React.lazy(() => import('../components/student-dashboard/StudentCertificatesTab').then((module) => ({ default: module.CertificatesTab })));
const VideoPlayer = React.lazy(() =>
  import('../components/UserDashboardVideoPlayer').then((module) => ({ default: module.VideoPlayer }))
);
const StudentTabFallback = () => (
  <div className="rounded-2xl border border-gray-100 bg-white p-8 text-center text-sm text-gray-500" dir="rtl">
    جاري تحميل القسم...
  </div>
);


/* ─── helpers ─────────────────────────────────────────────────────────────── */
const AVATAR_COLORS = [
  'bg-primary-600', 'bg-red-500', 'bg-emerald-600',
  'bg-amber-500', 'bg-purple-600', 'bg-sky-600',
];
const pickColor = (email: string) =>
  AVATAR_COLORS[email.charCodeAt(0) % AVATAR_COLORS.length];

// A completion as the server lists it: the certificate's code, and what the desk changed on it.
type CompletionRow = {
  course_id: string; certificate_code: string; completed_at: string;
  cert_name_en?: string | null; cert_course_en?: string | null; cert_duration?: string | null; cert_trainer?: string | null;
};
type Tab = 'overview' | 'learning' | 'consultations' | 'community' | 'account';
type LearningSection = 'courses' | 'certificates' | 'materials' | 'quiz' | 'live';
type AccountSection = 'payments' | 'notifications' | 'loyalty' | 'referral' | 'support' | 'settings';

/* ─── helpers ─────────────────────────────────────────────────────────────── */
const UserDashboard: React.FC = () => {
  useSeo({ title: 'حسابي | معهد الدراسات النفسية', path: '/my-account', noindex: true });
  const { courses, bundles, subscribers, notifications, notificationReadIds: dismissedNotifIds, markBroadcastNotificationRead, markAllBroadcastNotificationsRead, communityPosts, consultations, getCourseLectures, authUser, remoteReady, mySubscriberLoaded, mySubscriberId, isAdmin, content, courseQuizzes, quizAttempts, submitQuizAttempt, liveStreams, logout, refreshMySubscriber, ensureStudentData } = useSiteData();
  // Lectures, chapters, quizzes, attempts, live streams, broadcasts and the client's consultations are shown here and nowhere else: loaded now, not on every page.
  useEffect(() => { ensureStudentData(); }, [ensureStudentData]);
  const onlinePayEnabled = usePaymentAvailability();
  const navigate = useNavigate();

  // This customer's own record: by the id the server resolved, else by email.
  // `s.email.toLowerCase()` threw for a client who signed up by WhatsApp and
  // has no email — the whole page went to the error screen when their record
  // loaded.
  const findMine = () => {
    if (mySubscriberId) {
      const byId = subscribers.find(s => s.id === mySubscriberId);
      if (byId) return byId;
    }
    const email = (authUser?.email || '').toLowerCase().trim();
    return email ? subscribers.find(s => (s.email || '').toLowerCase().trim() === email) : undefined;
  };

  // ── Direct staff check (for non-admin staff whose staffMembers won't be loaded) ──
  const [isStaffMember, setIsStaffMember] = useState<boolean | null>(null);
  const staffCheckDoneRef = useRef(false);
  useEffect(() => {
    if (!remoteReady || staffCheckDoneRef.current) return;
    const subscriber = findMine();
    if (subscriber) { setIsStaffMember(false); staffCheckDoneRef.current = true; return; }
    if (!authUser?.uid) { setIsStaffMember(false); staffCheckDoneRef.current = true; return; }
    staffCheckDoneRef.current = true;
    mysqlClient.checkIsStaff().then((r) => {
      setIsStaffMember(r.isStaff);
    }).catch(() => setIsStaffMember(false));
    // Guarded by staffCheckDoneRef so the staff probe runs once. authUser's uid
    // and email are read to decide whether to probe at all; listing them would
    // re-run this on every token refresh, and the ref would simply swallow it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteReady, subscribers]);

  /* tabs */
  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const [learningSection, setLearningSection] = useState<LearningSection>('courses');
  const [accountSection, setAccountSection] = useState<AccountSection>('payments');
  const [realtimeNotice, setRealtimeNotice] = useState('');



  // Deep-link portal sections: ?tab=account&section=payments (used by PaymentSuccess, emails, etc.)
  const [dashSearchParams] = useSearchParams();
  useEffect(() => {
    const t = dashSearchParams.get('tab');
    const s = dashSearchParams.get('section');
    if (t && ['overview', 'learning', 'consultations', 'community', 'account'].includes(t)) setActiveTab(t as Tab);
    if (s && ['payments', 'notifications', 'loyalty', 'referral', 'support', 'settings'].includes(s)) {
      setActiveTab('account');
      setAccountSection(s as AccountSection);
    }
    // Mount-only: reads ?tab=/?section= to pick the landing tab. Depending on
    // dashSearchParams would re-apply the original URL every time the query
    // string changed and fight the user's own tab clicks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Refresh subscriber data when switching to courses tab (picks up newly-granted enrollments)
  useEffect(() => {
    if (activeTab === 'learning' && learningSection === 'courses' && authUser) {
      refreshMySubscriber();
    }
    // Fires on arriving at the courses view, to pick up newly-granted
    // enrollments. refreshMySubscriber is rebuilt by the context each render and
    // authUser on each token refresh — listing either would re-fetch the
    // subscriber repeatedly for as long as the tab stays open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, learningSection]);

  /* video player */
  const [playerCourseId, setPlayerCourseId] = useState<string | null>(null);
  // ?play=<courseId>: straight into the course's player. /success sends a card
  // buyer here once the order reads paid — they used to land on the payments
  // list and had to find the course themselves. The grant can reach this page a
  // moment after the order, so the record is fetched once more when the course
  // is not in it yet.
  const playRequested = useRef(dashSearchParams.get('play'));
  const playRefreshed = useRef(false);
  useEffect(() => {
    const courseId = playRequested.current;
    if (!courseId) return;
    const mine = findMine();
    if (!mine) return;
    setActiveTab('learning');
    setLearningSection('courses');
    if (mine.enrolledCourseIds.includes(courseId)) {
      setPlayerCourseId(courseId);
      playRequested.current = null;
    } else if (!playRefreshed.current) {
      playRefreshed.current = true;
      refreshMySubscriber();
    }
    // findMine and refreshMySubscriber are rebuilt every render; the record
    // arriving (subscribers, mySubscriberId) is what this waits on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscribers, mySubscriberId]);

  /* referral */
  const [referralCode, setReferralCode] = useState<string | null>(null);
  const [referralStats, setReferralStats] = useState<{ uses: number; earnings: number } | null>(null);
  const [referralCopied, setReferralCopied] = useState(false);
  useEffect(() => {
    if (!authUser?.uid) return;
    // only for non-admin subscribers
    const sub = findMine();
    if (!sub) return;
    mysqlClient.getMyReferralCode().then(r => {
      setReferralCode(r.code);
      setReferralStats({ uses: r.uses, earnings: r.earnings });
    }).catch(() => {});
    // One referral-code fetch per signed-in customer, once their record is
    // known. Keyed on the uid alone it ran before the record had loaded on a
    // direct visit to /my-account, found nothing, and never ran again — the
    // referral tab stayed empty. subscribers itself is not a dependency: every
    // list refresh would re-request the code.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.uid, mySubscriberId]);

  /* certificate modal — certCode/completedAt come from the real course_completions
     row (LMS-03), never a client-side "all lectures watched" guess */
  const [certModal, setCertModal] = useState<{ courseId: string; certCode: string; completedAt: string } | null>(null);

  /* real, server-issued course completions (LMS-03) — reloaded whenever the
     certificates tab is opened, so a completion earned moments earlier
     (finishing the last lecture, passing the quiz) shows up without a full
     page reload */
  const [completions, setCompletions] = useState<CompletionRow[]>([]);
  const [completionsFailed, setCompletionsFailed] = useState(false);
  const completionOf = (code: string) => completions.find(row => row.certificate_code === code);
  useEffect(() => {
    if (!authUser?.uid || !(activeTab === 'learning' && learningSection === 'certificates')) return;
    mysqlClient.getMyCompletions()
      .then(rows => { setCompletions(rows as unknown as CompletionRow[]); setCompletionsFailed(false); })
      .catch(() => setCompletionsFailed(true));
  }, [authUser?.uid, activeTab, learningSection]);

  /* payment proof upload */
  const [showProofForm, setShowProofForm] = useState(false);
  const [proofAmount, setProofAmount] = useState('');
  const [proofCurrency, setProofCurrency] = useState<'EGP' | 'SAR' | 'USD'>('EGP');
  // Which channels exist is the admin's setting, read by the tab that renders
  // the picker; this only carries the customer's pick. It was a fixed union
  // that had to be kept in step with a second hardcoded list on /checkout, and
  // was not.
  const [proofMethod, setProofMethod] = useState('');
  const [proofCourseId, setProofCourseId] = useState('');
  const [proofNote, setProofNote] = useState('');
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [proofImageName, setProofImageName] = useState('');
  const [proofSubmitting, setProofSubmitting] = useState(false);
  const [proofSuccess, setProofSuccess] = useState(false);
  const [proofError, setProofError] = useState('');
  const [myProofs, setMyProofs] = useState<PaymentProof[]>([]);
  const [proofsLoaded, setProofsLoaded] = useState(false);

  /* installment payment modal */
  const [installModal, setInstallModal] = useState<InstallmentModalState | null>(null);
  const [installAmount, setInstallAmount] = useState('');
  const [installIframeUrl, setInstallIframeUrl] = useState('');
  const [installError, setInstallError] = useState('');

  /* profile editing */
  const [editingName, setEditingName] = useState(false);
  const [newName, setNewName] = useState('');
  const [nameSaving, setNameSaving] = useState(false);
  const [nameMsg, setNameMsg] = useState('');

  /* English name for certificate */
  const [newNameEn, setNewNameEn] = useState('');
  const [nameEnMsg, setNameEnMsg] = useState('');

  /* password change */
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState('');
  const [showPw, setShowPw] = useState(false);

  /* quiz taking state */
  const [quizModal, setQuizModal] = useState<{ courseId: string; quizId: string } | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<number[]>([]);
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [quizScore, setQuizScore] = useState(0);

  useEffect(() => {
    if (authUser) {
      setNewName(authUser.displayName || '');
    }
  }, [authUser]);

  // Keep nameEn in sync when subscriber loads
  useEffect(() => {
    const sub = findMine();
    if (sub?.nameEn) setNewNameEn(sub.nameEn);
  // Deliberately keyed on subscribers alone: this seeds the English-name field
  // when the subscriber record arrives. authUser is only read to find the row,
  // and re-running on every token refresh would overwrite what the user has
  // typed into that field.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscribers]);

  // ── Heartbeat: report online presence ────────────────────────────────────
  //
  // This was the busiest endpoint on the server — 3,970 calls in a day, more
  // than three times the health check — because it fired every 30 seconds for
  // every signed-in tab whether or not anyone was looking at it. Each call
  // writes presence and updates the session's address on the users row, so a
  // dashboard left open in a background tab wrote to the database 2,880 times
  // a day to report that nobody was there.
  //
  // The interval now matches what "online" means: listOnlineUsers counts
  // anyone seen in the last two minutes, so a beat a minute still leaves a
  // spare if one request is dropped.
  useVisibleInterval(
    () => { void mysqlClient.heartbeat(authUser?.displayName || authUser?.email || '', activeTab, playerCourseId).catch(() => {}); },
    60_000,
    !!authUser,
  );

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  // The server's own answer first, the email only as a fallback.
  //
  // This used to match on the email alone, and 19 customer accounts on
  // production have none: everyone who signed up through WhatsApp, and anyone
  // who left the optional email blank. For them `subscriber` was undefined and
  // the whole page fell through to «لم تنضم بعد إلى أي كورس» — no courses, no
  // certificates, no payments, no quizzes, no consultations — while they were
  // paid up the entire time. mySubscriberId is resolved server-side for exactly
  // this reason, and Checkout, CourseDetails and the video player have all been
  // using it; this screen was the one left behind.
  const myEmail = (authUser?.email || '').toLowerCase().trim();
  const subscriber = subscribers.find(s => s.id === mySubscriberId)
    ?? (myEmail
      ? subscribers.find(s => (s.email || '').toLowerCase().trim() === myEmail)
      : undefined);

  /* ── Loading ── */
  if (authUser === undefined || !remoteReady) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-primary-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  /* ── Not logged in ── */
  if (!authUser) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-6 text-center p-8">
        <div className="w-20 h-20 bg-gray-100 rounded-full flex items-center justify-center">
          <User size={40} className="text-gray-400" />
        </div>
        <h2 className="text-2xl font-bold text-gray-800">يرجى تسجيل الدخول أولاً</h2>
        <Link to="/auth?redirect=%2Fmy-account" className="bg-primary-600 hover:bg-primary-700 text-white px-8 py-3 rounded-xl font-bold transition">
          تسجيل الدخول
        </Link>
      </div>
    );
  }

  const displayName = authUser.displayName || authUser.email?.split('@')[0] || 'مستخدم';
  const avatarBg = pickColor(authUser.email || '');
  const adminUrl = adminDashboardUrl();

  // If the user is authenticated but has no subscriber record, their account was deleted
  // from the CRM. Show a clear message.
  // Exception: if they are a staff member, redirect them to the admin dashboard.
  // Wait for mySubscriberLoaded before concluding subscriber is missing (prevents race condition).
  // Admin users: mySubscriberLoaded is never set (admin loader is skipped), so bypass the wait.
  if (remoteReady && !subscriber && !mySubscriberLoaded && !isAdmin) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-primary-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }
  if (remoteReady && (mySubscriberLoaded || isAdmin) && !subscriber) {
    // Wait until the async MySQL staff check resolves
    if (isStaffMember === null && !isAdmin) {
      return (
        <div className="min-h-screen flex items-center justify-center">
          <div className="w-10 h-10 border-4 border-primary-600 border-t-transparent rounded-full animate-spin"></div>
        </div>
      );
    }    if (isStaffMember && !isAdmin) {
      // Staff member — send them to the admin panel
      return (
        <div className="min-h-screen flex flex-col items-center justify-center gap-6 text-center p-8" dir="rtl">
          <div className="w-20 h-20 bg-primary-100 rounded-full flex items-center justify-center">
            <span className="text-4xl">🛡️</span>
          </div>
          <h2 className="text-2xl font-bold text-gray-800">أهلاً {authUser.displayName || authUser.email?.split('@')[0]}</h2>
          <p className="text-gray-500 max-w-sm">حسابك كموظف — اللوحة الإدارية هي مكانك!</p>
          <button
            onClick={() => { window.location.href = adminUrl; }}
            className="bg-primary-600 hover:bg-primary-700 text-white px-8 py-3 rounded-xl font-bold transition"
          >انتقل للوحة الإدارية</button>
          <button
            onClick={() => { logout(); navigate('/'); }}
            className="text-sm text-gray-400 hover:text-gray-600 underline"
          >تسجيل الخروج</button>
        </div>
      );
    }
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-6 text-center p-8" dir="rtl">
        <div className="w-20 h-20 bg-primary-100 rounded-full flex items-center justify-center">
          <span className="text-4xl">🎓</span>
        </div>
        <h2 className="text-2xl font-bold text-gray-800">مرحباً بك في معهد الدراسات النفسية!</h2>
        <p className="text-gray-600 max-w-sm">
          لم تنضم بعد إلى أي كورس.<br />
          تواصل معنا لتسجيلك وبدء رحلتك في علم النفس.
        </p>
        <p className="text-xs text-gray-400">{authUser.email}</p>
        <a
          href={`https://wa.me/${instituteWhatsApp(content)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="bg-green-600 hover:bg-green-700 text-white px-8 py-3 rounded-xl font-bold transition flex items-center gap-2"
        >
          <span>💬</span> تواصل معنا على واتساب
        </a>
        {/* Link, not <a href>: a raw anchor leaves the router and reloads the
            whole app to reach a page this build already has. */}
        <Link
          to="/courses"
          className="bg-primary-600 hover:bg-primary-700 text-white px-8 py-3 rounded-xl font-bold transition"
        >
          استعرض كورساتنا
        </Link>
        <button
          onClick={() => { logout(); navigate('/'); }}
          className="text-sm text-gray-400 hover:text-gray-600 underline"
        >
          تسجيل الخروج
        </button>
      </div>
    );
  }

  if (!subscriber) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-primary-600 border-t-transparent rounded-full animate-spin"></div>
      </div>
    );
  }

  const enrolledCourses = subscriber
    ? courses.filter(c => subscriber.enrolledCourseIds.includes(String(c.id)))
    : [];

  // /api/me/consultations already returns only this customer's, so there is
  // nothing left to filter here.
  //
  // This filtered on c.clientEmail, which that route has never sent — and does
  // not need to, having scoped by the caller server-side. `undefined ===
  // "a@b.com"` is false for every row, so the list was always empty: the tab
  // said «لا توجد استشارات مسجلة», and the sidebar stat, the overview card and
  // the tab badge all read zero, for customers with confirmed bookings. The tab
  // component itself was fixed earlier; the data was being thrown away one
  // level above it.
  const userConsultations = consultations;

  // What is owed per course or track, from the server's one rule. This summed
  // pound payments only (pending and refunded included) against a price found
  // on the first cash payment — a riyal client had paid nothing, a track had no
  // row, and the price the desk agreed never showed.
  const balances = subscriber?.balances ?? [];
  const coursePayMap = balancesByCourse(balances, bundles);

  /* ── handlers ── */
  const handleSaveName = async () => {
    if (!newName.trim()) return;
    setNameSaving(true);
    try {
      await mysqlAuth.updateProfile(newName.trim());
      setNameMsg('تم تحديث الاسم بنجاح ✓');
      setEditingName(false);
    } catch {
      setNameMsg('فشل التحديث، حاول مرة أخرى');
    }
    setNameSaving(false);
    setTimeout(() => setNameMsg(''), 3000);
  };

  const handleSaveNameEn = async () => {
    const value = newNameEn.trim();
    if (!value) return;
    try {
      await mysqlAuth.updateProfile(undefined, value);
      await refreshMySubscriber();
      setNameEnMsg('Saved ✓');
    } catch {
      setNameEnMsg('Save failed — try again');
    }
    setTimeout(() => setNameEnMsg(''), 3000);
  };

  const handleInstallPay = () => {
    const amt = Number(installAmount);
    if (!amt || amt <= 0 || !installModal || !subscriber) return;
    const msg = encodeURIComponent(
      `مرحباً، أرغب في دفع قسط بمبلغ ${amt.toLocaleString('ar-EG-u-nu-latn')} ${moneySuffix(installModal.currency)}\n` +
      `الكورس: ${installModal.courseTitle}\n` +
      `الاسم: ${subscriber.name || ''}\n` +
      `البريد الإلكتروني: ${subscriber.email || ''}`
    );
    window.open(`https://wa.me/${instituteWhatsApp(content)}?text=${msg}`, '_blank', 'noopener,noreferrer');
    setInstallIframeUrl('whatsapp_sent');
  };

  const handleChangePassword = async () => {
    if (pwNew.length < 8) { setPwMsg('كلمة المرور لازم تكون 8 حروف على الأقل'); return; }
    if (pwNew !== pwConfirm) { setPwMsg('كلمتا المرور غير متطابقتين'); return; }
    setPwSaving(true);
    try {
      await mysqlAuth.updatePassword(pwCurrent, pwNew);
      setPwMsg('تم تغيير كلمة المرور بنجاح ✓');
      setPwCurrent(''); setPwNew(''); setPwConfirm('');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Current password incorrect')) {
        setPwMsg('كلمة المرور الحالية غير صحيحة');
      } else {
        setPwMsg('فشل تغيير كلمة المرور، حاول مرة أخرى');
      }
    }
    setPwSaving(false);
    setTimeout(() => setPwMsg(''), 4000);
  };

  const loadMyProofs = () => {
    mysqlClient.getMyPaymentProofs().then(rows => {
      setMyProofs(rows as unknown as PaymentProof[]);
      setProofsLoaded(true);
    }).catch(() => setProofsLoaded(true));
  };

  const handleProofImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProofImageName(file.name);
    try { setProofImage(await compressImage(file, 'receipt')); setProofError(''); }
    catch { setProofError('تعذّر قراءة الصورة — جرّب صورة تانية'); }
  };

  const handleSubmitProof = async () => {
    if (!proofAmount || parseFloat(proofAmount) <= 0) { setProofError('أدخل المبلغ المدفوع'); return; }
    setProofSubmitting(true);
    setProofError('');
    try {
      const orders = await mysqlClient.getMyOrders();
      const pendingOrder = orders.find(order =>
        ['PENDING', 'PAYMENT_PENDING', 'AWAITING_PAYMENT'].includes(String(order.status).toUpperCase()) &&
        (!proofCourseId || String(order.item_id) === String(proofCourseId)) &&
        Number(order.amount) === Number(proofAmount) &&
        String(order.currency).toUpperCase() === proofCurrency
      );
      if (!pendingOrder) throw new Error('لا يوجد طلب معلّق مطابق. ابدأ الطلب من صفحة الكورس أولاً.');
      const intent = await mysqlClient.createPaymentIntent({
        order_id: pendingOrder.id,
        provider: 'manual',
        idempotency_key: `dashboard:${pendingOrder.id}`,
      });
      await mysqlClient.submitPaymentProof({
        order_id: pendingOrder.id,
        payment_intent_id: intent.id,
        payment_method: proofMethod,
        proof_image: proofImage,
        note: proofNote || undefined,
      });
      setProofSuccess(true);
      setShowProofForm(false);
      setProofAmount(''); setProofNote(''); setProofImage(null); setProofImageName(''); setProofCourseId('');
      loadMyProofs();
      setTimeout(() => setProofSuccess(false), 5000);
    } catch (err: unknown) {
      setProofError(err instanceof Error ? err.message : 'حدث خطأ، حاول مرة أخرى');
    } finally { setProofSubmitting(false); }
  };

  /* ── Tabs ── */
  const unreadNotifications = notifications.filter(n => n.active && !dismissedNotifIds.includes(n.id));
  const approvedPosts = communityPosts.filter(p => !p.status || p.status === 'approved');
  const myQuizCount = enrolledCourses.filter(c => courseQuizzes.some(q => q.courseId === String(c.id))).length;
  const upcomingLives = liveStreams.filter(ls => {
    if (ls.status === 'ended') return false;
    if (ls.visibility === 'all_subscribers' && subscriber) return true;
    if (ls.visibility === 'community_and_subscribers' && subscriber) return true;
    // COMMUNITY_ALL means every member of the community, and the endpoint
    // already refuses anyone who is not a subscriber. Missing from this list, a
    // stream published that way was fetched and then dropped by the page, so it
    // was invisible to every single customer.
    if (ls.visibility === 'community_all' && subscriber) return true;
    if (ls.visibility === 'course_subscribers' && subscriber) {
      return ls.targetCourseIds.some(id => subscriber.enrolledCourseIds.includes(id));
    }
    return false;
  });
  /* ── Installment due alerts (for Bell count + Notifications tab) ── */
  const installmentAlerts = (() => {
    if (!subscriber?.installmentPlans?.length) return [];
    // Both were the UTC day, which decides whether the bell shows an
    // instalment as overdue — so for the first two or three hours of
    // every Cairo day it was still reporting yesterday.
    const todayStr = cairoDateOnly();
    const next7 = cairoDateOnly(Date.now() + 7 * 86400000);
    return subscriber.installmentPlans.flatMap(plan =>
      plan.entries
        .filter(e => !e.paidAt && e.dueDate <= next7)
        .map(e => ({
          planId: plan.id,
          entryId: e.id,
          courseTitle: plan.courseTitle || 'قسط عام',
          amount: e.amount,
          currency: plan.currency,
          dueDate: e.dueDate,
          isOverdue: e.dueDate < todayStr,
          daysOverdue: e.dueDate < todayStr ? Math.floor((Date.now() - new Date(e.dueDate).getTime()) / 86400000) : 0,
          daysLeft: e.dueDate >= todayStr ? Math.ceil((new Date(e.dueDate).getTime() - Date.now()) / 86400000) : 0,
        }))
    ).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  })();

  const tabs: { id: Tab; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: 'overview',      label: 'الرئيسية',   icon: <Sparkles size={15} /> },
    { id: 'learning',      label: 'كورساتي',    icon: <BookOpen size={15} />,      count: enrolledCourses.length || undefined },
    { id: 'consultations', label: 'استشاراتي',  icon: <MessageSquare size={15} />, count: userConsultations.length || undefined },
    { id: 'community',     label: 'المجتمع',    icon: <Users size={15} />,          count: approvedPosts.length || undefined },
    { id: 'account',       label: 'حسابي',      icon: <User size={15} />,           count: (unreadNotifications.length + installmentAlerts.length) || undefined },
  ];


  return (
    <>
      {/* Full-screen video player */}
      {playerCourseId && (
        <React.Suspense fallback={<div className="fixed inset-0 z-[100] bg-black flex items-center justify-center text-white" dir="rtl">جاري تحميل مشغل الفيديو...</div>}>
          <VideoPlayer courseId={playerCourseId} onClose={() => setPlayerCourseId(null)} />
        </React.Suspense>
      )}

      <div className="min-h-screen bg-gray-50" dir="rtl">

        {realtimeNotice && (
          <div className="flex items-start gap-3 bg-emerald-600 px-4 py-3 text-white">
            <Bell size={18} className="mt-0.5 flex-shrink-0" />
            <div className="min-w-0 flex-1 text-sm font-medium">{realtimeNotice}</div>
            <button
              type="button"
              onClick={() => setRealtimeNotice('')}
              className="rounded-lg bg-white/10 px-2 py-1 text-xs font-bold hover:bg-white/20"
            >
              إغلاق
            </button>
          </div>
        )}

        {/* Notification banner */}
        {notifications
          .filter(n => n.active && !dismissedNotifIds.includes(n.id))
          .slice(0, 1)
          .map(n => {
            const bg = n.type === 'offer' ? 'bg-orange-500' : n.type === 'update' ? 'bg-blue-600' : 'bg-primary-600';
            return (
              <div key={n.id} className={`${bg} text-white px-4 py-3 flex items-start gap-3`}>
                <Bell size={18} className="flex-shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <span className="font-bold text-sm">{n.title}</span>
                  {n.body && <span className="text-white/90 text-sm mr-2">{n.body}</span>}
                </div>
                <button
                  onClick={() => { void markBroadcastNotificationRead(n.id); }}
                  className="flex-shrink-0 text-white/80 hover:text-white transition text-xl leading-none"
                >&times;</button>
              </div>
            );
          })}

        {/* ── Sidebar + content layout ── */}
        <div className="flex">

          {/* ── Right sidebar ── */}
          <aside className="w-64 bg-white border-l border-gray-100 flex-shrink-0 hidden md:flex flex-col h-screen sticky top-0 shadow-sm overflow-hidden">

            {/* Profile section */}
            <div className="p-5 border-b border-gray-100 flex-shrink-0">
              <div className="flex flex-col items-center text-center gap-2 mb-4">

                {/* Avatar */}
                <div className={`mt-1 flex h-20 w-20 items-center justify-center rounded-full border-4 border-gray-100 text-2xl font-extrabold text-white ${avatarBg}`}>
                  {displayName.charAt(0).toUpperCase()}
                </div>

                {/* Name editing */}
                {editingName ? (
                  <div className="flex items-center gap-1.5 w-full">
                    <input
                      value={newName}
                      onChange={e => setNewName(e.target.value)}
                      className="border border-gray-200 rounded-lg px-2 py-1 text-gray-800 text-sm font-bold flex-1 min-w-0 focus:outline-none focus:ring-2 focus:ring-primary-300"
                      autoFocus
                    />
                    <button onClick={handleSaveName} disabled={nameSaving} className="bg-green-500 hover:bg-green-600 p-1 rounded-lg text-white transition flex-shrink-0">
                      <Save size={12} />
                    </button>
                    <button onClick={() => setEditingName(false)} className="bg-gray-100 hover:bg-gray-200 p-1 rounded-lg transition flex-shrink-0">
                      <X size={12} />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <h1 className="text-gray-800 font-extrabold text-base leading-snug">{displayName}</h1>
                    <button onClick={() => { setEditingName(true); setNewName(displayName); }} className="text-gray-300 hover:text-gray-500 transition" title="تعديل الاسم">
                      <Edit3 size={12} />
                    </button>
                  </div>
                )}

                {nameMsg && <p className="text-green-600 text-xs">{nameMsg}</p>}
                <p className="text-gray-400 text-xs">{authUser.email}</p>
              </div>

              {/* Stats mini grid */}
              <div className="grid grid-cols-2 gap-2">
                {[
                  { label: 'كورساتي',  val: enrolledCourses.length,     icon: <BookOpen size={12} />,      color: 'bg-sky-50 text-sky-600' },
                  { label: 'استشارات', val: userConsultations.length,   icon: <MessageSquare size={12} />, color: 'bg-violet-50 text-violet-600' },
                  { label: 'شهادات',   val: (subscriber?.extraCertificateRequests?.filter(r => isCertificateEarned(r.status)).length || 0) + completions.length, icon: <Award size={12} />, color: 'bg-amber-50 text-amber-600' },
                  { label: 'إشعارات', val: unreadNotifications.length,  icon: <Bell size={12} />,          color: 'bg-rose-50 text-rose-600' },
                ].map((s, i) => (
                  <div key={i} className="bg-gray-50 rounded-xl p-2.5 flex items-center gap-2">
                    <span className={`p-1.5 rounded-lg ${s.color}`}>{s.icon}</span>
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-gray-800 leading-none">{s.val}</p>
                      <p className="text-[10px] text-gray-400 mt-0.5">{s.label}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Vertical tab navigation */}
            <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
              {tabs.map(t => (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={[
                    'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition',
                    activeTab === t.id
                      ? 'bg-primary-50 text-primary-700 font-bold'
                      : 'text-gray-500 hover:bg-gray-50 hover:text-gray-800',
                  ].join(' ')}
                >
                  <span className={`flex-shrink-0 ${activeTab === t.id ? 'text-primary-600' : 'text-gray-400'}`}>{t.icon}</span>
                  <span className="flex-1 text-right">{t.label}</span>
                  {t.count !== undefined && t.count > 0 && (
                    <span className={`text-xs px-2 py-0.5 rounded-full font-bold flex-shrink-0 ${activeTab === t.id ? 'bg-primary-100 text-primary-700' : 'bg-gray-100 text-gray-500'}`}>
                      {t.count}
                    </span>
                  )}
                </button>
              ))}
            </nav>

            {/* Logout */}
            <div className="p-4 border-t border-gray-100 flex-shrink-0">
              <button
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 text-red-500 hover:bg-red-50 border border-red-200 px-4 py-2.5 rounded-xl text-sm font-bold transition"
              >
                <LogOut size={14} /> تسجيل الخروج
              </button>
            </div>
          </aside>

          {/* ── Main content ── */}
          <main className="flex-1 min-w-0 bg-slate-50 pb-20 md:pb-0">
            <div className="px-4 py-5 md:px-7 md:py-7">

          {/* ════ OVERVIEW ════ */}
          {activeTab === 'overview' && (() => {
            const { EGP: totalPaidEGP, SAR: totalPaidSAR, USD: totalPaidUSD } = paidTotals(subscriber?.paymentHistory);
            const earnedCertsCount = (subscriber?.extraCertificateRequests?.filter(r => isCertificateEarned(r.status)).length || 0)
              + completions.length;
            return (
              <div className="space-y-6">

                {/* «خطوتك الجاية» first: the next session, what is owed, the certificate, the next lecture */}
                <StudentNextStepCard
                  subscriberId={subscriber?.id}
                  balances={balances}
                  certificateRequests={subscriber?.extraCertificateRequests || []}
                  enrolledCourses={enrolledCourses}
                  lectureProgress={subscriber?.lectureProgress || {}}
                  getCourseLectures={(id) => getCourseLectures(String(id))}
                  onPay={setInstallModal}
                  onResume={(cid) => { setActiveTab('learning'); setLearningSection('courses'); setPlayerCourseId(cid); }}
                  onCertificates={() => { setActiveTab('learning'); setLearningSection('certificates'); }}
                />

                {/* Welcome + summary cards */}
                <div className="bg-white rounded-2xl border border-gray-100 p-5 glass-card-premium shadow-xl shadow-gray-200/50 hover:shadow-2xl hover:shadow-primary-500/20 transition-all duration-300 hover:-translate-y-2 border-white/50 backdrop-blur-xl bg-white/70">
                  <h2 className="text-lg font-extrabold text-gray-800 mb-1">أهلاً، {displayName} 👋</h2>
                  <p className="text-gray-400 text-sm mb-5">هذه نظرة شاملة على حسابك ونشاطك</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      { label: 'كورس مشترك',  val: enrolledCourses.length,      icon: <BookOpen size={18} />,      color: 'bg-sky-50 text-sky-600',     onClick: () => { setActiveTab('learning'); setLearningSection('courses'); } },
                      { label: 'استشارة',     val: userConsultations.length,    icon: <MessageSquare size={18} />, color: 'bg-violet-50 text-violet-600', onClick: () => setActiveTab('consultations') },
                      { label: 'شهادة',        val: earnedCertsCount,            icon: <Award size={18} />,         color: 'bg-amber-50 text-amber-600',  onClick: () => { setActiveTab('learning'); setLearningSection('certificates'); } },
                      { label: 'دفعة مسجلة',  val: subscriber?.paymentHistory?.length ?? 0, icon: <CreditCard size={18} />, color: 'bg-green-50 text-green-600', onClick: () => { setActiveTab('account'); setAccountSection('payments'); } },
                    ].map((s, i) => (
                      <button key={i} onClick={s.onClick}
                        className="flex flex-col items-center gap-1.5 p-4 rounded-2xl border border-gray-100 hover:shadow-md hover:border-gray-200 transition text-center">
                        <span className={`p-2.5 rounded-xl ${s.color}`}>{s.icon}</span>
                        <p className="text-2xl font-extrabold text-gray-800">{s.val}</p>
                        <p className="text-xs text-gray-400">{s.label}</p>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Engagement hero — continue learning + progress + certificate */}
                <StudentEngagementHero
                  enrolledCourses={enrolledCourses}
                  lectureProgress={subscriber?.lectureProgress || {}}
                  getCourseLectures={(id) => getCourseLectures(String(id))}
                  onResume={(cid) => { setActiveTab('learning'); setLearningSection('courses'); setPlayerCourseId(cid); }}
                  onBrowse={() => navigate('/courses')}
                />

                {/* Referral CTA — surfaced on the home tab (was buried in account → referral) */}
                <button
                  onClick={() => { setActiveTab('account'); setAccountSection('referral'); }}
                  className="w-full text-right bg-gradient-to-l from-emerald-600 to-teal-600 rounded-2xl p-5 text-white shadow flex items-center justify-between gap-3 hover:from-emerald-700 hover:to-teal-700 transition">
                  <div className="flex items-center gap-3">
                    <span className="w-11 h-11 rounded-2xl bg-white/20 grid place-items-center text-2xl">🎁</span>
                    <div>
                      <p className="font-extrabold text-base">ادعُ أصدقاءك واكسب مكافآت</p>
                      <p className="text-xs text-white/80">شارك كود الدعوة — كل صديق يشترك يفيدكما معاً</p>
                    </div>
                  </div>
                  <Share2 size={20} className="shrink-0 opacity-80" />
                </button>

                {/* Total paid summary */}
                <div className="bg-gradient-to-br from-primary-600 to-primary-800 rounded-2xl p-5 text-white shadow">
                  <p className="text-sm font-bold text-white/70 mb-1">إجمالي ما دفعته</p>
                  <div className="flex flex-wrap gap-4 items-end">
                    {totalPaidEGP > 0 && <p className="text-3xl font-extrabold">{totalPaidEGP.toLocaleString('ar-EG-u-nu-latn')} <span className="text-base font-medium">ج.م</span></p>}
                    {totalPaidSAR > 0 && <p className="text-3xl font-extrabold">{totalPaidSAR.toLocaleString('ar-EG-u-nu-latn')} <span className="text-base font-medium">ر.س</span></p>}
                    {totalPaidUSD > 0 && <p className="text-3xl font-extrabold">{totalPaidUSD.toLocaleString('ar-EG-u-nu-latn')} <span className="text-base font-medium">$</span></p>}
                    {totalPaidEGP + totalPaidSAR + totalPaidUSD === 0 && <p className="text-xl font-bold text-white/60">لا توجد مدفوعات بعد</p>}
                  </div>
                  <button onClick={() => { setActiveTab('account'); setAccountSection('payments'); }} className="mt-3 inline-flex min-h-[36px] items-center text-xs text-white/70 hover:text-white underline transition">عرض سجل المدفوعات كاملاً ←</button>
                </div>

                {/* Enrolled courses quick view */}
                {enrolledCourses.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="font-extrabold text-gray-700 text-sm">كورساتي</h3>
                      <button onClick={() => { setActiveTab('learning'); setLearningSection('courses'); }} className="inline-flex min-h-[36px] items-center text-xs text-primary-600 hover:underline">عرض الكل</button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {enrolledCourses.slice(0, 6).map(course => {
                        const lecs = getCourseLectures(course.id);
                        const total = lecs.length;
                        const watched = total > 0 ? Object.entries(subscriber?.lectureProgress || {}).filter(([lid, pct]) => lecs.some(l => String(l.id) === lid) && (pct as number) >= 90).length : 0;
                        const pct = total > 0 ? Math.round((watched / total) * 100) : 100; // no lectures = fully open course
                        const hasLectures = total > 0;
                        return (
                          <button
                            key={course.id}
                            onClick={() => setPlayerCourseId(String(course.id))}
                            className="bg-white rounded-2xl overflow-hidden border border-gray-100 flex gap-3 p-3 items-center hover: hover:border-primary-200 text-right w-full group glass-card-premium shadow-xl shadow-gray-200/50 hover:shadow-2xl hover:shadow-primary-500/20 transition-all duration-300 hover:-translate-y-2 border-white/50 backdrop-blur-xl bg-white/70"
                          >
                            <div className="relative flex-shrink-0">
                              {/* A course with no image showed a broken-image box here. */}
                              {course.thumbnail
                                ? <img src={cdnImg(course.thumbnail, 120)} loading="lazy" decoding="async" alt={course.title} className="w-14 h-14 rounded-xl object-cover" />
                                : <div className="w-14 h-14 rounded-xl bg-primary-50 text-primary-500 flex items-center justify-center"><BookOpen size={22} /></div>}
                              <div className="absolute inset-0 rounded-xl bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
                                <Play size={18} className="text-white" />
                              </div>
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-bold text-gray-800 line-clamp-1 mb-1 group-hover:text-primary-600 transition">{course.title}</p>
                              {hasLectures ? (
                                <>
                                  <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden mb-1">
                                    <div className="h-full bg-primary-500 rounded-full" style={{ width: `${pct}%` }} />
                                  </div>
                                  <p className="text-[11px] text-gray-400">{watched}/{total} محاضرة • {pct}% مكتمل</p>
                                </>
                              ) : (
                                <p className="text-[11px] text-primary-500 font-medium">▶ اضغط لمشاهدة الكورس</p>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Recent payments quick view */}
                {(subscriber?.paymentHistory?.length ?? 0) > 0 && (
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="font-extrabold text-gray-700 text-sm">آخر المدفوعات</h3>
                      <button onClick={() => { setActiveTab('account'); setAccountSection('payments'); }} className="inline-flex min-h-[36px] items-center text-xs text-primary-600 hover:underline">عرض الكل</button>
                    </div>
                    <div className="bg-white rounded-2xl border border-gray-100 overflow-x-auto glass-card-premium shadow-xl shadow-gray-200/50 hover:shadow-2xl hover:shadow-primary-500/20 transition-all duration-300 hover:-translate-y-2 border-white/50 backdrop-blur-xl bg-white/70">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="bg-gray-50 border-b border-gray-100">
                            <th className="text-right px-4 py-3 font-semibold text-gray-500 text-xs">المبلغ</th>
                            <th className="text-right px-4 py-3 font-semibold text-gray-500 text-xs">طريقة الدفع</th>
                            <th className="text-right px-4 py-3 font-semibold text-gray-500 text-xs">ملاحظة</th>
                            <th className="text-right px-4 py-3 font-semibold text-gray-500 text-xs">التاريخ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(subscriber?.paymentHistory ?? []).slice(0, 5).map(p => (
                            <tr key={p.id} className="border-b border-gray-50 hover:bg-gray-50 transition">
                              <td className="px-4 py-2.5 font-bold text-primary-700">{p.amount.toLocaleString('ar-EG-u-nu-latn')} {p.currency === 'EGP' ? 'ج.م' : p.currency === 'SAR' ? 'ر.س' : '$'}</td>
                              <td className="px-4 py-2.5 text-gray-500 text-xs">{p.paymentMethod || '—'}</td>
                              <td className="px-4 py-2.5 text-gray-400 text-xs">{p.note || '—'}</td>
                              <td className="px-4 py-2.5 text-gray-400 text-xs">{p.at}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <StudentJourneyTimeline />

              </div>
            );
          })()}

          {/* ════ LEARNING SUB-NAV ════ */}
          {activeTab === 'learning' && (
            <StudentDashboardSectionNav
              items={[
                { id: 'courses' as LearningSection,      label: 'كورساتي',       icon: <BookOpen size={14} />,   count: enrolledCourses.length || 0 },
                { id: 'certificates' as LearningSection, label: 'شهاداتي',       icon: <Award size={14} /> },
                { id: 'materials' as LearningSection,    label: 'المادة العلمية', icon: <FileText size={14} /> },
                { id: 'quiz' as LearningSection,         label: 'اختباراتي',     icon: <CheckCircle size={14} />, count: myQuizCount || 0 },
                { id: 'live' as LearningSection,         label: 'البث المباشر',  icon: <Radio size={14} />,      count: upcomingLives.filter(l => l.status === 'live').length },
              ]}
              activeId={learningSection}
              onChange={setLearningSection}
            />
          )}

          {/* ════ COURSES ════ */}
          <React.Suspense fallback={<StudentTabFallback />}>
          {activeTab === 'learning' && learningSection === 'courses' && (
            <StudentCoursesTab
              enrolledCourses={enrolledCourses}
              subscriber={subscriber}
              coursePayMap={coursePayMap}
              contentWhatsapp={content['footer.whatsapp']}
              getCourseLectures={(id) => getCourseLectures(String(id))}
              onOpenPlayer={(courseId) => setPlayerCourseId(courseId)}
              onOpenCertificates={() => { setLearningSection('certificates'); }}
              setInstallModal={setInstallModal}
              setInstallAmount={setInstallAmount}
              setInstallIframeUrl={setInstallIframeUrl}
              setInstallError={setInstallError}
            />
          )}

          {/* ════ CONSULTATIONS ════ */}
          {activeTab === 'consultations' && <StudentConsultationsTab consultations={userConsultations} />}
          {/* Certificates */}
          {activeTab === 'learning' && learningSection === 'certificates' && completionsFailed && (
            <div role="alert" className="mb-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">تعذر تحميل شهاداتك الآن. أعد فتح الصفحة بعد قليل — قد تكون شهادة حصلت عليها غير ظاهرة.</div>
          )}
          {activeTab === 'learning' && learningSection === 'certificates' && subscriber && (
            <StudentCertificatesTab
              subscriber={subscriber}
              enrolledCourses={enrolledCourses}
              getCourseLectures={(id) => getCourseLectures(String(id))}
              completions={completions}
              setPlayerCourseId={setPlayerCourseId}
              setCertModal={setCertModal}
              content={content}
              refreshMySubscriber={refreshMySubscriber}
            />
          )}

          {/* Certificate modal — certNumber/issuedAt come straight from the real
              course_completions row, not a guessed client code (LMS-03) */}
          {certModal && (() => {
            const course = courses.find(c => c.id === certModal.courseId);
            if (!course || !subscriber) return null;
            const courseLectures = getCourseLectures(course.id);
            const issuedDate = new Date(certModal.completedAt).toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric', timeZone: CAIRO_TIME_ZONE });
            return (
              <CourseCertificate
                studentName={subscriber.name}
                studentNameEn={subscriber.nameEn}
                courseName={course.title}
                courseNameEn={course.titleEn}
                instructorName={course.instructor}
                lectureCount={courseLectures.length || Number(course.students)}
                hours={course.hours}
                edits={{
                  nameEn: completionOf(certModal.certCode)?.cert_name_en, courseEn: completionOf(certModal.certCode)?.cert_course_en,
                  duration: completionOf(certModal.certCode)?.cert_duration, trainer: completionOf(certModal.certCode)?.cert_trainer,
                }}
                certNumber={certModal.certCode}
                issuedAt={issuedDate}
                onClose={() => setCertModal(null)}
              />
            );
          })()}

          {/* Installment payment modal */}
          {installModal && (
    <Modal
      open
      onClose={() => { setInstallModal(null); setInstallIframeUrl(''); setInstallError(''); }}
      title="دفع قسط"
      subtitle={installModal.courseTitle}
      tone="amber"
      size="sm"
    >
                <div className="p-6 space-y-4">
                  {installIframeUrl === 'whatsapp_sent' ? (
                    <div className="text-center space-y-4 py-4">
                      <div className="text-5xl">✅</div>
                      <p className="font-bold text-gray-800">تم فتح واتساب!</p>
                      <p className="text-sm text-gray-500">سيتواصل معك فريقنا لتأكيد استلام الدفعة وتسجيلها.</p>
                    </div>
                  ) : (
                    <>
                      <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-sm">
                        <p className="text-amber-700"><strong>الباقي من المبلغ:</strong> {installModal.remaining.toLocaleString('ar-EG-u-nu-latn')} {moneySuffix(installModal.currency)}</p>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-600 mb-1">المبلغ الذي تريد دفعه ({moneySuffix(installModal.currency)})</label>
                        <input
                          type="number"
                          min={1}
                          max={installModal.remaining}
                          value={installAmount}
                          onChange={e => setInstallAmount(e.target.value)}
                          className="w-full border border-gray-300 rounded-xl px-4 py-3 text-lg font-bold focus:border-amber-400 focus:outline-none"
                          placeholder="أدخل المبلغ"
                          dir="ltr"
                        />
                        <p className="text-[11px] text-gray-400 mt-1">الحد الأقصى: {installModal.remaining.toLocaleString('ar-EG-u-nu-latn')} {moneySuffix(installModal.currency)}</p>
                      </div>
                      {installError && (
                        <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2 text-xs text-red-700">
                          {installError}
                        </div>
                      )}
                      {/* Stated unconditionally before, so it stayed on screen
                          telling customers not to try once cards were live. */}
                      {onlinePayEnabled === false && (
                        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-700 text-center">
                          الدفع الإلكتروني متوقف مؤقتاً — سيتم التواصل عبر واتساب
                        </div>
                      )}
                      <button
                        onClick={handleInstallPay}
                        disabled={!installAmount || Number(installAmount) <= 0}
                        className="w-full flex items-center justify-center gap-2 bg-green-600 hover:bg-green-700 text-white font-bold py-3.5 rounded-xl transition disabled:opacity-50"
                      >
                        <MessageSquare size={18} />
                        تواصل عبر واتساب — {Number(installAmount) > 0 ? `${Number(installAmount).toLocaleString('ar-EG-u-nu-latn')} ج.م` : '...'}
                      </button>
                    </>
                  )}
                </div>
    </Modal>
          )}

          {/* ════ ACCOUNT SUB-NAV ════ */}
          {activeTab === 'account' && (
            <StudentDashboardSectionNav
              items={[
                { id: 'payments' as AccountSection,      label: 'المدفوعات',  icon: <CreditCard size={14} /> },
                { id: 'notifications' as AccountSection, label: 'الإشعارات', icon: <Bell size={14} />, count: (unreadNotifications.length + installmentAlerts.length) },
                { id: 'loyalty' as AccountSection,       label: 'الولاء', icon: <Gift size={14} /> },
                { id: 'referral' as AccountSection,      label: 'الإحالة',   icon: <Share2 size={14} /> },
                { id: 'support' as AccountSection,       label: 'الدعم',     icon: <MessageSquare size={14} /> },
                { id: 'settings' as AccountSection,      label: 'الإعدادات', icon: <Settings size={14} /> },
              ]}
              activeId={accountSection}
              onChange={setAccountSection}
            />
          )}

          {/* ════ PAYMENTS ════ */}
          {activeTab === 'account' && accountSection === 'payments' && (
            <StudentPaymentsTab
              subscriber={subscriber}
              enrolledCourses={enrolledCourses}
              balances={balances}
              showProofForm={showProofForm}
              proofAmount={proofAmount}
              proofCurrency={proofCurrency}
              proofMethod={proofMethod}
              proofCourseId={proofCourseId}
              proofNote={proofNote}
              proofImage={proofImage}
              proofImageName={proofImageName}
              proofSubmitting={proofSubmitting}
              proofSuccess={proofSuccess}
              proofError={proofError}
              myProofs={myProofs}
              proofsLoaded={proofsLoaded}
              setShowProofForm={setShowProofForm}
              setProofAmount={setProofAmount}
              setProofCurrency={setProofCurrency}
              setProofMethod={setProofMethod}
              setProofCourseId={setProofCourseId}
              setProofNote={setProofNote}
              setInstallModal={setInstallModal}
              setInstallAmount={setInstallAmount}
              setInstallIframeUrl={setInstallIframeUrl}
              setInstallError={setInstallError}
              onOpenCourses={() => { setActiveTab('learning'); setLearningSection('courses'); }}
              loadMyProofs={loadMyProofs}
              handleProofImageChange={handleProofImageChange}
              handleSubmitProof={handleSubmitProof}
            />
          )}

          {/* ════ MATERIALS ════ */}
          {activeTab === 'learning' && learningSection === 'materials' && (
            <StudentMaterialsTab subscriber={subscriber} enrolledCourses={enrolledCourses} />
          )}

          {/* ════ QUIZ TAB ════ */}
          {activeTab === 'learning' && learningSection === 'quiz' && (
            <StudentQuizTab
              subscriber={subscriber}
              enrolledCourses={enrolledCourses}
              courseQuizzes={courseQuizzes}
              quizAttempts={quizAttempts}
              quizModal={quizModal}
              quizAnswers={quizAnswers}
              quizSubmitted={quizSubmitted}
              quizScore={quizScore}
              setQuizModal={setQuizModal}
              setQuizAnswers={setQuizAnswers}
              setQuizSubmitted={setQuizSubmitted}
              setQuizScore={setQuizScore}
              submitQuizAttempt={submitQuizAttempt}
            />
          )}

          {/* ════ LIVE STREAMS TAB ════ */}
          {activeTab === 'learning' && learningSection === 'live' && (
            <StudentLiveStreamsTab upcomingLives={upcomingLives} />
          )}

          {/* ════ NOTIFICATIONS ════ */}
          {activeTab === 'account' && accountSection === 'notifications' && (
            <StudentNotificationsTab
              notifications={notifications}
              unreadNotifications={unreadNotifications}
              dismissedNotifIds={dismissedNotifIds}
              installmentAlerts={installmentAlerts}
              onMarkAllRead={() => { void markAllBroadcastNotificationsRead(); }}
              onDismissNotification={(id) => { void markBroadcastNotificationRead(id); }}
              onOpenPayments={() => {
                setActiveTab('account');
                setAccountSection('payments');
              }}
            />
          )}
          {activeTab === 'account' && accountSection === 'loyalty' && (
            <StudentLoyaltyTab />
          )}

          {/* ════ COMMUNITY ════ */}
          {activeTab === 'community' && (
            <StudentCommunityTab approvedPosts={approvedPosts} />
          )}


          {/* ════ REFERRAL ════ */}
          {activeTab === 'account' && accountSection === 'referral' && (
            <StudentReferralTab
              referralCode={referralCode}
              referralStats={referralStats}
              referralCopied={referralCopied}
              onCopied={() => {
                setReferralCopied(true);
                setTimeout(() => setReferralCopied(false), 2000);
              }}
            />
          )}
          {/* ════ SUPPORT TICKETS ════ */}
          {activeTab === 'account' && accountSection === 'support' && <StudentSupportTab />}

          {/* ════ SETTINGS ════ */}
          {activeTab === 'account' && accountSection === 'settings' && (
            <StudentSettingsTab
              displayName={displayName}
              avatarBg={avatarBg}
              editingName={editingName}
              newName={newName}
              setEditingName={setEditingName}
              setNewName={setNewName}
              onSaveName={handleSaveName}
              nameSaving={nameSaving}
              nameMsg={nameMsg}
              newNameEn={newNameEn}
              setNewNameEn={setNewNameEn}
              onSaveNameEn={handleSaveNameEn}
              nameEnMsg={nameEnMsg}
              authUser={authUser}
              subscriber={subscriber}
              showPw={showPw}
              setShowPw={setShowPw}
              pwCurrent={pwCurrent}
              setPwCurrent={setPwCurrent}
              pwNew={pwNew}
              setPwNew={setPwNew}
              pwConfirm={pwConfirm}
              setPwConfirm={setPwConfirm}
              pwMsg={pwMsg}
              pwSaving={pwSaving}
              onChangePassword={handleChangePassword}
              onLogout={handleLogout}
            />
          )}
          </React.Suspense>

            </div>
          </main>
        </div>

        {/* Mobile bottom tab bar */}
        <div data-sticky-cta="md" className="md:hidden fixed bottom-0 inset-x-0 bg-white border-t border-gray-100 flex z-50 shadow-md">
          {tabs.map(t => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={[
                'flex-1 flex flex-col items-center justify-center gap-0.5 py-2.5 text-xs font-medium transition min-w-[48px]',
                activeTab === t.id ? 'text-primary-600' : 'text-gray-400',
              ].join(' ')}
            >
              {t.icon}
              <span className="text-[10px] leading-tight">{t.label}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
};

export default UserDashboard;
