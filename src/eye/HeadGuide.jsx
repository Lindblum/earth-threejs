import { useEffect, useRef } from 'react';
import { drawHeadGuide } from './headWatch.js';
import './camera.css';

/**
 * The head's outline over the scene while it's near the edge of the camera's picture, or out of it.
 * `guide()`: what to draw now, or null (useCameraTracking's); `sbs`: 'half' or 'full' in 3D: SBS, one
 * in each eye's half (squeezed in Half). Put it before the menus, so they're over it.
 */
export default function HeadGuide({ guide, sbs = null }) {
  const canvas = useRef(null);
  useEffect(() => {
    let frame = 0;
    let drawn = false;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const now = guide();
      if (!now && !drawn) return;
      const c = canvas.current;
      const { clientWidth: w, clientHeight: h } = c;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      c.width = w * dpr; // (which clears it)
      c.height = h * dpr;
      drawn = Boolean(now);
      if (!now) return;
      const g = c.getContext('2d');
      const eyes = sbs ? [w / 4, (3 * w) / 4] : [w / 2];
      const squeeze = sbs === 'half' ? 0.5 : 1;
      for (const x of eyes) {
        g.save();
        // (each eye's kept to its half)
        g.scale(dpr, dpr);
        g.beginPath();
        g.rect(x - w / eyes.length / 2, 0, w / eyes.length, h);
        g.clip();
        g.setTransform(dpr * squeeze, 0, 0, dpr, dpr * x, (dpr * h) / 2);
        drawHeadGuide(g, now, sbs === 'full' ? w / 2 : w, h);
        g.restore();
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [guide, sbs]);
  return <canvas ref={canvas} className="head-guide" aria-hidden="true" />;
}
