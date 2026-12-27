// The Header Label (threejs-ui README → Header Label): the app's one-line status, top middle windowed
// (`.header-label`, HeaderLabel in App.jsx) and on a plaque low in front of the chest in XR. Its left
// side holds the mode icons (`headerIcons`): the View Mode's, then, where the app has them, Orbit's
// (User / Object), the input last touched's (mouse, touch screen, gamepad, XR controllers), Gyro Turning's, Head
// Turning's and Head Tracking's, each only while it's active.
// Its right side, the app's own text.
//
// Shift: where an app's Shift + drag gives the other orbit mode, the Orbit icon shows the other one
// while Shift is held, the mouse and keyboard being the input (`shownOrbit`).
import { iconSvg } from './Icon.jsx';
import { getLastInput } from './controlsGuide.js';
import { ui } from './theme.js';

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

/** Each input's icon, by controlsGuide.js's names for them. */
const INPUT_ICONS = { mk: 'inputMouse', touch: 'inputTouch', pad: 'inputPad', xr: 'inputXR' };

/**
 * The Header Label's icons, in order: { view (its View Mode icon), orbit (true: Object, false: User, null: none),
 * input (the one last touched, getLastInput's; null: none), gyro, headTurning, headTracking (each shown only when true) } → icon names.
 */
export function headerIcons({ view, orbit = null, input = null, gyro = false, headTurning = false, headTracking = false }) {
  return [
    view,
    orbit == null ? null : orbit ? 'orbitObject' : 'orbitUser',
    INPUT_ICONS[input],
    gyro && 'gyroOn',
    headTurning && 'eyeOn',
    headTracking && 'headOn',
  ].filter(Boolean);
}

const images = new Map(); // the text's colour and icon name -> Image, loading or loaded

/** Icon `name` as an image for a canvas, in the theme's text colour; `onLoad` once it's ready, if it isn't yet. */
function iconImage(name, onLoad) {
  const key = `${ui.text} ${name}`;
  let img = images.get(key);
  if (!img) {
    img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSvg(name, ui.text))}`;
    images.set(key, img);
  }
  if (!img.complete && onLoad) img.addEventListener('load', onLoad, { once: true });
  return img;
}

/**
 * The XR Header Label drawn on `canvas` (a plaque): a rounded panel in the theme's colours, `icons` down its left side in a row,
 * and `lines` ([main, second?]) centred in the rest, `color` the main line's. `onIconLoad`: called when an icon
 * that wasn't ready yet has loaded (draw again then). Or `parts` ([text, …], `mainPx` high) in place of `lines`: all in
 * one line with a | divider between, the panel only as wide as they need, in the middle of the canvas; returns where
 * each part is, [[from, to], …] (0 to 1 across the canvas).
 */
export function drawHeaderLabel(canvas, { icons = [], lines, parts, color = ui.text, mainPx = 64 }, onIconLoad) {
  // (the windowed label's look, physics-sandbox's: its fill, its --border outline, --text, the | divider)
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (parts) return drawInOneLine(ctx, w, h, { icons, parts, color, mainPx }, onIconLoad);
  ctx.beginPath();
  ctx.roundRect(4, 4, w - 8, h - 8, 28);
  ctx.fillStyle = ui.label;
  ctx.fill();
  ctx.strokeStyle = ui.border;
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
    ctx.fillStyle = ui.muted;
    ctx.font = '500 38px system-ui, sans-serif';
    centred(lines[1], h * 0.76);
  }
}

function drawInOneLine(ctx, w, h, { icons, parts, color, mainPx }, onIconLoad) {
  const size = Math.round(mainPx * 1.25);
  const pad = Math.round(mainPx * 0.65); // (each side of a divider, and inside the panel's ends)
  const gap = Math.round(size * 0.25);
  ctx.font = `600 ${mainPx}px system-ui, sans-serif`;
  const widths = parts.map((t) => ctx.measureText(t).width);
  const iconsW = icons.length ? icons.length * (size + gap) - gap : 0;
  const cells = [...(icons.length ? [iconsW] : []), ...widths];
  const full = cells.reduce((a, b) => a + b, 0) + 2 * pad * cells.length;
  const k = Math.min(1, (w - 8) / full); // (too long for the canvas: all of it smaller)
  ctx.save();
  ctx.translate((w - full * k) / 2, h / 2);
  ctx.scale(k, k);
  ctx.beginPath();
  ctx.roundRect(0, -h / 2 + 4, full, h - 8, 24);
  ctx.fillStyle = ui.label;
  ctx.fill();
  ctx.strokeStyle = ui.border;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const base = ctx.measureText('H').actualBoundingBoxAscent / 2; // (one baseline for them all, the capitals in the middle)
  const places = [];
  let x = 0;
  cells.forEach((width, i) => {
    if (i) {
      ctx.beginPath();
      ctx.moveTo(x, -h * 0.28);
      ctx.lineTo(x, h * 0.28);
      ctx.stroke();
    }
    if (icons.length && i === 0) {
      icons.forEach((name, j) => {
        const img = iconImage(name, onIconLoad);
        if (img.complete && img.naturalWidth) ctx.drawImage(img, pad + j * (size + gap), -size / 2, size, size);
      });
    } else {
      const text = parts[places.length];
      ctx.fillStyle = color;
      ctx.fillText(text, x + pad, base);
      places.push([x, x + width + 2 * pad].map((v) => ((w - full * k) / 2 + v * k) / w));
    }
    x += width + 2 * pad;
  });
  ctx.restore();
  return places;
}
