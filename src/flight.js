// Flying somewhere (Location → Search): along the great circle from where you
// are, rising and coming down again, smoothly and quickly. The path in
// distance and height is van Wijk and Nuij's "smooth and efficient zooming
// and panning" (2003): the view's width w (here, the height you're at) and
// the distance gone u along an optimal path in (u, w), so you rise as far as
// the distance asks (but no higher than 100 km), cross it high up (fast),
// and come down at the end.
//
// Each frame the Earth's pose is set for the point reached: the ground there
// under the viewer, the world's scale making the viewer's height above the
// floor that height (so the menu's scale shows it too), the heading kept. At
// Scale 1:1 the world stays at real size and the viewer is raised instead.

const RHO = 1.42; // the curve's rise for its length (van Wijk and Nuij's ρ: √2 or so)
const CEILING = 1e5; // m: never higher than 100 km (eased into: the climb levels off below it)
const SOFTNESS = 4; // how gently it levels off (higher: flatter, nearer the ceiling)
const PACE = 0.8; // s for a path's seeming length (view widths, and changes of height), square-rooted: longer flights go faster
const SECONDS = [1.5, 8]; // shortest and longest
const MIN_HEIGHT = 2; // m
const SAMPLES = 2048;
const CLIMB = 6; // a change of height counts this much more than going along: climbing and coming down get their time, even on a long flight

/** Smoothly from 0 to 1, still at both ends, and no jolt as it starts or stops (smootherstep). */
const ease = (t) => t * t * t * (t * (6 * t - 15) + 10);

export class Flight {
  /**
   * From the pose's place (`from`: { lat, lon } rad, `h0` m above the
   * ground) to `to` ({ lat, lon } rad, `h1` m), keeping `heading` (rad);
   * `eye`: the viewer's height above the floor (world m).
   *
   * The path: van Wijk and Nuij's in (u, w), its height eased under
   * CEILING, then timed by how far it seems to go (each step's distance in
   * view widths, and its change of height, as doublings), so it moves at an
   * even apparent speed, easing in and out at the ends.
   */
  constructor(from, h0, to, h1, heading, eye) {
    this.from = toUnit(from.lat, from.lon);
    this.to = toUnit(to.lat, to.lon);
    this.angle = Math.acos(Math.min(1, Math.max(-1, dot(this.from, this.to)))); // rad round the Earth
    this.heading = heading;
    this.eye = eye;
    const w0 = Math.max(MIN_HEIGHT, h0);
    const w1 = Math.max(MIN_HEIGHT, h1);
    const ceiling = Math.max(CEILING, w0, w1); // (starting higher, from the whole globe: no lower than that)
    const u1 = this.angle * 6371000; // m along the ground
    this.u1 = u1;
    const path = idealPath(w0, w1, u1);
    // the height eased under the ceiling (the ends kept where they are), and how far each point seems from the start
    const cap = (w) => w / (1 + (w / ceiling) ** SOFTNESS) ** (1 / SOFTNESS);
    const capped = (i, w) => {
      const f = i / SAMPLES;
      const ends = (1 - f) * (w0 / cap(w0)) + f * (w1 / cap(w1)); // (so it starts at w0 and ends at w1 exactly)
      return cap(w) * ends;
    };
    this.u = new Float64Array(SAMPLES + 1);
    this.w = new Float64Array(SAMPLES + 1);
    this.c = new Float64Array(SAMPLES + 1);
    for (let i = 0; i <= SAMPLES; i++) {
      const p = path(i / SAMPLES);
      this.u[i] = Math.min(u1, Math.max(0, p.u));
      this.w[i] = Math.max(MIN_HEIGHT, capped(i, p.w));
      if (i) {
        const du = (this.u[i] - this.u[i - 1]) / Math.sqrt(this.w[i] * this.w[i - 1]);
        const dl = (CLIMB * Math.log(this.w[i] / this.w[i - 1])) / RHO;
        this.c[i] = this.c[i - 1] + Math.hypot(du, dl);
      }
    }
    this.u[SAMPLES] = u1;
    this.w[SAMPLES] = w1;
    const length = this.c[SAMPLES];
    this.duration = Math.min(SECONDS[1], Math.max(SECONDS[0], PACE * Math.sqrt(length)));
    this.t = 0;
    this.i = 0;
    this.done = false;
  }

  /** The point `k` (0 to 1) of the way along, by how far it seems: { u (m along), w (height, m) }. */
  at(k) {
    const target = k * this.c[SAMPLES];
    let i = this.i;
    while (i < SAMPLES - 1 && this.c[i + 1] < target) i++;
    while (i > 0 && this.c[i] > target) i--;
    this.i = i;
    const span = this.c[i + 1] - this.c[i];
    const f = span > 0 ? Math.min(1, Math.max(0, (target - this.c[i]) / span)) : 1;
    return { u: this.u[i] + f * (this.u[i + 1] - this.u[i]), w: Math.exp(Math.log(this.w[i]) + f * Math.log(this.w[i + 1] / this.w[i])) };
  }

  /** Moves on `dt` s and sets `pose` there; `groundAt(lat, lon)`: the ground's height (m) or null. */
  step(pose, dt, groundAt) {
    this.t = Math.min(this.duration, this.t + dt);
    const k = ease(this.t / this.duration);
    const { u, w } = k >= 1 ? { u: this.u1, w: this.w[SAMPLES] } : this.at(k);
    const f = this.u1 > 0 ? Math.min(1, Math.max(0, u / this.u1)) : 1;
    const { lat, lon } = slerp(this.from, this.to, this.angle, f);
    const height = Math.max(MIN_HEIGHT, w);
    if (!pose.realScale) pose.scale = this.eye / height;
    const ground = groundAt(lat, lon) ?? 0;
    pose.setLocation(lat, lon, this.heading, pose.anchor.set(pose.head.x, 0, pose.head.z), ground);
    if (pose.realScale) pose.liftTo(height); // (Scale 1:1: the world kept at real size, you raised over it)
    if (k >= 1) this.done = true;
  }
}

/** Van Wijk and Nuij's optimal path from (0, w0) to (u1, w1): a function of f (0 to 1 along its length) to { u, w }. */
function idealPath(w0, w1, u1) {
  if (u1 < 1e-3 * Math.min(w0, w1)) {
    // (as good as there: only the height changes, exponentially)
    return (f) => ({ u: f * u1, w: w0 * (w1 / w0) ** f });
  }
  const r = (i) => {
    const b = (w1 * w1 - w0 * w0 + (i ? -1 : 1) * RHO ** 4 * u1 * u1) / (2 * (i ? w1 : w0) * RHO * RHO * u1);
    return Math.log(Math.sqrt(b * b + 1) - b);
  };
  const r0 = r(0);
  const S = (r(1) - r0) / RHO;
  const coshR0 = Math.cosh(r0);
  return (f) => {
    const s = f * S;
    return {
      u: (w0 / (RHO * RHO)) * (coshR0 * Math.tanh(RHO * s + r0) - Math.sinh(r0)),
      w: (w0 * coshR0) / Math.cosh(RHO * s + r0),
    };
  };
}

/** How high to look at a place `km` across (m): it fills most of the view. */
export function heightFor(km) {
  return Math.min(CEILING, Math.max(1500, km * 1000 * 1.1));
}

function toUnit(lat, lon) {
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The point `f` of the way from a to b (unit vectors, `angle` apart) on the great circle: { lat, lon } rad. */
function slerp(a, b, angle, f) {
  let p;
  if (angle < 1e-9) p = b;
  else {
    const s = Math.sin(angle);
    const x = Math.sin((1 - f) * angle) / s;
    const y = Math.sin(f * angle) / s;
    p = [x * a[0] + y * b[0], x * a[1] + y * b[1], x * a[2] + y * b[2]];
  }
  return { lat: Math.asin(Math.max(-1, Math.min(1, p[2]))), lon: Math.atan2(p[1], p[0]) };
}
