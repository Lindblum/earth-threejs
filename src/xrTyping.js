// Typing in XR: the headset's own keyboard, which opens when a text field in the page is focused.
// Meta's (developers.meta.com/horizon/documentation/web/webxr-keyboard) sends no key presses, Enter's
// included: all there is to go by is the field's text, and the field losing the focus (or the session
// being visible again) as the keyboard closes. So the field is the keyboard's alone while it's up,
// nothing else writing to it (not a React `value`), and its text is read, events or none.

const READ_EVERY = 100; // ms
const LAST_WORDS = 250; // ms the text may still change after the keyboard's closed

/**
 * Opens the keyboard on `field` (an <input>, emptied: a new text), in XR session `session` (or null).
 * `onText(text)`: each change; `onDone(text)`: Enter, or the keyboard closed (not when nothing was typed).
 * Returns a function that ends it, saying nothing more.
 */
export function typeInXR(field, session, { onText, onDone }) {
  let seen = '';
  let typed = false;
  let blurred = false; // the session's been behind the keyboard
  let closing = null;
  const read = () => {
    if (field.value === seen) return;
    seen = field.value;
    typed = true;
    onText(seen);
  };
  const stop = () => {
    clearInterval(timer);
    clearTimeout(closing);
    field.removeEventListener('input', read);
    field.removeEventListener('change', read);
    field.removeEventListener('blur', close);
    field.removeEventListener('keydown', onKey);
    session?.removeEventListener('visibilitychange', onVisibility);
  };
  const finish = () => {
    read();
    stop();
    field.blur();
    if (typed) onDone(seen);
  };
  const close = () => {
    closing ??= setTimeout(finish, LAST_WORDS);
  };
  const onKey = (e) => {
    if (e.key === 'Enter') finish(); // (a real keyboard's)
  };
  const onVisibility = () => {
    if (session.visibilityState !== 'visible') blurred = true;
    else if (blurred) close();
  };

  field.blur(); // (focused still from last time, focusing it again would open nothing)
  field.value = '';
  field.addEventListener('input', read);
  field.addEventListener('change', read);
  field.addEventListener('blur', close);
  field.addEventListener('keydown', onKey);
  session?.addEventListener('visibilitychange', onVisibility);
  const timer = setInterval(read, READ_EVERY);
  field.focus();
  return stop;
}
