import { useEffect, useRef } from 'react';

// The View Mode's keys, windowed or not: Alt + 2, Normal (2D); Alt + 3, 3D: SBS (Half) (3D). The top row's or the number pad's.
// And Alt + P, the Performance panel opened or closed.
// The same file in every project that has them, from threejs-ui (which see: README.md, Display).

const VIEW_KEYS = { Digit2: 'normal', Numpad2: 'normal', Digit3: 'sbs', Numpad3: 'sbs' };
const TYPED_IN = 'input:not([type="range"]), select, textarea, [contenteditable="true"]';

/** `view`: the current one; `views`: those this device can show; `pick(view)`: as choosing it in Display → View Mode does; `performance()`: as pressing the Performance panel's button does. */
export function useViewKeys({ view, views, pick, performance }) {
  const now = useRef();
  now.current = { view, views, pick, performance };
  useEffect(() => {
    const onKey = (e) => {
      if (e.repeat || e.defaultPrevented || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.target.closest?.(TYPED_IN)) return;
      if (e.code === 'KeyP' && now.current.performance) {
        e.preventDefault();
        now.current.performance();
        return;
      }
      const next = VIEW_KEYS[e.code];
      if (!next || next === now.current.view || !now.current.views.includes(next)) return;
      e.preventDefault();
      now.current.pick(next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
