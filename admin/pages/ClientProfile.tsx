import React, { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { Info, ArrowRight, Loader } from 'lucide-react';
import { mysqlAdmin } from '../lib/mysqlapi';
import { CRM_CHANGED_EVENT } from '../lib/crmChanged';
import { LeadItem, SubscriberItem } from '../types';
import { useGoBack } from '../lib/useGoBack';

const UnifiedClientPage = React.lazy(() => import('./UnifiedClientPage'));

const UnifiedClientFallback = () => (
  <div className="min-h-screen flex items-center justify-center" dir="rtl">
    <div className="text-center text-gray-400">
      <Loader size={36} className="animate-spin mx-auto mb-3 text-indigo-400" />
      <p>جاري تحميل ملف العميل...</p>
    </div>
  </div>
);

const UnifiedClientView: React.FC<{ subscriber?: SubscriberItem; lead?: LeadItem }> = (props) => (
  <React.Suspense fallback={<UnifiedClientFallback />}>
    <UnifiedClientPage {...props} />
  </React.Suspense>
);

/**
 * Unified client profile page — accessible via /client/:code
 * The client or lead is read from the server by their client code or id (GET /api/staff/client/:code), for everyone.
 * It used to be looked up in «the 500 newest» clients and leads the page downloaded on every open (2 MB, 18 Nov 2026),
 * and only someone past them was fetched.
 */
const ClientProfile: React.FC = () => {
  const { code } = useParams<{ code: string }>();
  const goBack = useGoBack();
  if (!code) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 text-gray-500" dir="rtl">
        <Info size={48} className="text-gray-300" />
        <p className="text-xl">لم يتم تحديد كود العميل</p>
        <button onClick={() => goBack('/dashboard')} className="px-5 py-2 bg-blue-600 text-white rounded-xl hover:bg-blue-700 flex items-center gap-2">
          <ArrowRight size={16} /> رجوع
        </button>
      </div>
    );
  }
  return (
    <RemoteFallback key={code} code={code} />
  );
};

/** The client or lead behind one code, read from the server and read again after any write. Keyed on the code by its parent. */
const RemoteFallback: React.FC<{ code: string }> = ({ code }) => {
  const goBack = useGoBack();
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteSub, setRemoteSub] = useState<SubscriberItem | null>(null);
  const [remoteLead, setRemoteLead] = useState<LeadItem | null>(null);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteChecked, setRemoteChecked] = useState(false);

  useEffect(() => {
    if (remoteChecked) return;
    setRemoteLoading(true);
    mysqlAdmin.getClientByCode(code)
      .then((result) => {
        const r = result as unknown as { type: 'subscriber' | 'lead'; data: Record<string, unknown> };
        if (r.type === 'subscriber') {
          const s = r.data as unknown as SubscriberItem;
          setRemoteSub({ ...s, enrolledCourseIds: Array.isArray(s.enrolledCourseIds) ? s.enrolledCourseIds : [] });
        } else if (r.type === 'lead') {
          const l = r.data as unknown as LeadItem;
          setRemoteLead({ ...l, status: (l.status || 'new').toLowerCase() as LeadItem['status'] });
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        // The refusal comes in words: an accountant's click on a client outside their scope read «غير موجود».
        // A deleted file is said to be deleted (the server's words), not «not found».
        setRemoteError(msg.includes('403') || msg.includes('صلاحي') ? 'ليس لديك صلاحية الوصول لهذا العميل' : msg.includes('اتمسح') ? 'ملف العميل ده اتمسح — دفعاته باقية في الحسابات' : 'العميل غير موجود');
      })
      .finally(() => { setRemoteLoading(false); setRemoteChecked(true); });
    // Keyed on the client code in the URL, which is the only thing that should
    // trigger another lookup. The rest are state setters this effect calls, and
    // remoteChecked is the flag it sets on completion — listing that would make
    // the effect re-run itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  // A write anywhere (a payment, an edit, a course opened) reads the client again, quietly: the page shows the server's copy.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onChanged = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        mysqlAdmin.getClientByCode(code).then((result) => {
          const r = result as unknown as { type: 'subscriber' | 'lead'; data: Record<string, unknown> };
          if (r.type === 'subscriber') { const s = r.data as unknown as SubscriberItem; setRemoteSub({ ...s, enrolledCourseIds: Array.isArray(s.enrolledCourseIds) ? s.enrolledCourseIds : [] }); }
          else if (r.type === 'lead') { const l = r.data as unknown as LeadItem; setRemoteLead({ ...l, status: (l.status || 'new').toLowerCase() as LeadItem['status'] }); }
        }).catch(() => { /* what is on screen stays */ });
      }, 300);
    };
    window.addEventListener(CRM_CHANGED_EVENT, onChanged);
    return () => { clearTimeout(timer); window.removeEventListener(CRM_CHANGED_EVENT, onChanged); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  if (remoteLoading || !remoteChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center" dir="rtl">
        <div className="text-center text-gray-400">
          <Loader size={36} className="animate-spin mx-auto mb-3 text-indigo-400" />
          <p>جاري تحميل بيانات العميل...</p>
        </div>
      </div>
    );
  }

  if (remoteSub) return <UnifiedClientView subscriber={remoteSub} />;
  if (remoteLead) return <UnifiedClientView lead={remoteLead} />;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 text-gray-500" dir="rtl">
      <Info size={48} className="text-gray-300" />
      <p className="text-xl font-bold">{remoteError || 'العميل غير موجود'}</p>
      <p className="text-sm text-gray-400">الكود: <span className="font-mono font-bold">{code}</span></p>
      <button onClick={() => goBack('/dashboard')} className="px-5 py-2 bg-blue-600 text-white rounded-xl hover:bg-blue-700 flex items-center gap-2">
        <ArrowRight size={16} /> رجوع
      </button>
    </div>
  );
};

export default ClientProfile;
