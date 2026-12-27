import * as THREE from 'three';
import { ringSpan } from './rings.js';
import { EARTH, SKY, SUN, WORLDS, emptySpace, bodyCentre, bodyToEcef, bodyTurn, ecefToBody, planetOf, turnFromEcef } from './bodies.js';
import { sky } from './sky.js';
import { SKY_LY, skyCamera } from './EarthPose.js';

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
// floor that height (so the menu's scale shows it too). The view keeps its
// angle to the way you're going, turned evenly on the way to the heading to
// land with (not held to north, which whirls round near a pole). At
// Scale 1:1 the world stays at real size and the viewer is raised instead.

const RHO = 1.42; // the curve's rise for its length (van Wijk and Nuij's ρ: √2 or so)
const CEILING = 1e5; // m: never higher than 100 km (eased into: the climb levels off below it)
const SOFTNESS = 4; // how gently it levels off (higher: flatter, nearer the ceiling)
const PACE = 0.8; // s for a path's seeming length (view widths, and changes of height), square-rooted: longer flights go faster
const SECONDS = [1.5, 8]; // shortest and longest
const MIN_HEIGHT = 2; // m
const SAMPLES = 2048;
const STEPS = 512; // the flight in time: so many steps, and...
const ROUNDED_S = 0.5; // ...its corners (from climbing to crossing, and down again) rounded over this long either way (s; a quarter of a short flight at most)
const GROUND_EASE = 4; // per second: the ground's height, as its tiles load and as you cross it, eased into the flight's own
const CLIMB = 6; // a change of height counts this much more than going along: climbing and coming down get their time, even on a long flight

/** Smoothly from 0 to 1, still at both ends, and no jolt as it starts or stops (smootherstep). */
const ease = (t) => t * t * t * (t * (6 * t - 15) + 10);

const LEVEL_BY = 0.6; // (of its time) a flight setting off with the view not level has levelled it
export class Flight {
  /**
   * From the pose's place (`from`: { lat, lon } rad, `h0` m above the
   * ground) to `to` ({ lat, lon } rad, `h1` m), keeping `heading` (rad);
   * `eye`: the viewer's height above the floor (world m). Options: `radius`, the body's (m);
   * `pitch`, the window's tilt to land with (rad), or null to leave it; `aim`, a place to have in
   * the middle of the view on landing ({ lat, lon (rad), down (rad), ground (m, if known) }:
   * `to` is then worked out, short of it); `heading1`, the heading to land with (rad).
   *
   * The path: van Wijk and Nuij's in (u, w), its height eased under
   * CEILING, then timed by how far it seems to go (each step's distance in
   * view widths, and its change of height, as doublings), so it moves at an
   * even apparent speed, easing in and out at the ends.
   */
  constructor(from, h0, to, h1, heading, eye, { radius = EARTH.radius, pitch = null, aim = null, heading1 = null } = {}) {
    this.pitch = pitch; // (the window's tilt to land with, eased to from the start's; null: left as it is)
    this.pitch0 = null;
    this.heading1 = heading1; // (the heading to land with, eased to; null: `heading` kept)
    this.radius = radius;
    this.h1 = h1;
    // (a place to look at, not land over: { lat, lon (rad), down (rad below the horizon) }; the landing short of it, put again as its ground's height is known)
    this.aim = aim;
    this.aimGround = null; // (the ground's height used: where you look, and where you land)
    this.landGround = null;
    if (aim) to = landingFor(aim.lat, aim.lon, heading, radius + (aim.ground ?? 0) + h1, aim.down, radius + (aim.ground ?? 0));
    this.landing = to;
    this.from = toUnit(from.lat, from.lon);
    this.to = toUnit(to.lat, to.lon);
    this.angle = Math.acos(Math.min(1, Math.max(-1, dot(this.from, this.to)))); // rad round the Earth
    this.heading = heading;
    this.eye = eye;
    const w0 = Math.max(MIN_HEIGHT, h0);
    const w1 = Math.max(MIN_HEIGHT, h1);
    const ceiling = Math.max(CEILING, w0, w1); // (starting higher, from the whole globe: no lower than that)
    const u1 = this.angle * radius; // m along the ground (the body's: the Earth's, or the Moon's)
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
    this.course = this.rounded();
  }

  /** The flight by time, its corners rounded: { u, w } at each of STEPS + 1 even times. */
  rounded() {
    const half = Math.min(ROUNDED_S, this.duration / 4) / this.duration; // (of the way, in time)
    const n = Math.max(1, Math.round((half * STEPS) / 2));
    // (the flight itself between, still for `half` at each end: rounded, it starts and stops there exactly)
    let u = new Float64Array(STEPS + 1);
    let w = new Float64Array(STEPS + 1);
    for (let i = 0; i <= STEPS; i++) {
      const p = this.at(ease(Math.min(1, Math.max(0, (i / STEPS - half) / (1 - 2 * half)))));
      u[i] = p.u;
      w[i] = Math.log(p.w);
    }
    const mean = (a) => a.map((_, i) => {
      let sum = 0;
      for (let j = -n; j <= n; j++) sum += a[Math.min(STEPS, Math.max(0, i + j))];
      return sum / (2 * n + 1);
    });
    for (let pass = 0; pass < 2; pass++) [u, w] = [mean(u), mean(w)];
    return { u, w };
  }

  /** The point at time `f` (0 to 1): { u (m along), w (height, m) }. */
  when(f) {
    const { u, w } = this.course;
    const i = Math.min(STEPS - 1, Math.floor(f * STEPS));
    const g = f * STEPS - i;
    return { u: u[i] + g * (u[i + 1] - u[i]), w: Math.exp(w[i] + g * (w[i + 1] - w[i])) };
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
    const near = 1 - Math.exp(-GROUND_EASE * dt);
    if (this.aim) {
      // (the ground's height where you're looking, and where you land, h1 over it, as its tiles load: the landing put again, eased to it)
      const g = groundAt(this.aim.lat, this.aim.lon);
      const gl = groundAt(this.landing.lat, this.landing.lon) ?? g;
      if (g != null) {
        this.aimGround ??= this.aim.ground ?? 0;
        this.landGround ??= this.aim.ground ?? 0;
        if (Math.abs(g - this.aimGround) > AIM_STEP || Math.abs(gl - this.landGround) > AIM_STEP) {
          this.aimGround += (g - this.aimGround) * near;
          this.landGround += (gl - this.landGround) * near;
          const to = (this.landing = landingFor(this.aim.lat, this.aim.lon, this.heading, this.radius + this.landGround + this.h1, this.aim.down, this.radius + this.aimGround));
          this.to = toUnit(to.lat, to.lon);
          this.angle = Math.acos(Math.min(1, Math.max(-1, dot(this.from, this.to))));
        }
      }
    }
    this.t = Math.min(this.duration, this.t + dt);
    const k = ease(this.t / this.duration);
    const { u, w } = k >= 1 ? { u: this.u1, w: this.w[SAMPLES] } : this.when(this.t / this.duration);
    const f = this.u1 > 0 ? Math.min(1, Math.max(0, u / this.u1)) : 1;
    const { lat, lon } = slerp(this.from, this.to, this.angle, f);
    const height = Math.max(MIN_HEIGHT, w);
    if (!pose.realScale) pose.scale = this.eye / height;
    if (this.pitch != null) {
      this.pitch0 ??= pose.pitch;
      pose.pitch = this.pitch0 + (this.pitch - this.pitch0) * k;
    }
    const ground = groundAt(lat, lon);
    this.ground = this.ground == null || ground == null ? (ground ?? this.ground) : this.ground + (ground - this.ground) * near;
    const slant = this.slant === undefined ? pose.q.clone() : null;
    pose.setLocation(lat, lon, this.headingAt(f, lat, lon, k), pose.anchor.set(pose.head.x, 0, pose.head.z), this.ground ?? 0);
    if (pose.realScale) pose.liftTo(height); // (Scale 1:1: the world kept at real size, you raised over it)
    if (slant) this.slant = slant.multiply(pose.q.clone().invert()).normalize(); // (not level as it set off, far from the world: see EarthPose.move)
    const left = 1 - THREE.MathUtils.smoothstep(this.t / this.duration, 0, LEVEL_BY);
    this.free = left > 0 && this.pitch != null && _qa.identity().angleTo(this.slant) > 0.02;
    if (this.free) {
      // (levelled on the way)
      _qa.identity().slerp(this.slant, left);
      const s = Math.sqrt(Math.max(0, 1 - _qa.w * _qa.w));
      if (s > 1e-6) pose.turnAboutAxis(pose.head, _va.set(_qa.x, _qa.y, _qa.z).divideScalar(s), 2 * Math.acos(Math.min(1, _qa.w)));
      Object.assign(pose.beneath, { lat, lon });
      pose.clearance = height * pose.scale;
    }
    if (k >= 1) this.done = true;
  }

  /** The heading at (lat, lon), `f` of the way along: its angle to the path as it was at the start, turned evenly (`k`) to the landing's. */
  headingAt(f, lat, lon, k) {
    const end = this.heading1 ?? this.heading;
    if (k >= 1) return end;
    if (this.angle < 1e-6) return this.heading + angleBetween(this.heading, end) * k;
    const start = slerp(this.from, this.to, this.angle, 0);
    const stop = slerp(this.from, this.to, this.angle, 1);
    const a0 = this.heading - bearingAt(this.from, this.to, start.lat, start.lon);
    const a1 = end - bearingAt(this.from, this.to, stop.lat, stop.lon);
    return bearingAt(this.from, this.to, lat, lon) + a0 + angleBetween(a0, a1) * k;
  }
}

/** The way the great circle from a to b (unit vectors) goes at its point (lat, lon), clockwise from north (rad). */
function bearingAt(a, b, lat, lon) {
  const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const p = toUnit(lat, lon);
  const t = [n[1] * p[2] - n[2] * p[1], n[2] * p[0] - n[0] * p[2], n[0] * p[1] - n[1] * p[0]];
  const east = -Math.sin(lon) * t[0] + Math.cos(lon) * t[1];
  const north = -Math.sin(lat) * Math.cos(lon) * t[0] - Math.sin(lat) * Math.sin(lon) * t[1] + Math.cos(lat) * t[2];
  return Math.atan2(east, north);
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

// Flying between worlds, the Earth, the Moon or another (a click on one in
// the sky, see Earth.jsx; Location → World, Search): up from where you are,
// swinging round toward the other body as you climb; across; and down to
// LAND_HEIGHT over the point clicked, level, looking ahead and down at it (or,
// to a place searched for or a view saved, as low as it's looked at from: `view`).
//
// One path all the way, with no joins to feel. The heights above the two
// bodies are a and b, a + b the way between them: ln(a / b) goes evenly from
// the start's to the landing's, so the height grows by the same share each
// moment as you leave, and shrinks so as you come. How far you've swung round
// a body goes by how high over it you are (never racing over the ground low
// down). The path about home passes into the one about the target around the
// middle, where they're all but the same.
//
// The view turns once: to the place you're going, which then stays in the
// middle of it all the way down. It isn't rolled on the way more than the
// path itself asks: the heading you land with is the one it comes to.
//
// Each frame the pose is set outright (Earth.jsx then leaves it be: `free`),
// from where the eye is (ECEF, the Earth's frame) and how the camera's turned
// there. Your home body (pose.body) changes as the target becomes the nearer;
// the world's scale makes the height above it the eye's height above the
// floor (at Scale 1:1, real size throughout).

const BODY_SECONDS = [5, 13]; // the shortest flight and the longest...
const BODY_PACE = [3.5, 0.22]; // ...: this long, and this much for each time the height grows or shrinks by e
const LAND_HEIGHT = 0.12; // the landing's height, of the body's radius (the Moon: 208 km; the Earth: 765 km)
const SWING_HEIGHT = 0.6; // of the body's radius: half swung round it at this height
const FACE_BY = 0.6; // the view's on the place you're going by this share of the time
const TURN_PACE = [2, 40]; // a flight takes at least so long (s), and this many degrees of turning a second besides
const KNOTS = 160; // the view's turn worked out at so many points along the path, ahead
const ROLL_TRIES = 4; // the landing's heading put so often, so the view comes to it unrolled

const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _qc = new THREE.Quaternion();
const _va = new THREE.Vector3();
const _vb = new THREE.Vector3();
const _vc = new THREE.Vector3();
const _arr3 = [0, 0, 0];

const AIM_STEP = 20; // m: the ground's height where a flight looks, changed by more than this, puts its landing again

/**
 * Where to land, the eye `eyeR` m from the body's centre, so that looking `down` rad below the
 * horizon, heading `heading`, the view's middle is on (lat, lon) (rad), its ground `groundR` m
 * from the centre: a little short of it, round the curve. { lat, lon }.
 */
export function landingFor(lat, lon, heading, eyeR, down, groundR) {
  return behindOn(lat, lon, heading, sightAngle(groundR, eyeR - groundR, down) * groundR, groundR);
}

/** The turn (rad, -π to π) from heading `a` to `b`. */
const angleBetween = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** The point `m` m back from (lat, lon) (rad) on a sphere of `radius`, against `heading` (rad, clockwise from north): { lat, lon }. */
export function behindOn(lat, lon, heading, m, radius) {
  const d = m / radius;
  const b = heading + Math.PI;
  const lat2 = Math.asin(Math.sin(lat) * Math.cos(d) + Math.cos(lat) * Math.sin(d) * Math.cos(b));
  const lon2 = lon + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat), Math.cos(d) - Math.sin(lat) * Math.sin(lat2));
  return { lat: lat2, lon: lon2 };
}

/**
 * How far round a sphere of `radius` (rad) the view's middle meets it, from
 * `h` m up, looking `down` rad below the horizon; to its horizon if it misses.
 */
function sightAngle(radius, h, down) {
  const r = radius + h;
  const alpha = Math.PI / 2 - down; // (from straight down)
  const s = (r * Math.sin(alpha)) / radius;
  if (s >= 1) return Math.acos(radius / r);
  return Math.PI - alpha - (Math.PI - Math.asin(s));
}

/** Unit `a` turned toward unit `b` by `f` of the angle between them (into `out`); opposite, round any perpendicular. */
function slerpDir(a, b, f, out) {
  const cos = THREE.MathUtils.clamp(a.dot(b), -1, 1);
  const angle = Math.acos(cos);
  if (angle < 1e-9) return out.copy(b);
  let axis = _vc.crossVectors(a, b);
  if (axis.lengthSq() < 1e-12) axis = _vc.set(1, 0, 0).cross(a).lengthSq() > 1e-6 ? _vc.set(1, 0, 0).cross(a) : _vc.set(0, 1, 0).cross(a);
  axis.normalize();
  return out.copy(a).applyQuaternion(_qc.setFromAxisAngle(axis, angle * f));
}

const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const { smoothstep, smootherstep } = THREE.MathUtils;

export class BodyFlight {
  /**
   * From where `pose` is to `target` (a body: bodies.js), over its point
   * (`lat`, `lon`, rad); `xr`: in a headset (the view's pitch is the head's
   * then, not pose.pitch); `startPitch`: the window's pitch to land with. `view`: how to land there,
   * if not LAND_HEIGHT up: { height (m, above the ground), at (over the point itself, not short of it),
   * heading, pitch (rad) }, each if given.
   */
  constructor(pose, target, lat, lon, xr, startPitch, view) {
    const landing = target.landing?.[xr ? 'xr' : 'window']; // (the Sun's its own)
    startPitch = (xr ? null : view?.pitch) ?? (view?.height ? null : landing?.pitch) ?? startPitch;
    this.free = true; // (Earth.jsx: the pose isn't followed meanwhile)
    this.home = pose.body;
    this.target = target;
    this.xr = xr;
    this.head = pose.head.clone();
    this.eyeY = Math.max(0.3, pose.head.y);
    this.realScale = pose.realScale;
    this.pitch0 = xr ? startPitch : pose.pitch; // (in XR, a camera looking down as the window's does stands in for the head: see pitchAt)
    this.pitch1 = startPitch;
    // the start: the eye (ECEF), the camera's turn there, and its height
    this.E0 = this.toEcef(this.home, pose.toEcef(this.head, new THREE.Vector3()));
    this.C0 = cameraIn(pose.ecefTurn(new THREE.Quaternion()), this.pitch0);
    this.F0 = forwardOf(this.C0, new THREE.Vector3());
    this.h0 = Math.max(1, this.home.toGeodetic(...pose.toEcef(this.head, _va).toArray()).h);
    this.r0 = this.E0.distanceTo(bodyCentre(this.home)) - this.h0; // (home's radius there)
    // the landing: over the point, LAND_HEIGHT up, a little short of it (so looking ahead and down, it's in the middle)
    this.heading = view?.heading ?? pose.heading;
    this.low = Boolean(view?.height); // (its height above the ground; else above the plain sphere)
    this.h1 = this.low ? Math.max(MIN_HEIGHT, view.height) : (landing?.height ?? LAND_HEIGHT) * target.radius;
    this.over = Boolean(view?.at);
    this.s1 = this.realScale ? pose.scale : this.eyeY / this.h1;
    this.aim = { lat, lon, down: -startPitch };
    this.aimGround = 0;
    this.landGround = 0;
    this.landAt(pose);
    // the heights' course (see the top): q = a / b, from the start's to the landing's
    const D = bodyCentre(target).distanceTo(bodyCentre(this.home));
    const between = Math.max(1, D - this.home.radius - target.radius);
    const q0 = this.h0 < between / 2 ? this.h0 / (between - this.h0) : 1;
    const q1 = this.h1 < between / 2 ? (between - this.h1) / this.h1 : 1.001;
    this.between = between;
    // (beginning, or landing, further out than half way: so much more, dying away along the way)
    this.over0 = (this.h0 - (between * q0) / (1 + q0)) * (1 + q0);
    this.over1 = (this.h1 - between / (1 + q1)) * (1 + 1 / q1);
    this.lnq0 = Math.log(q0);
    this.lnq1 = Math.log(q1);
    this.span = this.lnq1 - this.lnq0;
    this.duration = THREE.MathUtils.clamp(BODY_PACE[0] + BODY_PACE[1] * this.span, BODY_SECONDS[0], BODY_SECONDS[1]);
    // the heading to land with: the one the view comes to, unrolled
    let best = { heading: this.heading, roll: this.plan() };
    let heading = this.heading;
    let roll = best.roll;
    for (let i = 0; i < ROLL_TRIES && view?.heading == null && Math.abs(roll) > 0.02; i++) {
      this.heading = heading = heading - roll;
      this.landAt(pose);
      roll = this.plan();
      if (Math.abs(roll) < Math.abs(best.roll)) best = { heading, roll };
    }
    if (this.heading !== best.heading) {
      this.heading = best.heading;
      this.landAt(pose);
      this.plan();
    }
    this.duration = Math.max(this.duration, TURN_PACE[0] + (this.turned * 180) / Math.PI / TURN_PACE[1]);
    this.t = 0;
    this.done = false;
  }

  /**
   * The landing put short of the place aimed at (or over it: `over`), the ground there `aimGround` m up (the line of
   * sight meets it further off where it's low), and `landGround` where you come down: `land`, its eye (E1) and its camera's turn (C1), from a pose put there.
   */
  landAt(pose) {
    const target = this.target;
    const { lat, lon, down } = this.aim;
    const base = Math.hypot(...target.toCartesian(lat, lon, 0, [0, 0, 0])); // (the Earth's radius there: up to 21 km less than its equator's)
    const up = this.h1 + (this.low ? this.landGround : 0); // (the eye's height over the plain sphere)
    const ground = this.aimGround;
    this.land = this.over ? { lat, lon } : landingFor(lat, lon, this.heading, base + up, down, base + ground);
    // (over the point itself, what's looked at is ahead of it)
    const seen = this.over ? behindOn(lat, lon, this.heading + Math.PI, sightAngle(base + ground, Math.max(1, up - ground), Math.max(0, down)) * base, base) : this.aim;
    const end = Object.create(Object.getPrototypeOf(pose));
    Object.assign(end, { body: target, p: new THREE.Vector3(), q: new THREE.Quaternion(), anchor: new THREE.Vector3(), matrix: new THREE.Matrix4(), inverse: new THREE.Matrix4(), scale: this.s1, realScale: this.realScale });
    end.setLocation(this.land.lat, this.land.lon, this.heading, new THREE.Vector3(this.head.x, this.head.y - up * this.s1, this.head.z), 0);
    // (the eye kept in the target's frame, which turns and moves on meanwhile)
    this.land1 = end.toEcef(this.head, new THREE.Vector3());
    this.r1 = this.land1.length() - this.h1; // (the ground's height in it, coming down low)
    this.C1 = cameraIn(end.ecefTurn(new THREE.Quaternion()), this.pitch1);
    this.F1 = forwardOf(this.C1, new THREE.Vector3());
    const [x, y, z] = target.toCartesian(seen.lat, seen.lon, ground, [0, 0, 0]);
    this.aimAt = new THREE.Vector3(x, y, z);
  }

  /** The eye at `k` (0 to 1, eased) along, into `E` (ECEF): { a, b } (its heights, m, over home's and the target's courses). */
  eyeAt(k, E) {
    const homeC = bodyCentre(this.home);
    const targetC = bodyCentre(this.target);
    const across = new THREE.Vector3().subVectors(targetC, homeC).normalize();
    const q = Math.exp(this.lnq0 + this.span * k);
    const a = (this.between * q + this.over0) / (1 + q);
    const b = (this.between + this.over1 * q) / (1 + q);
    // up from home, and down to the target: each swung from (to) its own end as its height goes
    const swung = (h, h0, radius) => {
      const y = Math.max(0, h - h0) / (SWING_HEIGHT * radius);
      return y / (1 + y);
    };
    const up = slerpDir(_va.subVectors(this.E0, homeC).normalize(), across, swung(a, this.h0, this.home.radius), new THREE.Vector3());
    E.copy(up).multiplyScalar(this.r0 + a).add(homeC);
    const landing = this.toEcef(this.target, _va.copy(this.land1)).sub(targetC).normalize();
    const down = slerpDir(landing, across.negate(), swung(b, this.h1, this.target.radius), new THREE.Vector3());
    down.multiplyScalar(this.r1 + b).add(targetC);
    // (each by its square of the heights' share: what one course is off the other's never shows against the height)
    const share = (r) => (r * r) / (1 + r * r);
    const [w0, w1] = [share(Math.exp(this.lnq0)), share(Math.exp(this.lnq1))];
    E.lerp(down, w1 - w0 > 1e-3 ? THREE.MathUtils.clamp((share(q) - w0) / (w1 - w0), 0, 1) : k);
    return { a, b };
  }

  /** The way the camera looks from eye `E`, `t` (0 to 1) of the time gone, into `out` (ECEF, a unit vector): turned from the start's to the place you're going, and kept on it. */
  forwardAt(t, E, out) {
    const to = this.toEcef(this.target, new THREE.Vector3().copy(this.aimAt)).sub(E).normalize();
    slerpDir(this.F0, to, smoothstep(t, 0, FACE_BY), out);
    return slerpDir(_va.copy(out), this.F1, smootherstep(t, 0.7, 1), out); // (the landing's own, exactly, at the end)
  }

  /**
   * The camera's turn worked out along the whole path (`turns`), carried along as it looks round, never rolled about its
   * own line of sight. Returns the roll left between it and the landing's (rad), `roll`, spread over the way (see step).
   */
  plan() {
    const E = new THREE.Vector3();
    const was = this.F0.clone();
    const now = new THREE.Vector3();
    this.turns = [this.C0.clone()]; // (at even times)
    this.turned = 0; // rad, in all
    for (let i = 1; i <= KNOTS; i++) {
      this.eyeAt(ease(i / KNOTS), E);
      this.forwardAt(i / KNOTS, E, now);
      this.turns.push(this.turns[i - 1].clone().premultiply(_qa.setFromUnitVectors(was, now)).normalize());
      this.turned += was.angleTo(now);
      was.copy(now);
    }
    const left = this.turns[KNOTS].clone().invert().multiply(this.C1);
    this.roll = angleBetween(0, 2 * Math.atan2(left.z, left.w));
    return this.roll;
  }

  /** The window's pitch at `k` along. In XR, how far below straight ahead of you the place you're going is: as landing, but ahead on the way. */
  pitchAt(k) {
    if (this.xr) return this.pitch1 * (1 - smootherstep(k, 0, 0.35) * (1 - smootherstep(k, 0.6, 1)));
    return THREE.MathUtils.lerp(this.pitch0, this.pitch1, k);
  }

  /** Moves on `dt` s and sets `pose` there; `groundAt(lat, lon)`: the ground's height (m) or null, on the body you're at. */
  step(pose, dt, groundAt) {
    if (pose.body === this.target) {
      // (at the target now: the ground's height where you'll look, once known, puts the landing again, eased to it)
      const g = groundAt(this.aim.lat, this.aim.lon);
      const gl = groundAt(this.land.lat, this.land.lon) ?? g;
      const step = Math.min(AIM_STEP, this.h1 / 100);
      if (g != null && (Math.abs(g - this.aimGround) > step || (this.low && Math.abs(gl - this.landGround) > step))) {
        const near = 1 - Math.exp(-GROUND_EASE * dt);
        this.aimGround += (g - this.aimGround) * near;
        this.landGround += (gl - this.landGround) * near;
        this.landAt(pose);
      }
    }
    this.t = Math.min(this.duration, this.t + dt);
    const k = ease(this.t / this.duration);
    if (k >= 1) {
      // there: the landing pose, level, as any place's
      pose.body = this.target;
      pose.scale = this.s1;
      if (!this.xr) pose.pitch = this.pitch1;
      const g = groundAt(this.land.lat, this.land.lon) ?? 0;
      pose.setLocation(this.land.lat, this.land.lon, this.heading, pose.anchor.set(this.head.x, 0, this.head.z), g);
      pose.liftTo(this.low ? this.h1 : this.h1 - g);
      this.done = true;
      return;
    }
    const E = new THREE.Vector3();
    const { a, b } = this.eyeAt(k, E);
    // the camera's turn there: as planned, rolled its share, and put exactly on the way it looks (the bodies have moved a little since)
    const time = this.t / this.duration;
    const at = Math.min(KNOTS - 1, Math.floor(time * KNOTS));
    const C = this.turns[at].clone().slerp(this.turns[at + 1], time * KNOTS - at);
    C.multiply(_qa.setFromAxisAngle(Z, this.roll * smootherstep(time, 0, 1)));
    const forward = this.forwardAt(time, E, new THREE.Vector3());
    C.premultiply(_qa.setFromUnitVectors(forwardOf(C, _va), forward));
    const pitch = this.pitchAt(k);
    if (!this.xr) pose.pitch = pitch;
    const Q = _qa.setFromAxisAngle(X, pitch).multiply(C.invert()); // (the Earth's frame into the world: the camera stands tilted there)
    // the pose: home the nearer body
    const h = Math.min(a, b);
    placeEye(pose, b < a ? this.target : this.home, E, h, Q, this.realScale ? pose.scale : this.eyeY / h, this.head);
  }

  /** ECEF point `p` into `body`'s frame (in place). */
  toBody(body, p) {
    return ecefToBody(body, p);
  }

  /** `body`'s frame point `p` into ECEF (in place). */
  toEcef(body, p) {
    return bodyToEcef(body, p);
  }
}

/** `pose` put at body `near`, the eye at `E` (ECEF), `h` m over it, at `head` in the world; `Q` the Earth's frame's turn into the world, `s` the scale. */
export function placeEye(pose, near, E, h, Q, s, head) {
  pose.body = near;
  pose.scale = s;
  const eyeHome = ecefToBody(near, E.clone());
  const geo = near.toGeodetic(eyeHome.x, eyeHome.y, eyeHome.z);
  pose.lat = geo.lat;
  pose.lon = geo.lon;
  pose.p.fromArray(near.toCartesian(geo.lat, geo.lon, 0, _arr3)); // (its point beneath the eye, at the anchor)
  pose.height = 0;
  // q: the body's frame into the world (Q is the Earth's: ECEF)
  pose.q.copy(Q);
  if (near !== EARTH) pose.q.multiply(bodyTurn(near, _qb));
  // the anchor: the eye's place at the head
  pose.anchor.copy(pose.p).sub(eyeHome).applyQuaternion(pose.q).multiplyScalar(s).add(head);
  pose.update();
  pose.beneath.lat = geo.lat;
  pose.beneath.lon = geo.lon;
  pose.clearance = h * s;
  pose.head.copy(head);
  pose.regrounded = true;
  pose.anchored = false;
}

// To the Sky (bodies.js SKY) and back. The stars don't change on the way: from a world, you climb away
// from it till it's too small to see, the view turning to the stars you're going to, if any; then you're
// in the Sky's middle, and on toward them. The worlds, seen from where you'd got to, are eased to where
// they are from the Earth. Back: to the Sky's middle, then down to the world from far off (a BodyFlight
// from empty space).

const FAR_OFF = 2e10; // m: a world this far away is too small to see (or 3000 of its radii)
const CLIMB_SECONDS = [2, 0.2]; // climbing away takes this long, and this much for each time the height grows by e
const SKY_SECONDS = [1.6, 0.25, 0.9]; // through the sky: this long, this much for each time nearer (or further) by e, and for each radian across
const SKY_REST = 1.2; // s: with nowhere to go, the worlds eased to their places
const SKY_VIEW = 0.45; // how near the stars flown to (a constellation): 1 is the Sky's middle

export class SkyFlight {
  /** From where `pose` is to the Sky: its middle, looking the same way (`to` null), or `to`: { lat, lon (rad: dec, RA), distance, roll }. */
  constructor(pose, to, xr) {
    this.free = true;
    this.home = pose.body;
    this.xr = xr;
    this.head = pose.head.clone();
    this.pitch0 = xr ? 0 : pose.pitch;
    // (the camera's turns in the stars' frame, which both ends share)
    const inStars = pose.ecefTurn(new THREE.Quaternion()).multiply(sky.stars);
    this.C0 = cameraIn(inStars, this.pitch0);
    this.C1 = to ? skyCamera(to.lat, to.lon, to.roll ?? 0) : this.C0.clone();
    this.d1 = to ? THREE.MathUtils.clamp(to.distance ?? SKY_VIEW, pose.skyNearest, 1) : 1;
    const turned = this.C0.angleTo(this.C1);
    if (this.home === SKY) {
      this.climb = 0;
      this.d0 = pose.skyDistance;
      this.across = forwardOf(this.C0, new THREE.Vector3()).angleTo(forwardOf(this.C1, new THREE.Vector3()));
      this.aside = pose.eye.clone().sub(forwardOf(this.C0, _va).multiplyScalar(1 - this.d0)); // (off the line looked along: eased away)
    } else {
      const from = pose.toEcef(this.head, new THREE.Vector3());
      this.h0 = Math.max(1, this.home.toGeodetic(from.x, from.y, from.z).h);
      this.E0 = bodyToEcef(this.home, from);
      this.up = this.E0.clone().sub(bodyCentre(this.home)).normalize();
      this.span = Math.max(0, Math.log(Math.max(FAR_OFF, 3000 * this.home.radius) / this.h0));
      this.climb = this.span ? CLIMB_SECONDS[0] + CLIMB_SECONDS[1] * this.span : 0;
      this.scale = pose.realScale ? pose.scale : null;
      this.d0 = 1;
      this.across = 0;
      this.aside = new THREE.Vector3();
    }
    const near = Math.abs(Math.log(this.d1 / this.d0));
    this.duration = this.climb + (near || this.across || turned ? SKY_SECONDS[0] + SKY_SECONDS[1] * near + SKY_SECONDS[2] * this.across : SKY_REST);
    this.t = 0;
    this.done = false;
  }

  step(pose, dt) {
    this.t = Math.min(this.duration, this.t + dt);
    const turn = ease(this.t / this.duration);
    const C = this.C0.clone().slerp(this.C1, turn); // (stars' frame)
    const Q = (pitch) => new THREE.Quaternion().setFromAxisAngle(X, pitch).multiply(C.clone().invert()); // (the stars' frame into the world)
    if (this.t < this.climb) {
      const k = this.t / this.climb;
      const h = this.h0 * Math.exp(this.span * k * k * (3 - 2 * k));
      const E = this.E0.clone().addScaledVector(this.up, h - this.h0);
      const pitch = this.pitch0 * (1 - k * k * (3 - 2 * k));
      if (!this.xr) pose.pitch = pitch;
      placeEye(pose, this.home, E, h, Q(pitch).multiply(_qa.copy(sky.stars).invert()), this.scale ?? Math.max(0.3, this.head.y) / h, this.head);
      this.left = E;
      return;
    }
    if (pose.body !== SKY) SKY.at.copy(this.left ?? this.E0);
    const from = (this.seen ??= SKY.at.clone());
    const k = ease((this.t - this.climb) / (this.duration - this.climb));
    SKY.at.copy(from).multiplyScalar(1 - k);
    pose.enterSky(Q(0));
    // (further off half way, when it's far across, so the stars don't race by)
    const d = Math.min(1, Math.exp(THREE.MathUtils.lerp(Math.log(this.d0), Math.log(this.d1), k)) + 0.7 * Math.min(1, this.across) * Math.sin(Math.PI * k) ** 2);
    pose.eye.copy(forwardOf(C, _va)).multiplyScalar(1 - d).addScaledVector(this.aside, (1 - k) ** 2).clampLength(0, 1 - pose.skyNearest);
    pose.head.copy(this.head);
    pose.update();
    this.done = this.t >= this.duration;
  }
}

const STAR_SECONDS = [1.6, 0.22]; // among the 3D stars: this long, and this much for each time the distance changes by e
const STAR_LY = 0.1; // (as near as the Sun is come back to, or gone from)
const SUN_VIEW = 0.5; // light years: ...and the Sun
const FAR_APART = 3e5; // light years: to a galaxy, or back: drawn off from where you were, then closed in on what's ahead
const STAR_VIEW = 1.5; // light years: how near a star clicked is flown to, or, if it's nearer than twice that, half way

/**
 * Among the 3D stars (Layers → Milky Way Stars): from where `pose` is to `to`: { star } (light years: up to it, or `star.view` off, then going round it), or
 * { away, focus (light years), lat, lon, roll } (a view kept), or null: back to the Sun, looking the same way.
 */
export class StarFlight {
  constructor(pose, to, xr) {
    this.free = true;
    if (!xr) pose.foldPitch();
    this.from = pose.eye.clone().multiplyScalar(pose.out ? SKY_LY : 0);
    this.C0 = pose.q.clone().invert(); // (the camera's turn in the stars' frame, level in the world)
    this.C1 = this.C0.clone();
    this.back = !to;
    this.focus = to?.star?.clone() ?? (to?.focus ? new THREE.Vector3().fromArray(to.focus) : new THREE.Vector3());
    if (to?.star) {
      const line = this.from.clone().sub(to.star);
      const d = line.length();
      const ahead = forwardOf(this.C0, new THREE.Vector3());
      const view = to.star.view ?? (to.star.lengthSq() ? STAR_VIEW : SUN_VIEW);
      if (d < STAR_LY) line.copy(ahead).negate(); // (at it, as in the Sky's middle at the Sun: backed off from it, so it's straight ahead)
      this.to = to.star.clone().addScaledVector(line.normalize(), d < STAR_LY ? view : Math.min(view, d / 2));
      this.C1.premultiply(new THREE.Quaternion().setFromUnitVectors(ahead, line.clone().negate())); // (turned to it the short way)
    } else if (to) {
      this.to = new THREE.Vector3().fromArray(to.away);
      this.C1.copy(skyCamera(to.lat, to.lon, to.roll ?? 0));
    } else this.to = new THREE.Vector3();
    // the way goes by powers of the distance: closing on what you're bound for (its star, or the place), or, bound further out, drawing off from where you were
    const near = to?.star ?? this.to;
    // (a wall or void you're in or near: backed off, till it's whole in view)
    const back = to?.star?.whole && this.from.distanceTo(to.star) < 2 * to.star.view;
    if (back) this.to.copy(to.star).addScaledVector(forwardOf(this.C1, new THREE.Vector3()), -to.star.view);
    this.closing = !back && (Boolean(to?.star) || this.from.length() >= this.to.length());
    this.hub = this.closing ? near.clone() : this.from.clone();
    const [a, b] = [this.from.distanceTo(this.hub), this.to.distanceTo(this.hub)].map((d) => Math.max(d, back ? 0.003 * pose.orbitDistance : 0, STAR_LY));
    this.span = [Math.log(a), Math.log(b)];
    this.way = (this.closing && this.from.distanceTo(this.hub) > STAR_LY ? this.from : this.to).clone().sub(this.hub).normalize();
    const apart = this.from.distanceTo(near);
    const round = Math.max(pose.orbitDistance, STAR_LY);
    if (this.closing && apart > FAR_APART && round < apart / 3) {
      // (two halves, meeting mid-way at the same speed: the first by powers of the distance gone, the second of the distance left)
      this.leave = { near: round, half: apart / 2, by: Math.log(apart / 2 / round + 1), way: near.clone().sub(this.from).normalize(), from: this.from.clone() };
      this.span[0] = Math.log(apart / 2);
    }
    const [off, on] = [this.leave?.by ?? 0, Math.abs(this.span[1] - this.span[0])];
    this.leaveBy = off / (off + on || 1); // (of the way through)
    this.duration = STAR_SECONDS[0] + STAR_SECONDS[1] * (off + on);
    this.t = 0;
    this.done = false;
  }

  step(pose, dt) {
    this.t = Math.min(this.duration, this.t + dt);
    const k = ease(this.t / this.duration);
    pose.q.copy(this.C0).slerp(this.C1, ease(Math.min(1, (1.5 * this.t) / this.duration))).invert();
    this.done = this.t >= this.duration;
    if (this.done && this.back) return void pose.comeBack();
    if (k < this.leaveBy) {
      const { near, by, way, from } = this.leave;
      return void pose.goOut(_va.copy(from).addScaledVector(way, near * (Math.exp((by * k) / this.leaveBy) - 1)), this.focus);
    }
    const kOn = (k - this.leaveBy) / (1 - this.leaveBy);
    pose.goOut(this.done ? this.to : _va.copy(this.hub).addScaledVector(this.way, Math.exp(THREE.MathUtils.lerp(this.span[0], this.span[1], kOn))), this.focus);
  }
}

/** Flight `first`, then the one `next(pose)` makes. */
class Then {
  constructor(first, next) {
    this.first = first;
    this.next = next;
    this.free = true;
    this.done = false;
  }

  step(pose, dt, heightAt) {
    this.first.step(pose, dt, heightAt);
    if (this.first.done) pose.flight = this.next(pose);
  }
}

/** The flight from where `pose` is into the Sky, or about it: `to` as SkyFlight's, or StarFlight's. */
export function skyFlight(pose, to, xr) {
  const among = to?.star || to?.away; // (among the 3D stars)
  if (among) return pose.body === SKY && (pose.out || pose.skyDistance > 0.999) ? new StarFlight(pose, to, xr) : new Then(new SkyFlight(pose, pose.body === SKY ? { ...pose.beneath, distance: 1, roll: pose.heading } : null, xr), (p) => new StarFlight(p, to, xr));
  if (!pose.out) return new SkyFlight(pose, to, xr);
  const back = new StarFlight(pose, null, xr);
  return to ? new Then(back, (p) => new SkyFlight(p, to, xr)) : back;
}

/** Flies to the Sun, in the Sky's middle: near enough to see it as a star among the others (the 3D ones). */
export const flightToSun = (pose, xr) => skyFlight(pose, { star: new THREE.Vector3() }, xr);

/** From the Sky to world `target`, over (`lat`, `lon`) (rad; null: facing you): first back to the Sky's middle, then a BodyFlight from far off. */
class SkyLeave {
  constructor(pose, target, lat, lon, xr, startPitch, view) {
    this.free = true;
    this.to = [target, lat, lon, xr, startPitch, view];
    this.d0 = pose.skyDistance;
    this.ahead = pose.skyAlong(new THREE.Vector3(0, 0, -1));
    this.duration = this.d0 > 0.98 ? 0 : 0.6 + 0.3 * Math.log(1 / this.d0);
    this.t = 0;
    this.done = false;
  }

  step(pose, dt) {
    this.t += dt;
    if (this.t < this.duration) {
      const d = this.d0 ** (1 - ease(this.t / this.duration));
      pose.zoomSky(pose.toWorld(this.ahead, new THREE.Vector3()), Math.min(1, pose.skyDistance / d));
      return;
    }
    const [target, lat, lon, xr, startPitch, view] = this.to;
    const Q = pose.ecefTurn(new THREE.Quaternion());
    // where it starts: near the Earth, on its far side from the world gone to; to the Earth or its Moon, looking at it
    const centre = bodyCentre(target);
    const way = target === EARTH || target.parent === 'earth' ? new THREE.Vector3(0, 0, -1).applyQuaternion(Q.clone().invert()) : centre.clone().normalize();
    const E = (target === EARTH || target.parent === 'earth' ? centre.clone() : new THREE.Vector3()).addScaledVector(way, -FAR_OFF);
    // (the empty space left lies as far behind)
    const space = emptySpace(E.clone().multiplyScalar(2).sub(centre));
    const h = E.distanceTo(space.at);
    placeEye(pose, space, E, h, Q, pose.realScale ? 1 : Math.max(0.3, pose.head.y) / h, pose.head.clone());
    pose.flight = lat == null ? flightTo(pose, target, null, null, xr, startPitch) : new BodyFlight(pose, target, lat, lon, xr, startPitch, view);
    pose.flight.step(pose, 1e-6, () => null); // (at the world from here on: the empty space is no place to be drawn at)
  }
}

/** The flight from where `pose` is to world `target` (another than the one you're at), over (`lat`, `lon`) (rad; null: the side facing you); in Space, `distance` from the stars there (1: its middle), or to `star` (its place among the 3D ones, light years); `view`: how to land on a world (BodyFlight). */
export function flightTo(pose, target, lat, lon, xr, startPitch, distance, star, view) {
  if (target === SKY && star?.lengthSq() === 0) [target, lat, lon] = [SUN, null, null]; // (its name, among the 3D stars: over the side facing the Earth)
  if (target === SKY) return skyFlight(pose, star ? { star } : lat == null ? null : { lat, lon, distance }, xr);
  if (pose.out) return new Then(new StarFlight(pose, null, xr), (p) => flightTo(p, target, lat, lon, xr, startPitch, undefined, undefined, view));
  if (pose.body === SKY) return new SkyLeave(pose, target, lat, lon, xr, startPitch, view);
  if (lat == null) ({ lat, lon } = facingPoint(pose, target));
  return new BodyFlight(pose, target, lat, lon, xr, startPitch, view);
}

const LOOK_DOWN = 0.55; // rad: how far below the horizon a view's middle is (START_PITCH: see EarthPose.js)
const LAND_DOWN = [0.17, 1.5]; // rad: a flight lands with the view's tilt you have if it looks down at least the first (else LOOK_DOWN), and at most the second (straight down: right over it)
const PAST_EDGE = 0.3; // rad: ...and so far below the world's edge, high up, that it's the world in the middle of the view

/**
 * The flight over the world you're at to (lat, lon) (rad), ending `h1` m above the ground, a little short of it, so that looking
 * ahead and down as you do, it's in the middle of the view: in the window, at the tilt you have, unless that's near level or up,
 * when it eases to the usual; in XR, your head's own, taken as the usual. `ground`: its ground's height (m), if known.
 */
export function flightOver(pose, lat, lon, h1, xr, ground) {
  const { radius } = pose.body;
  const own = xr || -pose.pitch < LAND_DOWN[0] ? LOOK_DOWN : -pose.pitch;
  const down = Math.min(LAND_DOWN[1], Math.max(own, Math.acos(radius / (radius + Math.max(0, h1))) + PAST_EDGE));
  const aim = { lat, lon, down, ground: ground ?? 0 };
  return new Flight(pose.beneath, pose.clearance / pose.scale, null, h1, pose.heading, Math.max(0.3, pose.head.y), { radius, pitch: xr ? null : -down, aim });
}

/** The flight to `place` picked on the minimap (Minimap.placeAt), as high as you are; in Space, to look that way. `groundAt(lat, lon)`: the ground's height (m), if known. */
export function flightOnMap(pose, place, xr, startPitch, groundAt) {
  if (place.sun) return flightTo(pose, SUN, null, null, xr, startPitch);
  if (pose.body === SKY) return skyFlight(pose, { ...place, distance: pose.out ? 1 : pose.skyDistance }, xr);
  return flightOver(pose, place.lat, place.lon, pose.clearance / pose.scale, xr, groundAt?.(place.lat, place.lon));
}

/** The camera's turn in the Earth's frame, tilted by `pitch` in the world that turn `Q` (the Earth's frame into it) gives. */
const cameraIn = (Q, pitch) => Q.invert().multiply(_qb.setFromAxisAngle(X, pitch));
/** The way a camera turned by `C` looks, into `out`. */
const forwardOf = (C, out) => out.set(0, 0, -1).applyQuaternion(C);

const SUN_TAKEN = Math.PI / 180;
const MOON_APART = Math.PI / 180; // (as SkyLayer.jsx MOON_NAME_APART)

/**
 * Another world (bodies.js WORLDS: one you can go to) under world ray `ray`, for a click, tap or
 * trigger press: { target, lat, lon } (rad, on it), or null. Each counts within its disc, or a degree
 * of it when it's small (a dot in the sky); the one the ray's most within, the nearer if it's in two
 * (a moon in front of its planet's disc); not where the body you're at is in front. A planet's rings
 * count as it. A moon close by its planet in the sky (MOON_APART: from another planet they're one dot,
 * the moon's name hidden) gives way to it, unless you're in that planet's family.
 */
export function bodyUnderRay(pose, ray) {
  if (pose.out) return null; // (among the 3D stars, the worlds are lost by the Sun)
  const home = pose.body;
  // the ray in ECEF (the Earth's frame)
  const o = bodyToEcef(home, pose.toEcef(ray.origin, new THREE.Vector3()));
  const tip = bodyToEcef(home, pose.toEcef(_va.copy(ray.origin).add(ray.direction), new THREE.Vector3()));
  const d = tip.sub(o).normalize();
  let near = 1; // (in Space: how far its wall is, where the ray meets it)
  if (home === SKY) {
    // the worlds are on its wall, as seen from its middle
    const at = pose.skyAlong(ray.direction);
    near = at.distanceTo(pose.eye);
    d.copy(at).applyQuaternion(sky.stars);
    o.copy(SKY.at);
  }
  const h = _vb.copy(bodyCentre(home)).sub(o);
  const th = h.dot(d);
  const homeBlocks = th > 0 && h.lengthSq() - th * th < home.radius * home.radius; // (the ray meets the body you're at, this far: th)
  if (home === SKY && _va.copy(sky.sunAt).sub(o).angleTo(d) < SUN_TAKEN * near) return { target: SUN, lat: null, lon: null }; // (over the side facing you)
  let best = null;
  for (const target of WORLDS) {
    if (target === home || (home === SKY && target === EARTH)) continue;
    const rel = bodyCentre(target).clone().sub(o);
    const distance = rel.length();
    const angle = Math.acos(THREE.MathUtils.clamp(rel.dot(d) / distance, -1, 1));
    const radius = Math.asin(Math.min(1, target.radius / distance));
    const onRings = overRings(target, o, d);
    if (angle > Math.max(radius, DEG * near) && !onRings) continue;
    const planet = planetOf(target);
    if (planet && home !== planet && planetOf(home) !== planet && bodyCentre(planet).clone().sub(o).angleTo(rel) < MOON_APART) continue;
    if (homeBlocks && th < distance) continue; // (the body you're at, in front of it)
    const score = onRings ? Math.min(angle - radius, -1e-9) : angle - radius; // (below 0: on its disc)
    if (best && !(score < 0 && best.score < 0 ? distance < best.distance : score < best.score)) continue;
    best = { target, rel, distance, score };
  }
  if (!best) return null;
  const { target, rel } = best;
  // the point: where the ray meets it, or its edge nearest the ray
  const t = rel.dot(d);
  const miss = rel.lengthSq() - t * t;
  const r2 = target.radius * target.radius;
  const point = miss < r2 ? o.clone().addScaledVector(d, t - Math.sqrt(r2 - miss)) : o.clone().addScaledVector(d, t);
  ecefToBody(target, point);
  const geo = target.toGeodetic(point.x, point.y, point.z);
  return { target, lat: geo.lat, lon: geo.lon };
}

/** Whether the ray from `o` along unit `d` (ECEF) crosses `target`'s rings. */
function overRings(target, o, d) {
  const span = ringSpan(target.id);
  if (!span) return false;
  const turn = turnFromEcef(target, _qa);
  const from = _vc.copy(o).sub(bodyCentre(target)).applyQuaternion(turn);
  const way = new THREE.Vector3().copy(d).applyQuaternion(turn);
  const t = -from.z / way.z;
  if (!(t > 0)) return false;
  const r = Math.hypot(from.x + t * way.x, from.y + t * way.y);
  return r > span[0] && r < span[1];
}

/**
 * Where to come down on world `target`, flying from where `pose` is (Location → World): halfway between the point
 * facing you and the point under the Sun, so it's on the side you see and in daylight (a crescent's middle, not its
 * dark edge): { lat, lon } (rad).
 */
export function facingPoint(pose, target) {
  const centre = bodyCentre(target);
  const toYou = bodyToEcef(pose.body, pose.toEcef(pose.head, new THREE.Vector3())).sub(centre).normalize();
  const toSun = new THREE.Vector3().copy(sky.sunAt).sub(centre).normalize(); // (at the Sun itself, none: the side facing you)
  const aim = toYou.add(toSun);
  if (aim.lengthSq() < 1e-6) aim.copy(toSun.lengthSq() ? toSun : toYou); // (the Sun straight behind it: its day side, then)
  const point = ecefToBody(target, aim.normalize().multiplyScalar(target.radius).add(centre));
  const geo = target.toGeodetic(point.x, point.y, point.z);
  return { lat: geo.lat, lon: geo.lon };
}

const DEG = Math.PI / 180;
