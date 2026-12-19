'use strict';

// Interactive quizzes in the community (18 Dec 2026, the owner: «اختبار تفاعلي … مجموعه من الاسئله واجابات … كل اختبار له لينك مختلف»). The rules of a quiz in
// one place: what a saved quiz may hold, what the public page is shown (never the right answers), and how a set of answers is graded.

const THEMES = ['violet', 'rose', 'emerald', 'amber', 'sky', 'slate'];
const MAX_QUESTIONS = 60;
const MAX_CHOICES = 8;

const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const shortId = () => Math.random().toString(36).slice(2, 10);

/** A quiz as the editor sent it, made safe to store; throws (status 400, in Arabic) when it cannot be one. */
function normalizeQuiz(input = {}) {
  const title = clean(input.title, 300);
  if (!title) throw Object.assign(new Error('اكتب عنوان الاختبار'), { status: 400 });
  const raw = Array.isArray(input.questions) ? input.questions.slice(0, MAX_QUESTIONS) : [];
  const questions = raw.map((question, index) => {
    const text = clean(question?.text, 1000);
    const choices = (Array.isArray(question?.choices) ? question.choices : []).slice(0, MAX_CHOICES)
      .map(choice => ({ id: clean(choice?.id, 20) || shortId(), text: clean(choice?.text, 500) }))
      .filter(choice => choice.text);
    if (!text) throw Object.assign(new Error(`السؤال رقم ${index + 1} من غير نص`), { status: 400 });
    if (choices.length < 2) throw Object.assign(new Error(`السؤال رقم ${index + 1} محتاج اختيارين على الأقل`), { status: 400 });
    if (new Set(choices.map(choice => choice.id)).size !== choices.length) throw Object.assign(new Error(`اختيارات السؤال رقم ${index + 1} متكررة`), { status: 400 });
    const correct = clean(question?.correct, 20);
    if (!choices.some(choice => choice.id === correct)) throw Object.assign(new Error(`حدد الإجابة الصح في السؤال رقم ${index + 1}`), { status: 400 });
    return { id: clean(question?.id, 20) || shortId(), text, choices, correct, explain: clean(question?.explain, 1000) };
  });
  const status = ['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(input.status) ? input.status : 'DRAFT';
  if (status === 'PUBLISHED' && !questions.length) throw Object.assign(new Error('ضيف سؤال واحد على الأقل قبل النشر'), { status: 400 });
  return {
    title, description: clean(input.description, 3000), theme: THEMES.includes(input.theme) ? input.theme : 'violet',
    askContact: Boolean(input.askContact), status, questions,
  };
}

/** What the public page gets: the questions and their choices, without which one is right. */
function publicQuiz(row) {
  const questions = parseQuestions(row.questions_json);
  return {
    id: row.id, slug: row.slug, title: row.title, description: row.description || '', theme: row.theme, askContact: Boolean(row.ask_contact),
    questions: questions.map(question => ({ id: question.id, text: question.text, choices: question.choices.map(choice => ({ id: choice.id, text: choice.text })) })),
  };
}

function parseQuestions(json) {
  try { const list = JSON.parse(json || '[]'); return Array.isArray(list) ? list : []; } catch { return []; }
}

/** The visitor's answers ({ questionId: choiceId }) graded: the score, and for each question what they chose, the right one and why. */
function gradeAnswers(questionsJson, answers = {}) {
  const questions = parseQuestions(questionsJson);
  const review = questions.map(question => {
    const chosen = typeof answers?.[question.id] === 'string' ? answers[question.id] : null;
    const valid = question.choices.some(choice => choice.id === chosen) ? chosen : null;
    return { questionId: question.id, chosen: valid, correct: question.correct, right: valid === question.correct, explain: question.explain || '' };
  });
  return { score: review.filter(row => row.right).length, total: questions.length, review };
}

module.exports = { normalizeQuiz, publicQuiz, gradeAnswers, parseQuestions, THEMES };
