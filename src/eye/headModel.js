// The head as the camera's picture shows it (headPicture.js): a spheroid shown as three rings (the
// front one bold) and its outline as seen, an oval for each eye (closing with the lids), the nose, a
// cone the way the face points, and the mouth, an oval that opens and stretches with it. Sizes in cm,
// in the head's own axes (x across, y up, z forward, about the face model's origin).

const NOSE_R = 1.5; // the nose's cone: its base's radius
const HEAD = [8, 11.5, 10]; // (the whole head's half-sizes, about its middle)
// the head's middle against the face model's origin: set back, so its front is about the forehead's
// (the nose's tip, 6 cm in front, stands out of it: 4.5 cm back, the head sat too far forward on the face)
const HEAD_AT = [0, 0, -6.5];
const NOSE_OUT = 4.5; // the nose's cone: how far its tip stands out of the head's surface (cm), its base on that surface

const sub = (a, b) => a.map((v, k) => v - b[k]);
const mid = (a, b) => a.map((v, k) => (v + b[k]) / 2);
const len = (a) => Math.hypot(...a);

// where the picture's fit to the face puts the face model's origin's place: the head's middle as it was
// first placed (HEAD_AT before it was set back) and the face's middle against that (a little below and
// in front). The eyes, nose and mouth are drawn from it, as measured; the head about HEAD_AT.
export const FACE_AT = [0, -0.6, 2.75];
export const FIT_AT = [0, 0, -4.5];

/**
 * The nose's cone: { base (on the head's surface), tip (NOSE_OUT out from it, along the head's
 * forward) }, at the measured nose's height (`parts`; across, on the head's middle, where a nose is).
 */
function noseCone(parts) {
  const y = parts.nose[1];
  const z = HEAD_AT[2] + HEAD[2] * Math.sqrt(Math.max(0, 1 - ((y - HEAD_AT[1]) / HEAD[1]) ** 2));
  return { base: [0, y, z], tip: [0, y, z + NOSE_OUT] };
}

/**
 * `parts` with the eyes and mouth moved across together so the eyes' middle is on the head's (x = 0):
 * what's measured off it is the measuring's error (a face is symmetric), not the face. Their shapes, as measured.
 */
function centred(parts) {
  const corners = parts.eyes.flatMap((e) => e.corners);
  const dx = corners.reduce((sum, c) => sum + c[0], 0) / corners.length;
  const shift = (p) => [p[0] - dx, p[1], p[2]];
  const moved = (pair) => pair.map(shift);
  return {
    ...parts,
    eyes: parts.eyes.map((e) => ({ corners: moved(e.corners), lids: moved(e.lids) })),
    mouth: { corners: moved(parts.mouth.corners), lips: moved(parts.mouth.lips) },
  };
}

/** The convex hull of 2D points ([[x, y]]), in order round it (Andrew's monotone chain). */
function hull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => {
    const out = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out.at(-2), out.at(-1), q) <= 0) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half(p.reverse())];
}

/**
 * The head's outline as seen (the spheroid's outer envelope): its surface sampled, each point put on
 * the screen by `project` (the head's own [x, y, z] cm → [x, y]), the hull of them.
 */
export function headEnvelope(project) {
  const pts = [];
  for (let i = -6; i <= 6; i++) {
    const phi = (i / 6) * (Math.PI / 2);
    for (let j = 0; j < 24; j++) {
      const th = (j / 24) * Math.PI * 2;
      pts.push(project([HEAD_AT[0] + HEAD[0] * Math.cos(phi) * Math.cos(th), HEAD_AT[1] + HEAD[1] * Math.sin(phi), HEAD_AT[2] + HEAD[2] * Math.cos(phi) * Math.sin(th)]));
    }
  }
  return hull(pts);
}

/**
 * Draws the head on `g` through `project` (the head's own [x, y, z] cm → [x, y, depth] on the canvas).
 * `rgb`: its colour ('r, g, b'); `lost`: out of sight (dotted); `parts`: the face's, as measured
 * (tracker.js); `px`: line widths' scale (the canvas's pixels).
 */
export function drawHeadModel(g, project, { rgb, lost = false, parts: raw, px = 1 }) {
  const parts = centred(raw);
  const dash = lost ? [2 * px, 4 * px] : [];
  const stroke = (pts, colour, width, closed = true) => {
    g.strokeStyle = colour;
    g.lineWidth = width * px;
    g.setLineDash(dash);
    g.beginPath();
    pts.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])));
    if (closed) g.closePath();
    g.stroke();
  };
  // a closed line on the head's surface, its far side (deeper than the head's middle) dashed
  const ref = project(HEAD_AT)[2];
  const surface = (pts, colour, width) => {
    if (lost) return stroke(pts, colour, width);
    const far = pts.map((q, i) => (q[2] + pts[(i + 1) % pts.length][2]) / 2 > ref);
    g.strokeStyle = colour;
    g.lineWidth = width * px;
    for (const back of [false, true]) {
      g.setLineDash(back ? [3 * px, 3 * px] : []);
      g.beginPath();
      pts.forEach((q, i) => {
        if (far[i] !== back) return;
        const n = pts[(i + 1) % pts.length];
        if (i === 0 || far[i - 1] !== back) g.moveTo(q[0], q[1]);
        g.lineTo(n[0], n[1]);
      });
      g.stroke();
    }
  };
  // an ellipse about `c` in the head's (a, b) plane (axis indices), radii ra, rb
  const ring = (c, a, b, ra, rb, n = 40) =>
    Array.from({ length: n }, (_, i) => {
      const t = (i / n) * Math.PI * 2;
      const l = [...c];
      l[a] += Math.cos(t) * ra;
      l[b] += Math.sin(t) * rb;
      return project(l);
    });
  // an ellipse about `c` along `u` (radius ra) and the face's other way, across it (rb): u in the head's x–y plane
  const oval = (c, u, ra, rb, n = 24) => {
    const ux = u[0] / (Math.hypot(u[0], u[1]) || 1);
    const uy = u[1] / (Math.hypot(u[0], u[1]) || 1);
    return Array.from({ length: n }, (_, i) => {
      const t = (i / n) * Math.PI * 2;
      const a = Math.cos(t) * ra;
      const b = Math.sin(t) * rb;
      return project([c[0] + ux * a - uy * b, c[1] + uy * a + ux * b, c[2]]);
    });
  };
  const [O, H] = [HEAD_AT, HEAD];
  surface(ring(O, 2, 1, H[2], H[1]), `rgba(${rgb}, 0.45)`, 1);
  surface(ring(O, 0, 2, H[0], H[2]), `rgba(${rgb}, 0.45)`, 1);
  surface(ring(O, 0, 1, H[0], H[1]), `rgba(${rgb}, 0.9)`, 1.5);
  stroke(headEnvelope(project), `rgba(${rgb}, 0.7)`, 1.2);
  const feature = `rgba(${rgb}, ${lost ? 0.6 : 1})`; // (the head's own colour: red with it, out of range)
  // (a part measured: an oval through its two corners, as tall as the gap between the other two)
  const measured = (corners, gap, least, n) => {
    const u = sub(corners[1], corners[0]);
    return oval(mid(...corners), u, len(u) / 2, Math.max(least, len(sub(gap[1], gap[0])) / 2), n);
  };
  for (const e of parts.eyes) stroke(measured(e.corners, e.lids, 0.02, 24), feature, 1.5);
  // (the mouth: wider as it's stretched, taller as it opens; a sliver, shut)
  stroke(measured(parts.mouth.corners, parts.mouth.lips, 0.15, 32), feature, 1.5);
  // the nose: a cone from the head's surface out along its forward
  const cone = noseCone(parts);
  const rim = ring(cone.base, 0, 1, NOSE_R, NOSE_R, 16);
  const tip = project(cone.tip);
  const faint = `rgba(${rgb}, ${lost ? 0.4 : 0.45})`; // (as faint and thin as the head's side rings)
  stroke(rim, faint, 1);
  for (let k = 0; k < rim.length; k += 4) stroke([rim[k], tip], faint, 1, false);
  g.setLineDash([]);
}
