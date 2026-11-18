import React, { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useSiteData } from '../context/SiteDataContext';
import { useAuth } from '../context/AuthContext';

/** Session Timeout Warning — shows banner 5 min before JWT expiry */
export const SessionTimeoutWarner: React.FC = () => {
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
export const SessionEndedNotice: React.FC = () => {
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
