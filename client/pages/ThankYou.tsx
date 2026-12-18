import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle, Home, MessageCircle, ArrowLeft } from 'lucide-react';
import { useSiteData } from '../context/SiteDataContext';
import { instituteWhatsApp } from '../../shared/links/whatsappLink';
import { setCanonical } from '../lib/useSeo';
import { safeNext, takeRegistrationWhatsapp, THANK_YOU_PATHS } from '../lib/thankYou';

const ONWARD_AFTER_S = 4;

/** /thank-you — a registration went through (lib/thankYou.ts). Its own address, for the ad accounts to count by. */
const ThankYou: React.FC = () => {
  const { content } = useSiteData();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [waText] = useState(() => takeRegistrationWhatsapp());
  const [left, setLeft] = useState(ONWARD_AFTER_S);
  const whatsapp = instituteWhatsApp(content);

  useEffect(() => {
    setCanonical(THANK_YOU_PATHS.registration, true);
    document.title = 'شكراً لتسجيلك | معهد الدراسات النفسية';
  }, []);

  // On to the payment of what was chosen, after the visitor has seen the page (and the ads have counted it).
  useEffect(() => {
    if (!next) return undefined;
    if (left <= 0) { window.location.assign(next); return undefined; }
    const timer = setTimeout(() => setLeft(value => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [next, left]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-paper px-4 py-10" dir="rtl">
      <div className="w-full max-w-lg rounded-[28px] bg-white p-6 text-center shadow-[0_40px_80px_-45px_rgba(26,15,18,.5)] ring-1 ring-line sm:p-10">
        <div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-50 ring-1 ring-emerald-100">
          <CheckCircle size={44} className="text-emerald-600" />
        </div>
        <h1 className="mb-2 text-2xl font-black text-ink sm:text-3xl">{content['thankYou.title'] || 'شكراً لتسجيلك!'}</h1>
        <p className="mb-6 leading-relaxed text-muted-body">
          {content['thankYou.text'] || 'استلمنا بياناتك، وفريقنا هيتواصل معاك قريب جداً لتأكيد الحجز وإجابة أي سؤال.'}
        </p>
        <div className="flex flex-col gap-3">
          {next && (
            <a href={next} className="flex items-center justify-center gap-2 rounded-2xl bg-primary-700 px-5 py-3.5 font-bold text-white hover:bg-primary-800">
              كمّل للدفع {left > 0 ? `(${left})` : ''} <ArrowLeft size={18} />
            </a>
          )}
          {whatsapp && (
            <a href={`https://wa.me/${whatsapp}${waText ? `?text=${waText}` : ''}`} target="_blank" rel="noopener noreferrer"
              className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-3.5 font-bold text-white hover:bg-emerald-700">
              <MessageCircle size={18} /> كلّمنا على واتساب
            </a>
          )}
          <Link to="/" className="flex items-center justify-center gap-2 rounded-2xl border border-line px-5 py-3 font-bold text-ink hover:bg-paper">
            <Home size={18} /> الرئيسية
          </Link>
        </div>
      </div>
    </div>
  );
};

export default ThankYou;
