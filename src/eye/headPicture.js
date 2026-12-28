// The camera's picture as the Camera Tracking panel shows it (mirrored, as a mirror is): the head drawn
// over it (headModel.js), home a dashed outline, and where Head Turning takes the face to point a blue
// ring. And the head's outline in the picture, for home and for the warning (headWatch.js).

import { FACE_AT, FIT_AT, drawHeadModel, headEnvelope } from './headModel.js';
import { atHome, headCheck, headColour } from './position.js';

// the face's landmarks against the head (cm): half the forehead-to-chin height (FACE_AT: headModel.js)
const FACE_HALF = 8.5;

/**
 * The head's projection into the picture for `latest`, the picture drawn `w` × `h`: a point in the
 * head's own axes (cm) to [x, y, depth]. Fitted to the face as the picture shows it (its landmarks'
 * middle and height), not through MediaPipe's own camera, whose place for the head drifts from the face.
 */
function headProjector({ outline: o, rotation: R }, w, h) {
  const S = (o.ry * w) / (FACE_HALF * Math.max(0.5, Math.hypot(R[3], R[4]))); // (pixels per cm)
  return (l) => {
    const m = l.map((v, k) => v - FIT_AT[k] - FACE_AT[k]);
    const v = [0, 1, 2].map((k) => R[k] * m[0] + R[3 + k] * m[1] + R[6 + k] * m[2]);
    return [o.x * w + v[0] * S, o.y * h - v[1] * S, -v[2]]; // (its depth: the camera looks along -z)
  };
}

/** The head's outline in the camera's picture (`vw` × `vh`) for `latest` (a frame with a face): [[u, v]], shares of it (u across the raw picture, v down). */
export const headOutline = (latest, vw, vh) => headEnvelope(headProjector(latest, vw, vh)).map(([x, y]) => [x / vw, y / vh]);

/**
 * Draws `video` on the canvas `c` (at its box's own size), with the head as in `latest`, or as in `last`
 * (the last frame with a face), dotted, while it's out of sight; `home` (position.js) or null; `turn`
 * (head.js) or null.
 */
export function drawHeadPicture(c, video, latest, last, home, turn) {
  const r = devicePixelRatio;
  const w = Math.round(c.clientWidth * r);
  const h = Math.round(c.clientHeight * r);
  if (c.width !== w || c.height !== h) [c.width, c.height] = [w, h];
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  if (video.readyState < 2) return;
  g.save();
  g.translate(w, 0);
  g.scale(-1, 1);
  g.drawImage(video, 0, 0, w, h); // (the box keeps the picture's aspect)
  if (home?.envelope?.length) {
    const at = Boolean(latest?.face && atHome(latest.outline, home));
    g.strokeStyle = at ? 'rgba(232, 236, 242, 0.9)' : 'rgba(232, 236, 242, 0.45)';
    g.lineWidth = at ? 3 : 2;
    g.setLineDash(at ? [] : [8, 7]);
    g.beginPath();
    home.envelope.forEach(([u, v], i) => (i ? g.lineTo(u * w, v * h) : g.moveTo(u * w, v * h)));
    g.closePath();
    g.stroke();
    g.setLineDash([]);
  }
  if (last) drawHeadModel(g, headProjector(last, w, h), { rgb: headColour(headCheck(latest)), lost: !latest?.face, parts: last.parts, px: 1.5 * r });
  g.restore();
  if (turn) {
    const edge = 14 * r;
    g.strokeStyle = 'rgba(90, 160, 255, 0.95)';
    g.lineWidth = 3 * r;
    g.beginPath();
    g.arc(w / 2 + turn.x * (w / 2 - edge), h / 2 - turn.y * (h / 2 - edge), 11 * r, 0, Math.PI * 2);
    g.stroke();
  }
}
