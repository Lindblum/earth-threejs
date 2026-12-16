import * as THREE from 'three';
import { EARTH, MOON } from './bodies.js';
import { sky } from './sky.js';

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
    if (this.aim) {
      // (the ground's height where you're looking, known now (its tiles loaded): the landing put again)
      // (you land h1 over the ground where you land: the two heights, as known, put it again; it settles in a few frames)
      const g = groundAt(this.aim.lat, this.aim.lon);
      const gl = groundAt(this.landing.lat, this.landing.lon) ?? g;
      if (g != null && (this.aimGround == null || Math.abs(g - this.aimGround) > AIM_STEP || Math.abs(gl - this.landGround) > AIM_STEP)) {
        this.aimGround = g;
        this.landGround = gl;
        const to = (this.landing = landingFor(this.aim.lat, this.aim.lon, this.heading, this.radius + gl + this.h1, this.aim.down, this.radius + g));
        this.to = toUnit(to.lat, to.lon);
        this.angle = Math.acos(Math.min(1, Math.max(-1, dot(this.from, this.to))));
      }
    }
    this.t = Math.min(this.duration, this.t + dt);
    const k = ease(this.t / this.duration);
    const { u, w } = k >= 1 ? { u: this.u1, w: this.w[SAMPLES] } : this.at(k);
    const f = this.u1 > 0 ? Math.min(1, Math.max(0, u / this.u1)) : 1;
    const { lat, lon } = slerp(this.from, this.to, this.angle, f);
    const height = Math.max(MIN_HEIGHT, w);
    if (!pose.realScale) pose.scale = this.eye / height;
    if (this.pitch != null) {
      this.pitch0 ??= pose.pitch;
      pose.pitch = this.pitch0 + (this.pitch - this.pitch0) * k;
    }
    const heading = this.heading1 == null ? this.heading : this.heading + angleBetween(this.heading, this.heading1) * k;
    const ground = groundAt(lat, lon) ?? 0;
    pose.setLocation(lat, lon, heading, pose.anchor.set(pose.head.x, 0, pose.head.z), ground);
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

// Flying between the Earth and the Moon (a double-click on the other, see
// Earth.jsx): up from where you are, swinging round to the side facing the
// other body as you climb; across, turned to look at it; and down to
// LAND_HEIGHT over the point double-clicked, level, looking ahead and down
// at it. The path's two halves are each about one body: up from home (its
// height growing exponentially), and down to the target; they meet half way
// between them. Your home body (pose.body) changes there.
//
// Each frame the pose is set outright (Earth.jsx then leaves it be: `free`),
// from where the eye is (ECEF, the Earth's frame) and how the Earth's frame
// is turned into the world (Q), so the eye stays where the viewer is. Q
// eases from the start's to the landing's, turned on the way to look at the
// target; the world's scale makes the height above the nearer body the
// eye's height above the floor (at Scale 1:1, real size throughout).

const BODY_SECONDS = 7;
const LAND_HEIGHT = 0.12; // the landing's height, of the body's radius (the Moon: 208 km; the Earth: 765 km)
const SWING = 0.7; // the share of each half over which the path swings round the body (up from it, or down to it)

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

export class BodyFlight {
  /**
   * From where `pose` is to `target` (a body: bodies.js), over its point
   * (`lat`, `lon`, rad); `xr`: in a headset (the view's pitch is the head's
   * then, not pose.pitch); `startPitch`: the window's pitch to land with.
   */
  constructor(pose, target, lat, lon, xr, startPitch) {
    this.free = true; // (Earth.jsx: the pose isn't followed meanwhile)
    this.home = pose.body;
    this.target = target;
    this.xr = xr;
    this.head = pose.head.clone();
    this.eyeY = Math.max(0.3, pose.head.y);
    this.realScale = pose.realScale;
    this.pitch0 = pose.pitch;
    this.pitch1 = xr ? pose.pitch : startPitch;
    // the start: the eye (ECEF) and the Earth's frame's turn into the world
    this.E0 = this.toEcef(this.home, pose.toEcef(this.head, new THREE.Vector3()));
    this.Q0 = pose.ecefTurn(new THREE.Quaternion());
    const homeGeo = this.home.toGeodetic(...pose.toEcef(this.head, _va).toArray());
    this.h0 = Math.max(1, homeGeo.h);
    // the landing: over the point, LAND_HEIGHT up, a little short of it (so looking ahead and down, it's in the middle), the heading kept
    this.heading = pose.heading;
    this.h1 = LAND_HEIGHT * target.radius;
    this.s1 = this.realScale ? pose.scale : this.eyeY / this.h1;
    this.aim = { lat, lon, down: -startPitch };
    this.aimGround = null;
    this.landAt(0, pose);
    // the halves' lengths, as doublings of height (so the pace seems even)
    const D = this.centre(target, _va).distanceTo(this.centre(this.home, _vb));
    this.hMidHome = Math.max(this.h0 * 1.01, D / 2 - this.home.radius);
    this.hMidTarget = Math.max(this.h1 * 1.01, D / 2 - target.radius);
    this.LA = Math.log(this.hMidHome / this.h0);
    this.LB = Math.log(this.hMidTarget / this.h1);
    this.duration = BODY_SECONDS;
    this.t = 0;
    this.done = false;
  }

  /**
   * The landing put short of the place aimed at, the ground there `ground` m up (the line of sight
   * meets it further off where it's low): `land`, and its eye and turn (E1, Q1), from a pose put there.
   */
  landAt(ground, pose) {
    const target = this.target;
    // (the eye LAND_HEIGHT over the plain sphere)
    this.land = landingFor(this.aim.lat, this.aim.lon, this.heading, target.radius + this.h1, this.aim.down, target.radius + ground);
    const end = Object.create(Object.getPrototypeOf(pose));
    Object.assign(end, { body: target, p: new THREE.Vector3(), q: new THREE.Quaternion(), anchor: new THREE.Vector3(), matrix: new THREE.Matrix4(), inverse: new THREE.Matrix4(), scale: this.s1, realScale: this.realScale });
    end.setLocation(this.land.lat, this.land.lon, this.heading, new THREE.Vector3(this.head.x, this.head.y - this.h1 * this.s1, this.head.z), 0);
    this.E1 = this.toEcef(target, end.toEcef(this.head, new THREE.Vector3()));
    this.Q1 = end.ecefTurn(new THREE.Quaternion());
  }

  /** A body's centre (ECEF, now), into `out`. */
  centre(body, out) {
    return body === MOON ? out.copy(sky.moon) : out.set(0, 0, 0);
  }

  /** The eye at `k` (0 to 1, eased) along: { E (ECEF), near (the body it's nearer), h (m above it) }. */
  eyeAt(k, E) {
    const x = k * (this.LA + this.LB);
    const homeC = this.centre(this.home, _va);
    const targetC = this.centre(this.target, _vb);
    const toTarget = new THREE.Vector3().subVectors(targetC, homeC).normalize();
    if (x < this.LA) {
      const s = x / this.LA;
      const h = this.h0 * Math.exp(x);
      const u0 = new THREE.Vector3().subVectors(this.E0, homeC).normalize();
      const f = THREE.MathUtils.smootherstep(s, 0, SWING);
      slerpDir(u0, toTarget, f, E).multiplyScalar(this.home.radius + h).add(homeC);
      return { near: this.home, h };
    }
    const s = (x - this.LA) / this.LB;
    const h = this.hMidTarget * Math.exp(-(x - this.LA));
    const u1 = new THREE.Vector3().subVectors(this.E1, targetC).normalize();
    const f = THREE.MathUtils.smootherstep(s, 1 - SWING, 1);
    slerpDir(toTarget.negate(), u1, f, E).multiplyScalar(this.target.radius + h).add(targetC);
    return { near: this.target, h };
  }

  /** Moves on `dt` s and sets `pose` there; `groundAt(lat, lon)`: the ground's height (m) or null, on the body you're at. */
  step(pose, dt, groundAt) {
    if (pose.body === this.target) {
      // (at the target now: the ground's height where you'll look, once known, puts the landing again)
      const g = groundAt(this.aim.lat, this.aim.lon);
      if (g != null && (this.aimGround == null || Math.abs(g - this.aimGround) > AIM_STEP)) {
        this.aimGround = g;
        this.landAt(g, pose);
      }
    }
    this.t = Math.min(this.duration, this.t + dt);
    const k = ease(this.t / this.duration);
    if (k >= 1) {
      // there: the landing pose, level, as any place's
      pose.body = this.target;
      pose.scale = this.s1;
      pose.pitch = this.pitch1;
      const g = groundAt(this.land.lat, this.land.lon) ?? 0;
      pose.setLocation(this.land.lat, this.land.lon, this.heading, pose.anchor.set(this.head.x, 0, this.head.z), g);
      pose.liftTo(this.h1 - g);
      this.done = true;
      return;
    }
    const E = new THREE.Vector3();
    const { near, h } = this.eyeAt(k, E);
    pose.pitch = THREE.MathUtils.lerp(this.pitch0, this.pitch1, k);
    // the turn: eased from the start's to the landing's, turned on the way to look at the target (most of the way, easing in and out)
    const Q = _qa.copy(this.Q0).slerp(this.Q1, THREE.MathUtils.smootherstep(k, 0.1, 0.95));
    const look = THREE.MathUtils.smootherstep(k, 0, 0.2) * (1 - THREE.MathUtils.smootherstep(k, 0.75, 1));
    if (look > 0) {
      const d = this.centre(this.target, _va).sub(E).normalize().applyQuaternion(Q); // (world)
      const forward = _vb.set(0, this.xr ? 0 : Math.sin(pose.pitch), this.xr ? -1 : -Math.cos(pose.pitch));
      Q.premultiply(_qb.identity().slerp(_qc.setFromUnitVectors(d, forward), look));
    }
    // the pose: home the nearer body; its point beneath the eye at the anchor
    pose.body = near;
    const s = this.realScale ? pose.scale : this.eyeY / h;
    pose.scale = s;
    const eyeHome = this.toBody(near, E.clone());
    const geo = near.toGeodetic(eyeHome.x, eyeHome.y, eyeHome.z);
    pose.lat = geo.lat;
    pose.lon = geo.lon;
    pose.p.fromArray(near.toCartesian(geo.lat, geo.lon, 0, _arr3));
    pose.height = 0;
    // q: the body's frame into the world (Q is the Earth's: ECEF)
    pose.q.copy(Q);
    if (near === MOON) pose.q.multiply(sky.moonTurn);
    // the anchor: the eye's place at the head
    pose.anchor.copy(pose.p).sub(eyeHome).applyQuaternion(pose.q).multiplyScalar(s).add(this.head);
    pose.update();
    pose.beneath.lat = geo.lat;
    pose.beneath.lon = geo.lon;
    pose.clearance = h * s;
    pose.head.copy(this.head);
    pose.regrounded = true;
    pose.anchored = false;
  }

  /** ECEF point `p` into `body`'s frame (in place). */
  toBody(body, p) {
    if (body !== MOON) return p;
    return p.sub(sky.moon).applyQuaternion(_qc.copy(sky.moonTurn).invert());
  }

  /** `body`'s frame point `p` into ECEF (in place). */
  toEcef(body, p) {
    if (body !== MOON) return p;
    return p.applyQuaternion(sky.moonTurn).add(sky.moon);
  }
}

/**
 * The other body (the Moon from the Earth, the Earth from the Moon) under
 * world ray `ray`, for a double-click or double press: { target, lat, lon }
 * (rad, on it), or null. It counts within the body's disc, or a degree of it
 * when it's small; not where the body you're at is in front.
 */
export function bodyUnderRay(pose, ray) {
  const home = pose.body;
  const target = home === MOON ? EARTH : MOON;
  // the ray in ECEF (the Earth's frame), then in the target's
  const o = toEcefFrom(home, pose.toEcef(ray.origin, new THREE.Vector3()));
  const tip = toEcefFrom(home, pose.toEcef(_va.copy(ray.origin).add(ray.direction), new THREE.Vector3()));
  const d = tip.sub(o).normalize();
  const homeC = home === MOON ? sky.moon.clone() : new THREE.Vector3();
  const targetC = target === MOON ? sky.moon.clone() : new THREE.Vector3();
  const rel = targetC.clone().sub(o);
  const distance = rel.length();
  const angle = Math.acos(THREE.MathUtils.clamp(rel.dot(d) / distance, -1, 1));
  const radius = Math.asin(Math.min(1, target.radius / distance));
  if (angle > Math.max(radius, DEG)) return null;
  // (the body you're at, in front of it)
  const h = homeC.clone().sub(o);
  const th = h.dot(d);
  if (th > 0 && th < distance && h.lengthSq() - th * th < home.radius * home.radius) return null;
  // the point: where the ray meets it, or its edge nearest the ray
  const t = rel.dot(d);
  const miss = rel.lengthSq() - t * t;
  const r2 = target.radius * target.radius;
  const point = miss < r2 ? o.clone().addScaledVector(d, t - Math.sqrt(r2 - miss)) : o.clone().addScaledVector(d, t);
  point.sub(targetC);
  if (target === MOON) point.applyQuaternion(_qc.copy(sky.moonTurn).invert());
  const geo = target.toGeodetic(point.x, point.y, point.z);
  return { target, lat: geo.lat, lon: geo.lon };
}

const DEG = Math.PI / 180;
const toEcefFrom = (body, p) => (body === MOON ? p.applyQuaternion(sky.moonTurn).add(sky.moon) : p);
