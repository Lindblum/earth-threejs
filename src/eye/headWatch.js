// The warning that the head is leaving the camera's picture, over the scene (HeadGuide.jsx): the
// head's outline, dashed, where it is in the picture (mirrored, the picture's edges on the view's).
// Orange, and clearer the nearer the edge; once out of sight it stays where it was, red.

import { headOutline } from './headPicture.js';
import { edgeNearness } from './position.js';

const ORANGE = '#ff9a3c';
const RED = '#ff6e60'; // (as the head's out of range: position.js)
const LOST_MS = 300; // (a frame or two without a face isn't out of sight)
const STALE_MS = 500; // a frame older than this is no longer where the head is
const GLIDE_S = 0.05; // the 30 Hz camera's steps glided over

export class HeadWatch {
  constructor() {
    this.last = null; // the last outline: { x, y (its middle, shares of the view from its middle), shape, near }
    this.shown = null; // its middle as drawn, glided
    this.seenAt = 0;
    this.time = -1;
    this.t = 0;
  }

  /**
   * What to draw now (performance.now(), ms), or null: { x, y, shape ([x, y] about it, shares of the
   * view's height), alpha, colour }. `latest`: the tracker's frame; the picture `vw` × `vh`.
   */
  update(latest, now, vw, vh) {
    const dt = Math.min(0.1, (now - this.t) / 1000);
    this.t = now;
    if (latest?.face && now - latest.time < STALE_MS) {
      if (latest.time !== this.time) {
        const pts = headOutline(latest, vw, vh);
        const u = pts.reduce((sum, p) => sum + p[0], 0) / pts.length;
        const v = pts.reduce((sum, p) => sum + p[1], 0) / pts.length;
        this.last = { x: 0.5 - u, y: v - 0.5, shape: pts.map((p) => [((u - p[0]) * vw) / vh, p[1] - v]), near: edgeNearness(latest) };
        this.time = latest.time;
      }
      this.seenAt = now;
    }
    if (!this.last) return null;
    const lost = now - this.seenAt > LOST_MS;
    if (!lost && !this.last.near) {
      this.shown = null;
      return null;
    }
    const { x, y, shape, near } = this.last;
    const a = 1 - Math.exp(-dt / GLIDE_S);
    this.shown = this.shown ? { x: this.shown.x + (x - this.shown.x) * a, y: this.shown.y + (y - this.shown.y) * a } : { x, y };
    return { ...this.shown, shape, alpha: lost ? 1 : near, colour: lost ? RED : ORANGE };
  }
}

/** Draws `guide` (HeadGuide's) about the view's middle (where `g` stands, in CSS pixels), the view `w` × `h`. */
export function drawHeadGuide(g, { x, y, shape, alpha, colour }, w, h) {
  g.save();
  g.globalAlpha = alpha;
  g.strokeStyle = colour;
  g.shadowColor = 'rgba(0, 0, 0, 0.7)';
  g.shadowBlur = 4;
  g.lineWidth = 3;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.setLineDash([12, 12]);
  g.beginPath();
  shape.forEach(([dx, dy], i) => (i ? g.lineTo(x * w + dx * h, y * h + dy * h) : g.moveTo(x * w + dx * h, y * h + dy * h)));
  g.closePath();
  g.stroke();
  g.restore();
}
