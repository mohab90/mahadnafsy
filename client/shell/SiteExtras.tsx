import React from 'react';
import { Link } from 'react-router-dom';
import { useSiteData } from '../context/SiteDataContext';
import { useSeo } from '../lib/useSeo';
import { instituteWhatsApp } from '../../shared/links/whatsappLink';

/** WhatsApp floating button — visible for non-staff/non-admin users only */

export const WaFloat: React.FC = () => {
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
export const NotFound: React.FC = () => {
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
