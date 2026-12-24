// The Header Label (threejs-ui README → Header Label): the app's one-line status, top middle windowed
// (`.header-label`, HeaderLabel in App.jsx) and on a plaque low in front of the chest in XR. Its left
// side holds the mode icons (`headerIcons`): the View Mode's, then, where the app has them, Orbit's
// (User / Object), Gyro Turning's, Head Turning's and Head Tracking's, each only while it's active.
// Its right side, the app's own text.
//
// Shift: where an app's Shift + drag gives the other orbit mode, the Orbit icon shows the other one
// while Shift is held, the mouse and keyboard being the input (`shownOrbit`).
import { iconSvg } from './Icon.jsx';
import { getLastInput } from './controlsGuide.js';

let shift = false;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => e.key === 'Shift' && (shift = true));
  window.addEventListener('keyup', (e) => e.key === 'Shift' && (shift = false));
  window.addEventListener('blur', () => (shift = false));
}
/** Whether Shift is held now. */
export const shiftHeld = () => shift;

/** Orbit's icon as shown: `object` (the setting), flipped while Shift's held with the mouse and keyboard the input. */
export const shownOrbit = (object) => (shift && getLastInput() === 'mk' ? !object : object);

/**
 * The Header Label's icons, in order: { view (its View Mode icon), orbit (true: Object, false: User, null: none),
 * gyro, headTurning, headTracking (each shown only when true) } → icon names.
 */
export function headerIcons({ view, orbit = null, gyro = false, headTurning = false, headTracking = false }) {
  return [
    view,
    orbit == null ? null : orbit ? 'orbitObject' : 'orbitUser',
    gyro && 'gyroOn',
    headTurning && 'eyeOn',
    headTracking && 'headOn',
  ].filter(Boolean);
}

const images = new Map(); // icon name -> Image (white), loading or loaded

/** Icon `name` as a white image for a canvas; `onLoad` once it's ready, if it isn't yet. */
function iconImage(name, onLoad) {
  let img = images.get(name);
  if (!img) {
    img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSvg(name, '#e8ecf6'))}`;
    images.set(name, img);
  }
  if (!img.complete && onLoad) img.addEventListener('load', onLoad, { once: true });
  return img;
}

/**
 * The XR Header Label drawn on `canvas` (a plaque): a dark rounded panel, `icons` down its left side in a row,
 * and `lines` ([main, second?]) centred in the rest, `color` the main line's. `onIconLoad`: called when an icon
 * that wasn't ready yet has loaded (draw again then).
 */
export function drawHeaderLabel(canvas, { icons = [], lines, color = '#e8ecf6', mainPx = 64 }, onIconLoad) {
  // (the windowed label's look, physics-sandbox's: its fill, its --border outline, --text, the | divider)
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.beginPath();
  ctx.roundRect(4, 4, w - 8, h - 8, 28);
  ctx.fillStyle = 'rgba(10, 14, 28, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 3;
  ctx.stroke();
  const size = Math.round(h * 0.34);
  const gap = Math.round(size * 0.25);
  let x = 28;
  for (const name of icons) {
    const img = iconImage(name, onIconLoad);
    if (img.complete && img.naturalWidth) ctx.drawImage(img, x, (h - size) / 2, size, size);
    x += size + gap;
  }
  if (icons.length) {
    // the | divider after the icons
    ctx.beginPath();
    ctx.moveTo(x + 1.5, h * 0.22);
    ctx.lineTo(x + 1.5, h * 0.78);
    ctx.stroke();
  }
  const left = icons.length ? x + gap + 3 : 20;
  const mid = (left + w - 20) / 2;
  const room = w - 20 - left;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  // a line's glyphs centred on y (their measured box, so text and icons share the middle)
  const centred = (text, y) => {
    const m = ctx.measureText(text);
    ctx.fillText(text, mid, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2, room);
  };
  ctx.fillStyle = color;
  ctx.font = `700 ${mainPx}px system-ui, sans-serif`;
  centred(lines[0], lines[1] ? h * 0.38 : h / 2);
  if (lines[1]) {
    ctx.fillStyle = 'rgba(232, 236, 246, 0.75)';
    ctx.font = '500 38px system-ui, sans-serif';
    centred(lines[1], h * 0.76);
  }
}
