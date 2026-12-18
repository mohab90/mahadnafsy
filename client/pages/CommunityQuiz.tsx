import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CheckCircle2, XCircle, RotateCcw, Share2, Sparkles, Loader2 } from 'lucide-react';
import { setCanonical } from '../lib/useSeo';

// An interactive quiz of the community (18 Dec 2026, the owner: «اختبار تفاعلي … مجموعه من الاسئله واجابات … كل اختبار له لينك مختلف ايضا وبتصميم مميز»).
// /community/quiz/<slug>: one question at a time, then the score and, for each question, the right answer and why — graded by the server
// (api/routes/communityQuizzes.js), which is the only one that knows the answers.

type Choice = { id: string; text: string };
type Question = { id: string; text: string; choices: Choice[] };
type Quiz = { id: string; slug: string; title: string; description: string; theme: string; askContact: boolean; questions: Question[] };
type Review = { questionId: string; chosen: string | null; correct: string; right: boolean; explain: string };
type Result = { score: number; total: number; review: Review[] };

// Full class names, so the stylesheet keeps them.
const THEMES: Record<string, { page: string; accent: string; soft: string; ring: string; bar: string }> = {
  violet: { page: 'from-violet-700 via-indigo-700 to-fuchsia-700', accent: 'bg-violet-600 hover:bg-violet-700', soft: 'bg-violet-50 text-violet-700 ring-violet-200', ring: '#7c3aed', bar: 'bg-violet-500' },
  rose: { page: 'from-rose-600 via-pink-600 to-orange-500', accent: 'bg-rose-600 hover:bg-rose-700', soft: 'bg-rose-50 text-rose-700 ring-rose-200', ring: '#e11d48', bar: 'bg-rose-500' },
  emerald: { page: 'from-emerald-600 via-teal-600 to-cyan-700', accent: 'bg-emerald-600 hover:bg-emerald-700', soft: 'bg-emerald-50 text-emerald-700 ring-emerald-200', ring: '#059669', bar: 'bg-emerald-500' },
  amber: { page: 'from-amber-500 via-orange-500 to-red-500', accent: 'bg-amber-600 hover:bg-amber-700', soft: 'bg-amber-50 text-amber-800 ring-amber-200', ring: '#d97706', bar: 'bg-amber-500' },
  sky: { page: 'from-sky-500 via-blue-600 to-indigo-700', accent: 'bg-sky-600 hover:bg-sky-700', soft: 'bg-sky-50 text-sky-700 ring-sky-200', ring: '#0284c7', bar: 'bg-sky-500' },
  slate: { page: 'from-slate-800 via-slate-700 to-zinc-800', accent: 'bg-slate-800 hover:bg-slate-900', soft: 'bg-slate-100 text-slate-700 ring-slate-300', ring: '#334155', bar: 'bg-slate-600' },
};
const LETTERS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح'];

const verdict = (percent: number) => (percent >= 90 ? 'ممتاز! إجاباتك تقريبًا كلها صح 🌟'
  : percent >= 70 ? 'برافو! مستواك كويس جدًا 👏'
    : percent >= 50 ? 'كويس — فاضل شوية وتبقى ممتاز 💪'
      : 'بداية حلوة — راجع الإجابات تحت وجرّب تاني 📚');

function ScoreRing({ percent, color }: { percent: number; color: string }) {
  const radius = 54;
  const length = 2 * Math.PI * radius;
  return (
    <svg viewBox="0 0 128 128" className="h-40 w-40" role="img" aria-label={`النتيجة ${percent}%`}>
      <circle cx="64" cy="64" r={radius} fill="none" stroke="#f1f5f9" strokeWidth="12" />
      <circle cx="64" cy="64" r={radius} fill="none" stroke={color} strokeWidth="12" strokeLinecap="round"
        strokeDasharray={length} strokeDashoffset={length * (1 - percent / 100)} transform="rotate(-90 64 64)"
        style={{ transition: 'stroke-dashoffset 1s ease-out' }} />
      <text x="64" y="72" textAnchor="middle" className="fill-slate-900" style={{ fontSize: 28, fontWeight: 900 }}>{percent}%</text>
    </svg>
  );
}

const CommunityQuiz: React.FC = () => {
  const { slug = '' } = useParams();
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [missing, setMissing] = useState('');
  const [step, setStep] = useState(-1); // -1 the cover, then each question
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [contact, setContact] = useState({ name: '', phone: '' });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(`/api/community/quizzes/${encodeURIComponent(slug)}`)
      .then(async res => { const body = await res.json().catch(() => ({})); if (!res.ok) throw new Error(body.error || 'الاختبار مش موجود'); return body as Quiz; })
      .then(body => { if (live) { setQuiz(body); document.title = `${body.title} | اختبار تفاعلي`; } })
      .catch(err => { if (live) setMissing(err instanceof Error ? err.message : 'الاختبار مش موجود'); });
    setCanonical(`/community/quiz/${slug}`);
    return () => { live = false; };
  }, [slug]);

  const theme = THEMES[quiz?.theme || 'violet'] || THEMES.violet;
  const total = quiz?.questions.length || 0;
  const question = quiz && step >= 0 ? quiz.questions[step] : null;
  const percent = result && result.total ? Math.round((result.score / result.total) * 100) : 0;
  const reviewOf = useMemo(() => new Map((result?.review || []).map(row => [row.questionId, row])), [result]);

  const send = async () => {
    if (!quiz) return;
    setSending(true); setError('');
    try {
      const res = await fetch(`/api/community/quizzes/${encodeURIComponent(quiz.slug)}/attempts`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ answers, ...(quiz.askContact ? contact : {}) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'ماتبعتتش الإجابات، جرّب تاني');
      setResult(body as Result);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) { setError(err instanceof Error ? err.message : 'ماتبعتتش الإجابات'); } finally { setSending(false); }
  };

  const restart = () => { setAnswers({}); setResult(null); setStep(0); setError(''); };
  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) await navigator.share({ title: quiz?.title, url });
      else { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    } catch { /* the visitor closed the share sheet */ }
  };

  if (missing) {
    return (
      <div className="flex min-h-[70vh] items-center justify-center px-4" dir="rtl">
        <div className="text-center">
          <p className="mb-4 text-lg font-bold text-slate-700">{missing}</p>
          <Link to="/community" className="font-bold text-primary-700 underline">ارجع للمجتمع</Link>
        </div>
      </div>
    );
  }
  if (!quiz) return <div className="flex min-h-[70vh] items-center justify-center"><Loader2 className="animate-spin text-slate-400" size={32} /></div>;

  const lastStep = step === total - 1;
  const contactReady = !quiz.askContact || (contact.name.trim().length >= 2 && contact.phone.replace(/\D/g, '').length >= 8);

  return (
    <div className={`min-h-screen bg-gradient-to-br ${theme.page} px-4 py-10 sm:py-16`} dir="rtl">
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-6 flex items-center justify-center gap-2 text-sm font-bold text-white/80">
          <Sparkles size={16} /> اختبار تفاعلي من مجتمع المعهد
        </div>

        <div className="overflow-hidden rounded-[32px] bg-white shadow-[0_50px_100px_-40px_rgba(0,0,0,.55)]">
          {!result && step >= 0 && (
            <div className="h-2 w-full bg-slate-100">
              <div className={`h-2 ${theme.bar} transition-all duration-500`} style={{ width: `${((step + 1) / Math.max(total, 1)) * 100}%` }} />
            </div>
          )}

          <div className="p-6 sm:p-10">
            {result ? (
              <div>
                <div className="flex flex-col items-center text-center">
                  <ScoreRing percent={percent} color={theme.ring} />
                  <p className="mt-2 text-sm font-bold text-slate-500">{result.score} من {result.total} إجابة صح</p>
                  <h1 className="mt-3 text-2xl font-black text-slate-900">{verdict(percent)}</h1>
                  <div className="mt-6 flex flex-wrap justify-center gap-3">
                    <button type="button" onClick={restart} className={`flex items-center gap-2 rounded-2xl ${theme.accent} px-5 py-3 font-bold text-white`}><RotateCcw size={18} /> جرّب تاني</button>
                    <button type="button" onClick={() => void share()} className="flex items-center gap-2 rounded-2xl border border-slate-200 px-5 py-3 font-bold text-slate-700 hover:bg-slate-50"><Share2 size={18} /> {copied ? 'اتنسخ الرابط' : 'شارك الاختبار'}</button>
                  </div>
                </div>
                <div className="mt-8 space-y-4">
                  {quiz.questions.map((item, index) => {
                    const row = reviewOf.get(item.id);
                    return (
                      <div key={item.id} className={`rounded-2xl border p-4 ${row?.right ? 'border-emerald-200 bg-emerald-50/60' : 'border-rose-200 bg-rose-50/60'}`}>
                        <div className="mb-2 flex items-start gap-2 font-bold text-slate-900">
                          {row?.right ? <CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" size={20} /> : <XCircle className="mt-0.5 shrink-0 text-rose-600" size={20} />}
                          <span>{index + 1}. {item.text}</span>
                        </div>
                        <ul className="space-y-1 pe-7 text-sm">
                          {item.choices.map(choice => (
                            <li key={choice.id} className={choice.id === row?.correct ? 'font-black text-emerald-700' : choice.id === row?.chosen ? 'text-rose-700 line-through' : 'text-slate-500'}>
                              {choice.text}{choice.id === row?.correct ? ' ✓' : ''}
                            </li>
                          ))}
                        </ul>
                        {row?.explain && <p className="mt-2 rounded-xl bg-white/80 p-2 pe-3 text-sm leading-relaxed text-slate-600">💡 {row.explain}</p>}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : step < 0 ? (
              <div className="text-center">
                <div className={`mx-auto mb-5 inline-flex rounded-full px-4 py-1.5 text-sm font-bold ring-1 ${theme.soft}`}>{total} سؤال</div>
                <h1 className="mb-3 text-3xl font-black leading-tight text-slate-900 sm:text-4xl">{quiz.title}</h1>
                {quiz.description && <p className="mx-auto mb-8 max-w-lg whitespace-pre-line leading-relaxed text-slate-600">{quiz.description}</p>}
                <button type="button" onClick={() => setStep(0)} disabled={!total}
                  className={`inline-flex items-center gap-2 rounded-2xl ${theme.accent} px-8 py-4 text-lg font-black text-white shadow-lg disabled:opacity-50`}>
                  ابدأ الاختبار <ArrowLeft size={20} />
                </button>
              </div>
            ) : question && (
              <div key={question.id} className="motion-safe:animate-fade-in">
                <div className="mb-2 text-sm font-bold text-slate-400">سؤال {step + 1} من {total}</div>
                <h2 className="mb-6 text-xl font-black leading-relaxed text-slate-900 sm:text-2xl">{question.text}</h2>
                <div className="space-y-3">
                  {question.choices.map((choice, index) => {
                    const picked = answers[question.id] === choice.id;
                    return (
                      <button key={choice.id} type="button" onClick={() => setAnswers(prev => ({ ...prev, [question.id]: choice.id }))}
                        className={`flex w-full items-center gap-3 rounded-2xl border-2 p-4 text-right font-bold transition ${picked ? 'border-transparent ring-2 ' + theme.soft : 'border-slate-100 bg-slate-50 text-slate-700 hover:border-slate-200 hover:bg-white'}`}>
                        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-black ${picked ? `${theme.accent} text-white` : 'bg-white text-slate-500 ring-1 ring-slate-200'}`}>{LETTERS[index] || index + 1}</span>
                        <span className="leading-relaxed">{choice.text}</span>
                      </button>
                    );
                  })}
                </div>

                {lastStep && quiz.askContact && (
                  <div className="mt-6 grid gap-3 rounded-2xl bg-slate-50 p-4 sm:grid-cols-2">
                    <p className="text-sm font-bold text-slate-600 sm:col-span-2">اكتب اسمك ورقمك وشوف نتيجتك</p>
                    <input value={contact.name} onChange={event => setContact({ ...contact, name: event.target.value })} placeholder="الاسم" className="rounded-xl border border-slate-200 px-3 py-2.5" />
                    <input value={contact.phone} onChange={event => setContact({ ...contact, phone: event.target.value })} placeholder="رقم الموبايل" inputMode="tel" dir="ltr" className="rounded-xl border border-slate-200 px-3 py-2.5 text-right" />
                  </div>
                )}
                {error && <p className="mt-4 rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-700">{error}</p>}

                <div className="mt-8 flex items-center justify-between gap-3">
                  <button type="button" onClick={() => setStep(value => value - 1)} disabled={step === 0}
                    className="flex items-center gap-1 rounded-2xl px-4 py-3 font-bold text-slate-500 hover:bg-slate-50 disabled:opacity-30"><ArrowRight size={18} /> السابق</button>
                  {lastStep ? (
                    <button type="button" onClick={() => void send()} disabled={sending || !answers[question.id] || !contactReady}
                      className={`flex items-center gap-2 rounded-2xl ${theme.accent} px-6 py-3 font-black text-white disabled:opacity-50`}>
                      {sending ? <Loader2 className="animate-spin" size={18} /> : null} شوف نتيجتك
                    </button>
                  ) : (
                    <button type="button" onClick={() => setStep(value => value + 1)} disabled={!answers[question.id]}
                      className={`flex items-center gap-1 rounded-2xl ${theme.accent} px-6 py-3 font-black text-white disabled:opacity-50`}>التالي <ArrowLeft size={18} /></button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="mt-6 text-center"><Link to="/community" className="text-sm font-bold text-white/80 hover:text-white">مجتمع المعهد</Link></div>
      </div>
    </div>
  );
};

export default CommunityQuiz;
