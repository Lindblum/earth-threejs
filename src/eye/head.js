// The head followed from the tracker's frames (tracker.js), against home: the place and the facing
// Set Home Position keeps (position.js), else those of the first face seen; R3 / the right button makes
// it where the head is now.
//   - Head Tracking (`offset`): how far the head is from home, steadied, in the view's terms (cm: x right,
//     y up, z back, away from the screen); the app moves its camera by that.
//   - Head Turning (`turning`): how far the view is turned for the face's turn from home's facing: a layer
//     over the way the app's controls point its camera (turnCamera.js), not a step. The face held still
//     holds the view still; the face home again, the view is where the controls have it.
// Home's facing stands for the way to the screen, so the camera may sit anywhere and point any way: at
// home you look at the screen, and a lean toward it is a lean in.

import { FARTHEST, NEAREST } from './position.js';

// the tracker's jitter (a few mm, more in depth): a move smaller than this is mostly held back, a bigger
// one mostly let through (no edge between, so a slow move doesn't stick and start), and a still head
// holds the view still; twice as much where the app asks (aiming, where the least shake shows)
const SLACK = { x: 0.5, y: 0.5, z: 1.2 }; // cm
// The webcam's readings (30 a second, 15 in dim light) come unevenly, and fewer than the frames drawn: they're
// put back on the even beat they were taken at, and the view played through them a beat late, so it
// moves on evenly between one and the next.
const PERIOD = { first: 1 / 30, least: 1 / 120, most: 0.15 }; // s: the beat
const LATE_S = 0.014; // later still, for a reading that's late
const ROUND_S = 0.015; // the corners at each reading rounded off
const REACH = 60; // cm: the most the head is taken to move across or up
// Tracking Smoothing (0..0.95; 0: only the steadying above and the filters' own): a median of more
// frames (single bad ones thrown out), the filters' cut-offs lowered, at rest and as speed loosens
// them (the jitter itself reads as speed), and a longer glide
const MEDIAN_MORE = 2; // frames either side, at most
const GLIDE_MORE_S = 0.1;
const MIN_CUTOFF = 0.5; // Hz
const BETA = 0.06;
// Head Turning: the face turned this far (degrees) off home's facing is ±1 (the panel's ring at the picture's edge)
const TURN_ACROSS = 23.4;
const TURN_UP = 13.7;
const MOST_TURN = (60 * Math.PI) / 180; // the most the face is taken to turn, across or up
const TURN_SLACK = (0.25 * Math.PI) / 180; // (as SLACK, for the face's angle)
const FACING_S = 0.15; // the facing a new home takes, steadied over about this
const STALE_MS = 400; // the face unseen this long: no turn

const DEG = Math.PI / 180;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const alpha = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
const median = (list) => [...list].sort((a, b) => a - b)[(list.length - 1) >> 1];

/** `v` (the camera's axes) in home's, for the facing `forward`: x to the player's left, y up, z ahead of them (upright: the head's own tilt to a side left out). */
function homeAxes(forward) {
  const n = Math.hypot(forward[0], forward[2]) || 1;
  const x = [forward[2] / n, 0, -forward[0] / n];
  const y = [forward[1] * x[2], forward[2] * x[0] - forward[0] * x[2], -forward[1] * x[0]];
  return (v) => [dot(v, x), dot(v, y), dot(v, forward)];
}

/** `place` from `home` ({ place, axes }), in the view's terms (cm): { x (right), y (up), z (back) }. */
function offsetFrom(place, home) {
  const [x, y, z] = home.axes(place.map((v, k) => v - home.place[k]));
  return { x: -x, y, z: -z };
}

/** A few values as the view shows them: played evenly through their readings, a little late. */
class Glide {
  constructor(keys) {
    this.keys = keys;
    this.reset();
  }

  reset() {
    this.shown = Object.fromEntries(this.keys.map((k) => [k, 0]));
    this.held = { ...this.shown }; // (the last reading, its jitter held back)
    this.path = []; // the last few of those, [{ at (s, the beat's), ...values }]
    this.clock = null; // the beat's time, by the frames drawn
  }

  /** `target`: the values of the reading taken `at` (s, on the beat); `slack(k)`: the jitter held back; `late`: how far behind to play (s); `round`: the rounding (s). */
  step(target, at, slack, dt, late, round) {
    this.clock = this.clock === null ? at : this.clock + dt;
    if (at !== this.path.at(-1)?.at) {
      const off = at - this.clock;
      this.clock += Math.abs(off) > 0.1 ? off : off * 0.05;
      if (!this.path.length) this.path.push({ at: at - PERIOD.first, ...this.held });
      for (const k of this.keys) {
        const d = target[k] - this.held[k];
        this.held[k] += d * (d * d / (d * d + slack(k) ** 2)) ** 2;
      }
      this.path.push({ at, ...this.held });
    }
    const now = this.clock - late;
    while (this.path.length > 2 && this.path[1].at <= now) this.path.shift();
    const [a, b] = this.path;
    const share = Math.min(1, Math.max(0, (now - a.at) / (b.at - a.at)));
    const near = 1 - Math.exp(-dt / round);
    for (const k of this.keys) this.shown[k] += (a[k] + (b[k] - a[k]) * share - this.shown[k]) * near;
    return this.shown;
  }
}

/** An offset in words: "3 cm left, 2 cm in", or "at home". */
export function offsetText(o) {
  const part = (v, pos, neg) => (Math.abs(v) < 1 ? null : `${Math.round(Math.abs(v))} cm ${v > 0 ? pos : neg}`);
  return [part(o.x, 'right', 'left'), part(o.y, 'up', 'down'), part(o.z, 'back', 'in')].filter(Boolean).join(', ') || 'at home';
}

/**
 * The 1€ filter (Casiez et al.) over a few values together, after a median: steady when still, quick
 * when moving. `cutoff` (Hz, at rest), `beta` (how much speed loosens it) and `frames` (the median's)
 * may change as it runs; `each`: the values' speeds taken apart, not as one.
 */
class Steady {
  constructor(each = false) {
    this.each = each;
    this.reset();
  }

  reset() {
    this.x = null;
    this.recent = [];
  }

  filter(raw, t, { cutoff, beta, frames }) {
    this.recent.push(raw);
    while (this.recent.length > frames) this.recent.shift();
    const m = raw.map((_, i) => median(this.recent.map((p) => p[i])));
    if (!this.x) {
      this.x = m;
      this.dx = m.map(() => 0);
    } else {
      const dt = Math.max(1e-3, t - this.t);
      this.dx = this.dx.map((d, i) => d + alpha(1, dt) * ((m[i] - this.x[i]) / dt - d));
      const speed = Math.hypot(...this.dx);
      this.x = this.x.map((v, i) => v + alpha(cutoff + beta * (this.each ? Math.abs(this.dx[i]) : speed), dt) * (m[i] - v));
    }
    this.t = t;
    return this.x;
  }
}

export class HeadTracker {
  constructor() {
    this.saved = null;
    this.places = new Steady(true);
    this.turns = new Steady();
    this.moveGlide = new Glide(['x', 'y', 'z']);
    this.turnGlide = new Glide(['yaw', 'pitch']);
    this.setSmoothing(0, 0);
    this.reset();
  }

  /** The home set ({ place, forward }: position.js), or null for the first face seen. */
  setHome(home) {
    this.saved = home;
    this.reset();
  }

  /** Tracking Smoothing and Path Smoothing, 0..0.95. */
  setSmoothing(tracking, turning) {
    this.smoothing = tracking;
    this.placeSteadying = { cutoff: MIN_CUTOFF * (1 - 0.6 * tracking), beta: BETA * (1 - tracking), frames: 1 + 2 * Math.round(tracking * MEDIAN_MORE) };
    // (the turn's in shares of the half-view; at most 9 frames, 0.15 s late)
    this.turnSteadying = { cutoff: 3 * (1 - turning) ** 2 + 0.05, beta: 0.3 * (1 - turning), frames: 1 + 2 * Math.round(turning * 4) };
  }

  /** Forgets the head (nothing using it): the home set is home again. */
  reset() {
    this.home = null;
    this.wantHome = false;
    this.place = null; // the head's place, steadied (the camera's space); a face lost, its last
    this.facing = null; // the way the face points, steadied
    this.turned = null; // Head Turning's { x, y }, steadied
    this.seenAt = -Infinity;
    this.lastTime = null;
    this.period = PERIOD.first; // s between readings, as they've been coming
    this.beat = null; // s: when the last was taken, evened out
    this.places.reset();
    this.centre();
  }

  centre() {
    this.turns.reset();
    this.moveGlide.reset();
    this.turnGlide.reset();
  }

  /** R3 / the right button: where the head is next becomes home. */
  recenter() {
    this.wantHome = true;
  }

  /** Takes in the tracker's frame `latest` (or null), once each. */
  read(latest) {
    if (!latest?.face || latest.time === this.lastTime || !latest.place.every(Number.isFinite) || latest.place[2] > -5) return;
    const apart = (latest.time - (this.lastTime ?? -Infinity)) / 1000;
    const t = this.onBeat(latest.time / 1000, apart);
    const forward = latest.rotation.slice(6); // (the head's z axis: the way it faces)
    this.place = this.places.filter(latest.place, t, this.placeSteadying);
    const k = this.facing ? 1 - Math.exp(-(latest.time - this.lastTime) / 1000 / FACING_S) : 1;
    const f = k === 1 ? forward : this.facing.map((v, i) => v + (forward[i] - v) * k);
    this.facing = f.map((v) => v / Math.hypot(...f));
    this.lastTime = this.seenAt = latest.time;
    if (!this.home || this.wantHome) {
      const from = !this.wantHome && this.saved?.place ? this.saved : { place: this.place, forward: this.facing };
      this.home = { place: [...from.place], axes: homeAxes(from.forward ?? [0, 0, 1]) };
      this.wantHome = false;
      this.centre();
    }
    const [x, y, z] = this.home.axes(forward);
    if (z > 0.1) {
      const [sx, sy] = this.turns.filter([-x / z / Math.tan(TURN_ACROSS * DEG), y / Math.hypot(x, z) / Math.tan(TURN_UP * DEG)], t, this.turnSteadying);
      this.turned = { x: sx, y: sy };
    }
  }

  /** The time (s) of a reading come at `time`, `apart` from the last, on the even beat they were taken at. */
  onBeat(time, apart) {
    if (this.beat === null || apart > PERIOD.most) return (this.beat = time); // (the first, or the face was lost)
    this.period += (Math.max(PERIOD.least, apart) - this.period) * 0.05;
    const next = this.beat + this.period;
    const off = time - next;
    // (off by half a beat: a reading was missed, or the beat has changed)
    this.beat = Math.abs(off) > this.period / 2 ? Math.max(time, this.beat + PERIOD.least) : next + off * 0.1;
    return this.beat;
  }

  /** Head Turning: how far the face is turned from home's facing, { x (right), y (up) }, ±1 at the view's edges; or null with no face at `now` (performance.now()). */
  turn(now) {
    if (!this.turned || now - this.seenAt >= STALE_MS) return null;
    const clamp = (v) => Math.min(1, Math.max(-1, v));
    return { x: clamp(this.turned.x), y: clamp(this.turned.y) };
  }

  /**
   * Head Turning: how far to turn the view from where the app's controls point it, { yaw (+: left), pitch
   * (+: up) } (radians; give it to turnCamera), or null before a face is seen; a face lost, its last.
   * `dt`, the frame's seconds; `multiplier`: Turn Multiplier (1: as far as the face); `steadier`: more
   * jitter held back.
   */
  turning(dt, multiplier = 1, steadier = false) {
    if (!this.turned) return null;
    const limit = (a) => Math.min(MOST_TURN, Math.max(-MOST_TURN, a));
    const target = {
      yaw: limit(-Math.atan(this.turned.x * Math.tan(TURN_ACROSS * DEG))),
      pitch: limit(Math.atan(this.turned.y * Math.tan(TURN_UP * DEG))),
    };
    const shown = this.turnGlide.step(target, this.beat, () => TURN_SLACK * (steadier ? 2 : 1), dt, this.period + LATE_S, ROUND_S);
    return { yaw: shown.yaw * multiplier, pitch: shown.pitch * multiplier };
  }

  /** The head from home, its last jitter not held back, for words: { x, y, z } (cm), or null. */
  away() {
    return this.home && this.place ? offsetFrom(this.place, this.home) : null;
  }

  /** Head Tracking: the head's offset from home, { x, y, z } (cm), or null before a home. `dt`, the frame's seconds; `steadier`: more jitter held back. */
  offset(dt, steadier = false) {
    const o = this.away();
    if (!o) return null;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    // (in and back: over the tracker's whole range, and never up to the screen itself)
    const d = -this.home.place[2];
    const near = Math.max(-0.7 * d, Math.min(0, NEAREST - d));
    const target = { x: clamp(o.x, -REACH, REACH), y: clamp(o.y, -REACH, REACH), z: clamp(o.z, near, Math.max(0, FARTHEST - d)) };
    const round = ROUND_S + GLIDE_MORE_S * this.smoothing;
    return { ...this.moveGlide.step(target, this.beat, (k) => SLACK[k] * (steadier ? 2 : 1), dt, this.period + LATE_S, round) };
  }
}
