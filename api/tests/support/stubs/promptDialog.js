// Stands in for shared/ui/promptDialog in a screen test: every question asked is kept on globalThis.__PROMPTS__ and answered from globalThis.__PROMPT_ANSWERS__, one per question in order
// (null — the person backed out — once the list runs out).
export function promptDialog(input) {
  (globalThis.__PROMPTS__ ||= []).push(typeof input === 'string' ? { message: input } : input);
  const answers = (globalThis.__PROMPT_ANSWERS__ ||= []);
  return Promise.resolve(answers.length ? answers.shift() : null);
}
export const alertDialog = () => Promise.resolve();
export default promptDialog;
