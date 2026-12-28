import { useEffect, useRef } from 'react';
import { playTick } from './sound.js';

// The Camera Tracking panel (eye/CameraPanel.jsx), as the rest of the app sees it.

/** Whether it's open, as App.jsx last drew it: the pad's buttons and Head Turning rest meanwhile (its keys are its own). */
export const cameraPanel = { open: false };

/** Alt + C: `open()`, the panel; null while it can't be (no camera, in XR, open already). */
export function useCameraKey(open) {
  const latest = useRef(null);
  latest.current = open;
  useEffect(() => {
    const onKey = (e) => {
      if (e.code !== 'KeyC' || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.repeat || e.defaultPrevented || e.target.closest?.('input:not([type="range"]), select, textarea')) return;
      if (!latest.current) return;
      e.preventDefault();
      playTick();
      latest.current();
    };
    // (with the panel open, keys go no further than it: none of the app's own act behind it)
    const rest = (e) => cameraPanel.open && e.stopPropagation();
    window.addEventListener('keydown', rest, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', rest, true);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}
