// The bar shown while the page starts, in the Header Label's place (index.html draws it, before any of this has come, creeping on while the app
// downloads, for there's no telling how much of it has). From here it goes by the first view's tiles; then it's gone.

const APP = 0.4; // how much of the bar is the app's own download (index.html's creep goes this far),
const FIRST = 0.65; // and its first picture made ready (another creep, to here); the rest is the view's tiles
const ENOUGH = 0.95; // of the first view loaded: started
const NOTHING_MS = 1500; // nothing to load for this long: started
const MAX_MS = 15000; // ...and by this, whatever's still to come

const el = document.getElementById('startup');
let shown = 0;
let since = null; // (nothing to load since)
let over = !el;

const set = (x) => {
  if (x <= shown) return; // (never back)
  shown = x;
  el.querySelector('i').style.cssText = `animation: none; transform: scaleX(${x})`;
  el.setAttribute('aria-valuenow', Math.round(x * 100));
};

/** The app's here: the rest is what it shows first. */
export function appStarted() {
  if (over) return;
  const i = el.querySelector('i');
  const from = Math.min(APP, new DOMMatrix(getComputedStyle(i).transform).a);
  i.style.cssText = `animation: startup-first 12s cubic-bezier(0.1, 0.6, 0.3, 1) forwards; transform: scaleX(${from})`;
  setTimeout(endStartup, MAX_MS);
}

/** Per frame till it's over: `loading` things on their way, `share` (0 to 1) of the view's there. */
export function startupStep(loading, share) {
  if (over) return;
  const now = performance.now();
  if (loading) {
    since = null;
    if (share) set(FIRST + (1 - FIRST) * share);
    if (share >= ENOUGH) endStartup();
  } else if (now - (since ??= now) > NOTHING_MS || shown) endStartup();
}

/** Is it still up? */
export const starting = () => !over;

/** Started, or stopped. */
export function endStartup() {
  if (over) return;
  over = true;
  set(1);
  el.classList.add('over');
  setTimeout(() => el.remove(), 700);
}
