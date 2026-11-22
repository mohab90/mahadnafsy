// Stands in for shared/ui/confirmDialog in a screen test: every question asked is kept on globalThis.__CONFIRMS__, and the answer is globalThis.__CONFIRM_ANSWER__
// (yes unless the test says false).
export function confirmDialog(input) {
  (globalThis.__CONFIRMS__ ||= []).push(typeof input === 'string' ? { message: input } : input);
  return Promise.resolve(globalThis.__CONFIRM_ANSWER__ !== false);
}
export default confirmDialog;
