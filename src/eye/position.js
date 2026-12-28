// Where the head is, from the tracker's frames (tracker.js): whether it's where the camera can follow
// it, and home, the place and facing Set Home Position keeps (per camera).
// In the camera's space (cm): x to the player's left, y up, z toward the player (negative).

import { read, write } from './store.js';

export const NEAREST = 30; // (nearer, or farther than FARTHEST, the tracker loses accuracy)
export const FARTHEST = 120;
const EDGE = 0.1; // the eyes (at the bottom, the chin) within this share of the picture's edge: near its edge

const HOME_KEY = 'eyeSeat';
const FOV_KEY = 'cameraFov';

/** The camera's field of view, corner to corner (degrees), as webcams' specifications give it. */
export const CAMERA_FOV = Object.freeze({ min: 30, max: 120, step: 1, default: 78 });

export function loadFov() {
  const fov = read(FOV_KEY);
  return Number.isFinite(fov) ? Math.min(CAMERA_FOV.max, Math.max(CAMERA_FOV.min, fov)) : CAMERA_FOV.default;
}
export const saveFov = (fov) => write(FOV_KEY, fov);

/**
 * How much farther the head is than MediaPipe makes it, for a camera's diagonal `fov` and picture
 * `aspect`: it places the head as if the camera saw 63° up and down, and a narrower one shows the face
 * bigger (so nearer).
 */
export const depthScale = (fov, aspect = 16 / 9) => (Math.tan((63 * Math.PI) / 360) * Math.hypot(aspect, 1)) / Math.tan((fov * Math.PI) / 360);

/**
 * `camera`'s (a deviceId) home as set, or null: { place (cm), forward (the way the face pointed, a unit
 * vector; none in one kept from before), outline (the face's), envelope (the head's outline in the
 * picture, shares of it), fov (Camera FoV then) }.
 */
export const loadHome = (camera) => (camera && read(HOME_KEY)?.[camera]) || null;
export const saveHome = (camera, home) => write(HOME_KEY, { ...read(HOME_KEY), [camera]: home });

/** Where `home` is (cm) with Camera FoV `fov` now: its distance rescaled from the one it was set with. */
export function homePlace(home, fov) {
  if (!home?.place) return null;
  const aspect = home.outline?.aspect ? 1 / home.outline.aspect : undefined;
  const k = home.fov ? depthScale(fov, aspect) / depthScale(home.fov, aspect) : 1;
  return [home.place[0], home.place[1], home.place[2] * k];
}

/** Whether the face's `outline` sits in `home`'s: its middle within 40% of the face's half-width, its size within 12%. */
export function atHome(outline, home) {
  const s = home?.outline;
  if (!outline || !s) return false;
  const dx = outline.x - s.x;
  const dy = (outline.y - s.y) * (s.aspect ?? 9 / 16);
  return Math.hypot(dx, dy) < 0.4 * s.rx && Math.abs(outline.rx / s.rx - 1) < 0.12;
}

/**
 * How near the picture's edge the face in `latest` (a frame with one) is: 0, farther in than EDGE, rising
 * to 1 at the edge itself. By the eyes, but at the bottom the chin: the face is lost there with the
 * eyes still well inside.
 */
export function edgeNearness({ outline: o, points }) {
  const chin = o.y + (o.ry * Math.cos(o.angle)) / o.aspect; // (ry's a share of the width)
  const gap = Math.min(1 - chin, ...points.flatMap((p) => [p.x, 1 - p.x, p.y, 1 - p.y]));
  return Math.min(1, Math.max(0, 1 - gap / EDGE));
}

/** How the head in `latest` stands: { outside ('close', 'far' or null: past the tracker's limits), edge (near the picture's edge) }, or null with no face. */
export function headCheck(latest) {
  if (!latest?.face) return null;
  const d = -latest.place[2];
  return { outside: d < NEAREST ? 'close' : d > FARTHEST ? 'far' : null, edge: edgeNearness(latest) > 0 };
}

/** The head's colour ('r, g, b') for `check` (headCheck's): red out of sight or out of range, amber near the picture's edge, else green. */
export const headColour = (check) => (!check || check.outside ? '255, 110, 96' : check.edge ? '255, 200, 90' : '79, 216, 168');

/** "Move closer to the camera", …: the way to move for `check`, in words (null if none). */
export function movesText(check) {
  const words = [
    check?.outside && (check.outside === 'close' ? 'back from the camera' : 'closer to the camera'),
    check?.edge && 'toward the middle of the picture',
  ].filter(Boolean);
  return words.length ? `Move ${words.join(' and ')}` : null;
}
