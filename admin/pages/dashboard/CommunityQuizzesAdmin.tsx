import { useCallback, useEffect, useState } from 'react';
import { Copy, Plus, Trash2, Users, ExternalLink, CheckCircle2 } from 'lucide-react';
import { Modal } from '../../../shared/ui/Modal';
import { confirmDialog } from '../../../shared/ui/confirmDialog';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { phoneShown } from '../../../shared/phoneDisplay';
import { cairoDateTime } from '../../../shared/cairoDate';

// «الاختبارات» in community management (18 Dec 2026, the owner: «في المجتمع محتاج اقدر اعمل اختبار تفاعلي … مجموعه من الاسئله واجابات … ويكون كل اختبار له لينك
// مختلف»). Make a quiz — questions, their choices, the right one and why — publish it and share its own address; see who took it and how they did.
// The server keeps the rules (api/lib/communityQuiz.js) and grades the answers.

const SITE = 'https://mahadnafsy.com';
type Choice = { id: string; text: string };
type Question = { id: string; text: string; choices: Choice[]; correct: string; explain: string };
type Quiz = {
  id: string; slug: string; title: string; description: string; theme: string; askContact: boolean;
  status: 'DRAFT' | 'PUBLISHED'; questions: Question[]; attempts: number; average: number | null; createdBy?: string | null;
};
type Attempt = { id: string; name: string | null; phone: string | null; score: number; total: number; createdAt: string };

const THEMES: Array<[string, string, string]> = [
  ['violet', 'بنفسجي', 'bg-violet-600'], ['rose', 'وردي', 'bg-rose-600'], ['emerald', 'أخضر', 'bg-emerald-600'],
  ['amber', 'برتقالي', 'bg-amber-500'], ['sky', 'أزرق', 'bg-sky-600'], ['slate', 'رمادي غامق', 'bg-slate-700'],
];
const newId = () => Math.random().toString(36).slice(2, 9);
const blankQuestion = (): Question => {
  const a = newId();
  return { id: newId(), text: '', choices: [{ id: a, text: '' }, { id: newId(), text: '' }], correct: a, explain: '' };
};
const blankQuiz = (): Omit<Quiz, 'attempts' | 'average'> & { id: string } => ({
  id: '', slug: '', title: '', description: '', theme: 'violet', askContact: false, status: 'DRAFT', questions: [blankQuestion()],
});
const quizUrl = (slug: string) => `${SITE}/community/quiz/${encodeURIComponent(slug)}`;

export function CommunityQuizzesAdmin() {
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [draft, setDraft] = useState<ReturnType<typeof blankQuiz> | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [attemptsOf, setAttemptsOf] = useState<{ quiz: Quiz; rows: Attempt[] } | null>(null);
  const [copied, setCopied] = useState('');

  const load = useCallback(async () => {
    try { setQuizzes(await mysqlAdmin.adminGet<Quiz[]>('/admin/community/quizzes')); } catch (error) { setMessage(error instanceof Error ? error.message : 'تعذر تحميل الاختبارات'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async (status: 'DRAFT' | 'PUBLISHED') => {
    if (!draft) return;
    setSaving(true); setMessage('');
    try {
      const result = await mysqlAdmin.adminPost<{ id: string; slug: string }>('/admin/community/quizzes', { ...draft, id: draft.id || undefined, status });
      setDraft(null);
      setMessage(status === 'PUBLISHED' ? `✅ الاختبار اتنشر على: ${quizUrl(result.slug)}` : '✅ اتحفظ كمسودة');
      await load();
    } catch (error) { setMessage(`❌ ${error instanceof Error ? error.message : 'ماتحفظش'}`); } finally { setSaving(false); }
  };

  const copy = async (slug: string) => {
    try { await navigator.clipboard.writeText(quizUrl(slug)); setCopied(slug); setTimeout(() => setCopied(''), 2000); } catch { /* no clipboard */ }
  };

  const openAttempts = async (quiz: Quiz) => {
    try { setAttemptsOf({ quiz, rows: await mysqlAdmin.adminGet<Attempt[]>(`/admin/community/quizzes/${encodeURIComponent(quiz.id)}/attempts`) }); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'تعذر تحميل المحاولات'); }
  };

  const setQuestion = (index: number, patch: Partial<Question>) => setDraft(current => current && ({
    ...current, questions: current.questions.map((question, at) => (at === index ? { ...question, ...patch } : question)),
  }));

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500">كل اختبار ليه رابط لوحده تقدر تشاركه، والزائر بيشوف نتيجته والإجابات الصح بعد ما يخلص.</p>
        <button type="button" onClick={() => setDraft(blankQuiz())} className="flex items-center gap-1 rounded-xl bg-teal-600 px-4 py-2 text-sm font-bold text-white hover:bg-teal-700"><Plus size={16} /> اختبار جديد</button>
      </div>
      {message && <p className="rounded-xl bg-gray-50 p-3 text-sm font-bold text-gray-700" dir="auto">{message}</p>}

      {quizzes.length === 0 ? <p className="py-10 text-center text-sm text-gray-400">مفيش اختبارات لسه</p> : (
        <div className="grid gap-3 md:grid-cols-2">
          {quizzes.map(quiz => (
            <div key={quiz.id} className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
              <div className="mb-2 flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-extrabold text-gray-900">{quiz.title}</h3>
                  <p className="text-xs text-gray-500">{quiz.questions.length} سؤال · {quiz.attempts} محاولة{quiz.average !== null ? ` · متوسط ${quiz.average}%` : ''}</p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${quiz.status === 'PUBLISHED' ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>{quiz.status === 'PUBLISHED' ? 'منشور' : 'مسودة'}</span>
              </div>
              <div className="mb-3 truncate rounded-lg bg-gray-50 px-2 py-1 text-[11px] text-gray-500" dir="ltr">{quizUrl(quiz.slug)}</div>
              <div className="flex flex-wrap gap-2 text-xs font-bold">
                <button type="button" onClick={() => setDraft({ ...quiz })} className="rounded-lg bg-gray-100 px-3 py-1.5 text-gray-700 hover:bg-gray-200">تعديل</button>
                <button type="button" onClick={() => void copy(quiz.slug)} className="flex items-center gap-1 rounded-lg bg-teal-50 px-3 py-1.5 text-teal-700 hover:bg-teal-100">{copied === quiz.slug ? <CheckCircle2 size={14} /> : <Copy size={14} />} {copied === quiz.slug ? 'اتنسخ' : 'انسخ الرابط'}</button>
                {quiz.status === 'PUBLISHED' && <a href={quizUrl(quiz.slug)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 rounded-lg bg-gray-100 px-3 py-1.5 text-gray-700 hover:bg-gray-200"><ExternalLink size={14} /> افتح</a>}
                <button type="button" onClick={() => void openAttempts(quiz)} className="flex items-center gap-1 rounded-lg bg-gray-100 px-3 py-1.5 text-gray-700 hover:bg-gray-200"><Users size={14} /> المحاولات</button>
                <button type="button" onClick={async () => {
                  if (!await confirmDialog(`تقفيل اختبار «${quiz.title}»؟ رابطه هيبطّل يفتح، ومحاولاته هتفضل محفوظة.`)) return;
                  try { await mysqlAdmin.adminDelete(`/admin/community/quizzes/${encodeURIComponent(quiz.id)}`); await load(); } catch (error) { setMessage(error instanceof Error ? error.message : 'ماتقفلش'); }
                }} className="flex items-center gap-1 rounded-lg bg-red-50 px-3 py-1.5 text-red-700 hover:bg-red-100"><Trash2 size={14} /> تقفيل</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {draft && (
        <Modal open onClose={() => setDraft(null)} size="lg" title={draft.id ? 'تعديل اختبار' : 'اختبار جديد'} closeOnBackdrop={false}
          footer={(
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDraft(null)} className="rounded-xl px-4 py-2 text-sm font-bold text-gray-500 hover:bg-gray-100">إلغاء</button>
              <button type="button" disabled={saving} onClick={() => void save('DRAFT')} className="rounded-xl bg-gray-200 px-4 py-2 text-sm font-bold text-gray-700 disabled:opacity-50">احفظ مسودة</button>
              <button type="button" disabled={saving} onClick={() => void save('PUBLISHED')} className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-bold text-white hover:bg-teal-700 disabled:opacity-50">انشر</button>
            </div>
          )}>
          <div className="space-y-4 text-sm" dir="rtl">
            <label className="block font-bold text-gray-700">عنوان الاختبار
              <input value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2" />
            </label>
            <label className="block font-bold text-gray-700">وصف قصير (بيظهر في أول صفحة)
              <textarea value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} rows={2} className="mt-1 w-full rounded-xl border border-gray-200 px-3 py-2" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block font-bold text-gray-700">الرابط (بالإنجليزي، اختياري)
                <div className="mt-1 flex items-center rounded-xl border border-gray-200 px-2" dir="ltr">
                  <span className="text-[11px] text-gray-400">/community/quiz/</span>
                  <input value={draft.slug} onChange={event => setDraft({ ...draft, slug: event.target.value })} placeholder="auto" className="min-w-0 flex-1 px-1 py-2 outline-none" />
                </div>
              </label>
              <div>
                <p className="mb-1 font-bold text-gray-700">لون التصميم</p>
                <div className="flex flex-wrap gap-2">
                  {THEMES.map(([key, label, swatch]) => (
                    <button key={key} type="button" title={label} onClick={() => setDraft({ ...draft, theme: key })}
                      className={`h-8 w-8 rounded-full ${swatch} ${draft.theme === key ? 'ring-4 ring-offset-2 ring-gray-300' : ''}`} />
                  ))}
                </div>
              </div>
            </div>
            <label className="flex items-center gap-2 font-bold text-gray-700">
              <input type="checkbox" checked={draft.askContact} onChange={event => setDraft({ ...draft, askContact: event.target.checked })} />
              اطلب الاسم ورقم الموبايل قبل ما يشوف النتيجة
            </label>

            <div className="space-y-3">
              {draft.questions.map((question, index) => (
                <div key={question.id} className="rounded-2xl border border-gray-100 bg-gray-50 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-black text-gray-500">سؤال {index + 1}</span>
                    {draft.questions.length > 1 && (
                      <button type="button" onClick={() => setDraft({ ...draft, questions: draft.questions.filter((_, at) => at !== index) })} className="text-xs font-bold text-red-600">شيل السؤال</button>
                    )}
                  </div>
                  <textarea value={question.text} onChange={event => setQuestion(index, { text: event.target.value })} rows={2} placeholder="نص السؤال" className="mb-2 w-full rounded-xl border border-gray-200 bg-white px-3 py-2" />
                  <div className="space-y-2">
                    {question.choices.map((choice, at) => (
                      <div key={choice.id} className="flex items-center gap-2">
                        <input type="radio" name={`correct-${question.id}`} checked={question.correct === choice.id} onChange={() => setQuestion(index, { correct: choice.id })} title="الإجابة الصح" />
                        <input value={choice.text} onChange={event => setQuestion(index, { choices: question.choices.map(item => (item.id === choice.id ? { ...item, text: event.target.value } : item)) })}
                          placeholder={`اختيار ${at + 1}`} className={`flex-1 rounded-xl border px-3 py-1.5 ${question.correct === choice.id ? 'border-emerald-300 bg-emerald-50' : 'border-gray-200 bg-white'}`} />
                        {question.choices.length > 2 && (
                          <button type="button" onClick={() => setQuestion(index, { choices: question.choices.filter(item => item.id !== choice.id), correct: question.correct === choice.id ? question.choices.find(item => item.id !== choice.id)!.id : question.correct })} className="text-gray-400 hover:text-red-600"><Trash2 size={14} /></button>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    {question.choices.length < 8 && <button type="button" onClick={() => setQuestion(index, { choices: [...question.choices, { id: newId(), text: '' }] })} className="text-xs font-bold text-teal-700">+ اختيار</button>}
                    <span className="text-[11px] text-gray-400">علّم الدايرة جنب الإجابة الصح</span>
                  </div>
                  <input value={question.explain} onChange={event => setQuestion(index, { explain: event.target.value })} placeholder="ليه دي الإجابة الصح؟ (اختياري، بيظهر بعد النتيجة)" className="mt-2 w-full rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs" />
                </div>
              ))}
              <button type="button" onClick={() => setDraft({ ...draft, questions: [...draft.questions, blankQuestion()] })} className="w-full rounded-2xl border-2 border-dashed border-gray-200 py-3 text-sm font-bold text-gray-500 hover:border-teal-300 hover:text-teal-700">+ سؤال جديد</button>
            </div>
          </div>
        </Modal>
      )}

      {attemptsOf && (
        <Modal open onClose={() => setAttemptsOf(null)} size="md" title={`محاولات «${attemptsOf.quiz.title}»`} subtitle={`${attemptsOf.rows.length} محاولة`}>
          {attemptsOf.rows.length === 0 ? <p className="py-6 text-center text-sm text-gray-400">محدش حلّه لسه</p> : (
            <table className="w-full text-sm" dir="rtl">
              <thead className="bg-gray-50 text-xs text-gray-500"><tr><th className="p-2 text-right">الاسم</th><th className="p-2 text-right">الموبايل</th><th className="p-2 text-right">النتيجة</th><th className="p-2 text-right">إمتى</th></tr></thead>
              <tbody>
                {attemptsOf.rows.map(row => (
                  <tr key={row.id} className="border-t border-gray-100">
                    <td className="p-2 font-bold">{row.name || 'زائر'}</td>
                    <td className="p-2" dir="ltr">{row.phone ? phoneShown(row.phone) : '—'}</td>
                    <td className="p-2 font-black">{row.score}/{row.total}</td>
                    <td className="p-2 text-xs text-gray-500">{cairoDateTime(row.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Modal>
      )}
    </div>
  );
}
