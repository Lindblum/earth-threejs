import * as THREE from 'three';
import { VOID_LY, pushEdge, theVoid } from './theVoid.js';
import { surfaceNormal } from './geo.js';
import { EARTH, SKY, reachOf, turnFromEcef } from './bodies.js';

// Where the Earth is in the world. The viewer stays put (the XR origin is
// never moved or scaled); the Earth moves, turns and scales round them, so
// everything near them stays near the world's origin, where 32-bit floats
// are precise.
//
// The body placed: `body` (bodies.js), the Earth or the Moon: "ECEF" below is
// its own frame (the Moon's, there), "the Earth" it.
//
// The pose: a point on the ground, `p` (ECEF, on the ellipsoid, at the
// ground's `height` there), shows at world point `anchor`; `q` turns the
// Earth's frame into the world's, with the ground's up at p along the world's
// +Y (the horizon level there); `scale` is world metres per real metre (1:
// real size; 0.001: 1:1,000, a city in a room). So
//
//   world = T(anchor) · S(scale) · R(q) · T(-(p + up · height)) · ecef
//
// Moving (the sticks, a mouse drag) turns the Earth about its centre so that
// another point comes to the anchor, its frame carried with it, then levelled
// again. Scaling and turning (both grips, the wheel) happen about a point in
// the world, which stays put. And the anchor follows the viewer: each frame
// it's moved to the ground beneath them (when that's within a sliver of a
// degree round the Earth, so the turn that levels it can't be seen), so the
// ground's up is always theirs, and it's the ground beneath them that's
// followed as finer heights load.

//
// In Space (bodies.js SKY) you're inside it: a ball of stars, its wall at 1 from its middle, `eye`
// where you are in it. It's drawn SKY_SIZE across the world, so nothing a head does shows against it.
// There's no ground nor up there: moving takes you through it (fly), zooming toward its wall and back
// to its middle, turning turns it round you, and nothing's levelled or followed (stay).

const SKY_SIZE = 1e5; // world m: the ball's radius
// With Layers → Milky Way Stars on (`galaxy`), zooming out past its middle goes on backwards, away from the Sun, among the stars where
// they really are (`out`; starCloud.js): the ball's then so many light years across that the whole Milky Way's inside it, and
// (Layers → Galaxies, Quasars: galaxyCloud.js, quasars.js) the galaxies and quasars far beyond. How far out you can go is `reach`.
// Zooming's about what you're going round (`focus`: the Sun, or a star flown to), and so is turning at Orbit: Object.
/** The ball's radius, in light years. */
export const SKY_LY = 5e10;
/** How far from the Sun you can go (light years): round the Milky Way; with Layers → Galaxies on, among them; and with Quasars, past the last of those. */
export const REACH_LY = { stars: 190000, galaxies: 2e9, quasars: 4.2e10 };
const SUN_BACK_LY = 0.05; // back this near the Sun, you're at it as a world (its reach, bodies.js, a little further)
const NEAREST_LY = 0.1; // no nearer what you're going round; at the Sun, back in the middle
const SUN_TAKEN = Math.cos((2.5 * Math.PI) / 180); // zoomed toward this near the Sun is toward the Sun
const LANDMARK_NEAR = 5; // ...and near a big galaxy, toward that, while it's no more times further than what you're going round
const OUT_CLEARANCE = 100; // world m: what moving takes your height to be there: so its speed goes with how far you are from what you're going round
export const SCALE = Object.freeze({ max: 10 }); // the biggest the world gets (the smallest: see leastScale)
const ALOFT = 1; // (of the radius) from this high over a world, you fly straight, the view held still, not round it (see move)
const TOWARD = 0.25; // rad: ...and flown this near the way to it is toward it
const SETTLE = [0.7, 1.5]; // levelling after a hand-over takes this long (s), and so long more at this many rad a second
export const ZOOMING_MS = 450; // this soon after the last zoom, you're zooming still
const REANCHOR_MAX = 0.002; // rad: the ground beneath the viewer becomes the anchor when it's this near round the Earth
const HEIGHT_EASE = 10; // per second: the ground beneath you eases back to its height as you travel over hills
// A head that goes nearer the ground than this (or under it) is pushed back
// out: past the camera's near plane (5 cm, its corners up to about 10 cm off
// in a headset's wide view), so the ground's never cut open to show the void.
const HEAD_CLEARANCE = 0.3; // world m (twice the near plane's corners: the ground as drawn can stand a little off its heights)
const AROUND = 0.35; // world m: the ground this far round the head counts too (a slope rising beside it)
const AROUND_POINTS = 12; // (on two rings: half of them at half the way out)

const _x = new THREE.Vector3(1, 0, 0);
const _z = new THREE.Vector3(0, 0, 1);
const _y = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _s3 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Matrix4();
const _arr = [0, 0, 0];

/** The rotation turning the Earth's (or Moon's) frame at (lat, lon) into the world's: east to +X, up to +Y, north to -Z. */
export function enuQuaternion(lat, lon) {
  const [ux, uy, uz] = surfaceNormal(lat, lon);
  const east = new THREE.Vector3(-Math.sin(lon), Math.cos(lon), 0);
  const up = new THREE.Vector3(ux, uy, uz);
  const north = new THREE.Vector3().crossVectors(up, east);
  // rows: east, up, south
  _m.set(east.x, east.y, east.z, 0, up.x, up.y, up.z, 0, -north.x, -north.y, -north.z, 0, 0, 0, 0, 1);
  return new THREE.Quaternion().setFromRotationMatrix(_m);
}

/** How a camera looking at the stars at (lat, lon) (rad) from the Sky's middle is turned, in its frame, its up `roll` clockwise of north. */
export function skyCamera(lat, lon, roll = 0) {
  const ahead = new THREE.Vector3().fromArray(SKY.toCartesian(lat, lon, 0, _arr));
  const north = new THREE.Vector3(-Math.sin(lat) * Math.cos(lon), -Math.sin(lat) * Math.sin(lon), Math.cos(lat));
  const east = new THREE.Vector3(-Math.sin(lon), Math.cos(lon), 0);
  const up = north.multiplyScalar(Math.cos(roll)).addScaledVector(east, Math.sin(roll));
  const back = ahead.negate();
  return new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(new THREE.Vector3().crossVectors(up, back), up, back));
}

/** rad: the window's starting tilt, looking down (see Earth.jsx's DesktopControls). */
export const START_PITCH = -0.55;

export class EarthPose {
  constructor() {
    this.body = EARTH; // (bodies.js)
    this.p = new THREE.Vector3(); // ECEF, on the ellipsoid
    this.lat = 0;
    this.lon = 0;
    this.height = 0; // the ground's height at p, m
    this.q = new THREE.Quaternion();
    this.scale = 1e-3;
    this.realScale = false; // Display → Scale: 1:1: kept at real size (scaling moves you instead: see approach)
    this.pitch = START_PITCH; // rad: the window's camera tilted (looking down below 0); kept with the view (see toJSON). Not in XR: your head tilts it there
    this.anchor = new THREE.Vector3();
    this.matrix = new THREE.Matrix4();
    this.inverse = new THREE.Matrix4();
    this.clearance = 1; // the viewer's head above the ground beneath it, world m (see follow)
    this.groundY = 0; // the world height the ground beneath the viewer is kept at (see follow)
    this.anchored = false; // the anchor is beneath the viewer
    this.regrounded = true; // scaled or turned since: groundY taken afresh
    this.beneath = { lat: 0, lon: 0 }; // the point on the ground beneath the viewer's head (rad; see follow)
    this.head = new THREE.Vector3(0, 1.6, 0); // the viewer's head (world), as last followed
    this.eye = new THREE.Vector3(); // in Space: where you are in it (its frame, within 1 of its middle)
    this.galaxy = false; // Layers → Milky Way Stars
    this.reach = REACH_LY.stars; // ...and how far out among them, or among the galaxies, you can go (light years from the Sun)
    this.landmarks = []; // ...the big galaxies there (the Sky's frame): zoomed toward near one, it's toward it (galaxyCloud.js)
    this.away = false; // ...and you're out among them (see `out`)
    this.focus = new THREE.Vector3(); // ...going round this (the Sky's frame; the Sun: its middle)
    this.leaving = false; // past the Sun's reach: to be left for the Sky (context.js; Earth.jsx flies there)
    this.arriving = false; // ...and come back to the Sun from among the 3D stars (context.js inToSun)
    this.hub = null; // the world last left for its parent: zooming out goes on away from it (context.js)
    this.zoomedAt = -Infinity; // when last zoomed (performance.now())
    this.finding = null; // ...in, toward this world, out of the view as that began: on to it till the zooming stops, whatever passes under the pointer (context.js)
    this.nearby = null; // the nearest world but the one you're at: { body, distance (m) } (context.js)
    this.settling = null; // just handed over to another world, not level yet (see settle)
    this.skyNearest = 0.001; // ...and how near its wall you can go (by how fine the Sky Map is)
    this.roll = 0; // the window's roll near a world (rad, over 0: to the left), about the way you look; in Space it's the stars that are turned
    this.skyRoll = 0; // ...the way up the view is there, clockwise of north (rad)
    this.setLocation(0, 0);
  }

  /** The ground at (lat, lon) under `anchor` (world), facing `heading` (rad, clockwise from north). */
  setLocation(lat, lon, heading = 0, anchor = this.anchor, height = 0) {
    if (this.body === SKY) return void this.lookAtSky(lat, lon, heading);
    this.settling = null;
    this.lat = lat;
    this.lon = lon;
    this.p.fromArray(this.body.toCartesian(lat, lon, 0, _arr));
    this.height = height;
    this.q.copy(enuQuaternion(lat, lon)).premultiply(_q.setFromAxisAngle(_y, heading));
    this.anchor.copy(anchor);
    this.regrounded = true;
    this.update();
  }

  /** The way the world's -Z faces, clockwise from north (rad). */
  get heading() {
    if (this.body === SKY) return this.skyRoll;
    // north at p, in the world
    const n = _v.set(-Math.sin(this.lat) * Math.cos(this.lon), -Math.sin(this.lat) * Math.sin(this.lon), Math.cos(this.lat)).applyQuaternion(this.q);
    return Math.atan2(-n.x, -n.z);
  }

  update() {
    if (this.body === SKY) {
      this.matrix.makeTranslation(-this.eye.x, -this.eye.y, -this.eye.z);
      this.matrix.premultiply(_m.makeRotationFromQuaternion(this.q));
      this.matrix.premultiply(_s.makeScale(SKY_SIZE, SKY_SIZE, SKY_SIZE));
      this.matrix.premultiply(_m.makeTranslation(this.head.x, this.head.y, this.head.z));
      this.inverse.copy(this.matrix).invert();
      return this;
    }
    const [ux, uy, uz] = this.body.normal(this.lat, this.lon);
    _v.set(ux, uy, uz).multiplyScalar(this.height).add(this.p);
    this.matrix.makeTranslation(-_v.x, -_v.y, -_v.z);
    this.matrix.premultiply(_m.makeRotationFromQuaternion(this.q));
    this.matrix.premultiply(_s.makeScale(this.scale, this.scale, this.scale));
    this.matrix.premultiply(_m.makeTranslation(this.anchor.x, this.anchor.y, this.anchor.z));
    this.inverse.copy(this.matrix).invert();
    return this;
  }

  /** The turn from the Earth's own frame (ECEF, whichever body's home) into the world, into `out`: for the sky. */
  ecefTurn(out = new THREE.Quaternion()) {
    return out.multiplyQuaternions(this.q, turnFromEcef(this.body, _q2));
  }

  /** ECEF point `ecef` into the world, into `out`. */
  toWorld(ecef, out = new THREE.Vector3()) {
    return out.copy(ecef).applyMatrix4(this.matrix);
  }

  /** World point `world` into ECEF, into `out`. */
  toEcef(world, out = new THREE.Vector3()) {
    return out.copy(world).applyMatrix4(this.inverse);
  }

  /** The Earth turned about its centre by `r` (a quaternion, ECEF): the point at the anchor moves with it, then the anchor's up is levelled. */
  rotateEarth(r) {
    if (this.body === SKY) {
      this.eye.applyQuaternion(r);
      this.q.multiply(_q.copy(r).invert()).normalize();
      return void this.update();
    }
    // world = … R(q) T(-p) r⁻¹ · ecef  ==  … R(q r⁻¹) T(-r p) · ecef
    this.p.applyQuaternion(r);
    const geo = this.body.toGeodetic(this.p.x, this.p.y, this.p.z);
    this.lat = geo.lat;
    this.lon = geo.lon;
    this.p.fromArray(this.body.toCartesian(geo.lat, geo.lon, 0, _arr));
    this.q.multiply(_q.copy(r).invert()).normalize();
    if (this.settling) this.update(); // (not level yet: it would be at once)
    else this.level();
  }

  /** The anchor's up turned onto the world's +Y (a hair's turn about the anchor, after moving). */
  level() {
    if (this.body === SKY) return;
    const [ux, uy, uz] = this.body.normal(this.lat, this.lon);
    const up = _n.set(ux, uy, uz).applyQuaternion(this.q);
    this.q.premultiply(_q.setFromUnitVectors(up, _y));
    this.q.normalize();
    this.update();
  }

  /**
   * The anchor moved to the ground straight beneath world point `head` (standing at the anchor's
   * height), and the world levelled there, turned about the head. Returns the levelling's turn about the world's x (rad),
   * for a camera tilted only about x to follow (its view of the world kept).
   */
  reanchor(head) {
    if (this.body === SKY || this.settling) return 0;
    const e = this.toEcef(head, new THREE.Vector3());
    const geo = this.body.toGeodetic(e.x, e.y, e.z);
    const [ux, uy, uz] = this.body.normal(geo.lat, geo.lon);
    const g = new THREE.Vector3().fromArray(this.body.toCartesian(geo.lat, geo.lon, 0, _arr));
    this.toWorld(_n.set(ux, uy, uz).multiplyScalar(this.height).add(g), this.anchor);
    this.p.copy(g);
    this.lat = geo.lat;
    this.lon = geo.lon;
    const up = _n.set(ux, uy, uz).applyQuaternion(this.q);
    const turn = -Math.atan2(up.z, up.y); // (the turn about x taking that up onto +Y)
    // (levelled about the head, not the anchor: where the head is over the ground doesn't change)
    _q.setFromUnitVectors(up, _y);
    this.q.premultiply(_q).normalize();
    this.anchor.sub(head).applyQuaternion(_q).add(head);
    this.regrounded = true;
    this.update();
    return turn;
  }

  /** Too far from the world to go round it: moving flies you straight (see move). */
  get aloft() {
    return this.body !== SKY && this.clearance > ALOFT * this.body.radius * this.scale;
  }

  /**
   * The viewer flies `step` (world m, any way): along the ground and up or down, the view kept level with it, turning no
   * more than `most` (rad); or far from the world (windowed), straight on, the view held still, whatever's up there, till
   * you're near one again (see settle). In XR (`upright`) the world's always beneath you.
   */
  move(step, most, upright = false) {
    if (this.body === SKY) return void this.fly(step);
    if (upright || !(this.aloft || this.settling)) {
      this.rise(step.y);
      return void this.travel(step.setY(0), most);
    }
    this.settling ??= { t: 0, seconds: 0 };
    this.settling.held = true;
    if (this.aloft) {
      // (near enough toward the world: right at it, so it isn't flown past)
      const to = this.centre(_v).sub(this.head);
      const off = step.angleTo(to);
      if (off < TOWARD + Math.asin(Math.min(1, (this.body.radius * this.scale) / to.length()))) step = to.setLength(step.length());
    }
    this.anchor.sub(step);
    this.regrounded = true;
    this.update();
    // (nearer a world drawn small, it's drawn as much bigger, which nothing shows: else you'd be in it before you'd slowed down)
    const h = this.toEcef(this.head, _v).length() - this.body.radius;
    const grown = Math.min(Math.max(HEAD_CLEARANCE, this.head.y) / (Math.max(1, h) * this.scale), 1 / this.scale);
    if (grown > 1) this.scaleAbout(this.head, grown);
  }

  /** The viewer travels `delta` (world m, along the ground; as far up as you are), no further round than `most` (rad): the Earth turns under the anchor the other way. */
  travel(delta, most = Infinity) {
    if (this.body === SKY) return void this.fly(delta);
    const t = _v.copy(delta).divideScalar(this.scale).applyQuaternion(_q.copy(this.q).invert()); // (in the Earth's frame)
    const length = t.length();
    if (length < 1e-9) return;
    const axis = new THREE.Vector3().crossVectors(this.p, t).normalize();
    if (axis.lengthSq() < 0.5) return;
    this.rotateEarth(new THREE.Quaternion().setFromAxisAngle(axis, Math.min(most, length / (this.p.length() + Math.max(0, this.clearance / this.scale)))));
  }

  /** The world turned `angle` (rad, counter-clockwise seen from above) about the vertical line through world point `pivot`. */
  turnAbout(pivot, angle) {
    if (this.body === SKY) return void this.turnAboutAxis(pivot, _y, angle);
    _q.setFromAxisAngle(_y, angle);
    this.q.premultiply(_q);
    this.anchor.sub(pivot).applyQuaternion(_q).add(pivot);
    this.regrounded = true;
    this.update();
  }

  /** The world turned `angle` (rad) about the line through world point `pivot` along `axis` (a unit vector, world). */
  turnAboutAxis(pivot, axis, angle) {
    _q.setFromAxisAngle(axis, angle);
    if (this.body === SKY) {
      // (where you are in it then: where the head was, before the turn, from the pivot)
      this.eye.copy(this.toEcef(_v.copy(this.head).sub(pivot).applyQuaternion(_q2.copy(_q).invert()).add(pivot), _n));
      this.q.premultiply(_q).normalize();
      return void this.update();
    }
    this.q.premultiply(_q);
    this.anchor.sub(pivot).applyQuaternion(_q).add(pivot);
    this.regrounded = true;
    this.update();
  }

  /** The viewer rises `dy` (world m; down if less than 0): the world moves the other way, the ground followed at its new height. */
  rise(dy) {
    if (this.body === SKY) return void this.fly(_v.set(0, dy, 0));
    this.anchor.y -= dy;
    this.groundY -= dy;
    this.update();
  }

  /**
   * Scaling's stand-in at Scale 1:1: the viewer (`head`, world) moved along
   * the line to world point `pivot` (the ground looked at) so its distance
   * becomes 1/`factor` of what it was (toward it for a factor over 1), as
   * far as scaling by `factor` about `pivot` would seem to take you.
   */
  approach(pivot, head, factor) {
    if (this.body === SKY) return void this.zoomSky(pivot, factor);
    const k = 1 - 1 / factor;
    this.anchor.addScaledVector(_v.copy(head).sub(pivot), k);
    this.regrounded = true; // (the height you're at now kept: see follow)
    this.update();
  }

  /** The viewer's head put `h` m (real) above the ground beneath the anchor. */
  liftTo(h) {
    if (this.body === SKY) return;
    this.anchor.y = this.head.y - h * this.scale;
    this.regrounded = true;
    this.update();
  }

  /** The world's centre, in the world, into `out`. */
  centre(out = new THREE.Vector3()) {
    return out.set(0, 0, 0).applyMatrix4(this.matrix);
  }

  /** The smallest the world you're at gets: past where you'd be at its parent instead (context.js). */
  get leastScale() {
    return 0.1 / reachOf(this.body);
  }

  /** How far off the nearest world is (world m), the one you're at or another: moving goes as fast as it's far. */
  get pace() {
    if (this.body === SKY || !this.nearby) return this.clearance;
    return Math.min(this.clearance, Math.max(HEAD_CLEARANCE, this.nearby.distance * this.scale));
  }

  /**
   * Just handed over to another world (context.js), its up another way: each frame, in follow's place, the view rolled
   * nearer level, about the line `camera` looks along (its turn, world), or in XR (`upright`) the world turned nearer
   * straight beneath you, about `head`. While you zoom, or have flown off far from any world (`held`, see move), it waits (windowed). Once level, returns the turn to add to the window's pitch; till then, null.
   */
  settle(head, camera, dt, upright = false) {
    const s = this.settling;
    this.head.copy(head);
    const e = this.toEcef(head, new THREE.Vector3());
    const geo = this.body.toGeodetic(e.x, e.y, e.z);
    this.beneath.lat = geo.lat;
    this.beneath.lon = geo.lon;
    this.clearance = Math.max(HEAD_CLEARANCE, geo.h * this.scale);
    this.anchored = false;
    const up = new THREE.Vector3(...this.body.normal(geo.lat, geo.lon)).applyQuaternion(this.q);
    let axis;
    let angle;
    if (upright) {
      axis = new THREE.Vector3().crossVectors(up, _y);
      if (axis.lengthSq() < 1e-12) axis.set(1, 0, 0);
      axis.normalize();
      angle = up.angleTo(_y);
    } else {
      axis = new THREE.Vector3(0, 0, 1).applyQuaternion(camera);
      const right = up.dot(_v.set(1, 0, 0).applyQuaternion(camera));
      const above = up.dot(_v.set(0, 1, 0).applyQuaternion(camera));
      angle = Math.hypot(right, above) < 1e-4 ? 0 : Math.atan2(right, above);
    }
    if (!upright && ((s.held && this.aloft) || performance.now() - this.zoomedAt < ZOOMING_MS)) {
      s.t = s.seconds = 0;
      return null;
    }
    s.seconds ||= SETTLE[0] + Math.abs(angle) / SETTLE[1];
    const { smootherstep } = THREE.MathUtils;
    const was = smootherstep(s.t / s.seconds, 0, 1);
    s.t += dt;
    const now = smootherstep(s.t / s.seconds, 0, 1);
    this.turnAboutAxis(head, axis, angle * (now >= 1 ? 1 : (now - was) / (1 - was)));
    if (now < 1) return null;
    this.settling = null;
    return upright ? 0 : this.reanchor(head);
  }

  /** The world scaled by `factor` about world point `pivot` (within SCALE); returns the factor applied. */
  scaleAbout(pivot, factor) {
    if (this.body === SKY) return this.zoomSky(pivot, factor);
    if (this.realScale) return 1;
    const least = this.leastScale;
    const scale = THREE.MathUtils.clamp(this.scale * factor, least, SCALE.max);
    factor = scale / this.scale;
    this.scale = scale;
    this.anchor.sub(pivot).multiplyScalar(factor).add(pivot);
    this.regrounded = true;
    this.update();
    return factor;
  }

  /** A copy of the pose, for a gesture to work from (see gesture). */
  snapshot() {
    return { eye: this.eye.clone(), away: this.away, focus: this.focus.clone(), anchor: this.anchor.clone(), q: this.q.clone(), scale: this.scale, p: this.p.clone(), lat: this.lat, lon: this.lon, height: this.height };
  }

  /**
   * Both hands on the world: as it was at `start` (a snapshot, the hands'
   * midpoint `mid0` then), scaled by `factor` and turned by `angle` about the
   * midpoint, which has moved to `mid`. Returns the scale.
   */
  gesture(start, mid0, mid, factor, angle) {
    if (this.body === SKY) {
      // (the stars beyond the hands' midpoint held: nearer or further as the hands part or close, and kept beyond it)
      this.eye.copy(start.eye);
      this.away = start.away;
      this.focus.copy(start.focus);
      this.q.copy(start.q);
      this.update();
      const held = this.skyAlong(_v.copy(mid0).sub(this.head));
      this.zoomSky(this.toWorld(held, new THREE.Vector3()), factor);
      this.turnAbout(this.head, angle);
      if (this.out) {
        // (turned round what you're going round, as the hands go round you)
        const turn = _q2.setFromUnitVectors(_v.copy(mid0).sub(this.head).normalize(), _n.copy(mid).sub(this.head).normalize());
        const by = 2 * Math.acos(THREE.MathUtils.clamp(turn.w, -1, 1));
        if (by > 1e-5) this.turnAboutAxis(this.toWorld(this.focus), new THREE.Vector3(turn.x, turn.y, turn.z).normalize(), 2 * by);
        return this.scale;
      }
      const now = this.skyAlong(_v.copy(mid).sub(this.head));
      this.rotateEarth(_q2.setFromUnitVectors(now.normalize(), held.normalize()));
      return this.scale;
    }
    this.p.copy(start.p);
    this.lat = start.lat;
    this.lon = start.lon;
    this.height = start.height;
    this.scale = this.realScale ? start.scale : THREE.MathUtils.clamp(start.scale * factor, this.leastScale, SCALE.max); // (1:1: turned and dragged, not scaled)
    factor = this.scale / start.scale;
    _q.setFromAxisAngle(_y, angle);
    this.q.copy(start.q).premultiply(_q);
    this.anchor.copy(start.anchor).sub(mid0).multiplyScalar(factor).applyQuaternion(_q).add(mid);
    this.regrounded = true;
    this.update();
    return this.scale;
  }

  /**
   * Each frame: the anchor moved to the ground beneath `head` (world) when
   * that's near enough round the Earth (`heightAt(lat, lon)`: the ground's
   * height, null if not loaded), with no jump; then the world eased up or
   * down so that ground stays at `groundY`, the height it was at when last
   * scaled or turned. So travelling follows the ground's rise and fall, and
   * finer heights loading don't move you. A head nearer the ground than
   * HEAD_CLEARANCE (or under it) is pushed back out: nearer the ground as
   * drawn (`surfaceAt(lat, lon)`, else heightAt), there or within AROUND of
   * it. Sets `clearance` (the
   * head's height over the ground beneath it, world m) and `beneath`.
   *
   * `upright` (XR): first the world's turned about the head so the Earth's
   * centre is straight below it (the ground beneath it level), whatever the
   * scale; then the anchor can always be moved beneath the head.
   */
  follow(head, heightAt, dt, upright = false, surfaceAt = null) {
    const e = this.toEcef(head, new THREE.Vector3());
    const geo = this.body.toGeodetic(e.x, e.y, e.z);
    const [hx, hy, hz] = this.body.normal(geo.lat, geo.lon);
    this.beneath.lat = geo.lat;
    this.beneath.lon = geo.lon;
    this.head.copy(head);
    if (upright) {
      // (a turn about the head: the head's own place on the Earth doesn't change)
      const n = _n.set(hx, hy, hz).applyQuaternion(this.q);
      if (n.y < 1 - 1e-12) {
        _q.setFromUnitVectors(n, _y);
        this.q.premultiply(_q).normalize();
        this.anchor.sub(head).applyQuaternion(_q).add(head);
        this.update();
      }
    }
    const [ux, uy, uz] = this.body.normal(this.lat, this.lon);
    const apart = Math.acos(THREE.MathUtils.clamp(ux * hx + uy * hy + uz * hz, -1, 1));
    const near = apart < REANCHOR_MAX;
    if (!near && !upright) {
      // (too far round the Earth from the anchor to move it here: the world pushed away from the head along the
      // ground's up there instead, if the head's come too near it or under it, swinging fast round a small globe)
      this.anchored = false;
      const floor = Math.max(heightAt(geo.lat, geo.lon) ?? 0, this.floorNear(geo, surfaceAt ?? heightAt));
      const short = HEAD_CLEARANCE - (geo.h - floor) * this.scale;
      if (short > 0) {
        this.anchor.addScaledVector(_n.set(hx, hy, hz).applyQuaternion(this.q), -short);
        this.update();
      }
      this.clearance = Math.max(HEAD_CLEARANCE, (geo.h - (heightAt(geo.lat, geo.lon) ?? 0)) * this.scale);
      return;
    }
    const ground = heightAt(geo.lat, geo.lon) ?? (near ? this.height : 0);
    const g = new THREE.Vector3().fromArray(this.body.toCartesian(geo.lat, geo.lon, 0, _arr));
    this.toWorld(_v.set(hx, hy, hz).multiplyScalar(ground).add(g), this.anchor);
    this.p.copy(g);
    this.lat = geo.lat;
    this.lon = geo.lon;
    this.height = ground;
    this.level();
    if (this.regrounded || !this.anchored || !near) this.groundY = this.anchor.y;
    this.regrounded = false;
    this.anchored = true;
    const dy = this.groundY - this.anchor.y;
    if (Math.abs(dy) > 1e-6) this.anchor.y += dy * (1 - Math.exp(-HEIGHT_EASE * dt));
    // (the highest ground drawn at and round the head, above the ground the anchor stands on)
    const lift = Math.max(0, this.floorNear(geo, surfaceAt ?? heightAt) - ground) * this.scale;
    if (head.y - this.anchor.y - lift < HEAD_CLEARANCE) {
      this.anchor.y = head.y - HEAD_CLEARANCE - lift;
      this.groundY = Math.min(this.groundY, this.anchor.y);
    }
    this.clearance = head.y - this.anchor.y;
    this.update();
  }

  // --- in Space ---

  /** How far its wall is, at its nearest (1: you're in its middle). */
  get skyDistance() {
    return this.out ? 1 : Math.max(this.skyNearest, 1 - this.eye.length());
  }

  /** Out among the 3D stars, away from the Sun. */
  get out() {
    return this.away && this.body === SKY;
  }

  /** The Sky's ball's radius, in light years. */
  get skyLy() {
    return SKY_LY;
  }

  /** Light years from the Sun (0, but out among the 3D stars). */
  get sunDistance() {
    return this.out ? this.eye.length() * SKY_LY : 0;
  }

  /** Light years from what you're going round there. */
  get orbitDistance() {
    return this.out ? this.eye.distanceTo(this.focus) * SKY_LY : 0;
  }

  /** How far out you can go (its radii). */
  get edge() {
    return (theVoid.open && this.reach === REACH_LY.quasars ? VOID_LY : this.reach) / SKY_LY;
  }

  /** Stopped at the edge of it all, going out: true if it gives (theVoid.js). */
  pushOut() {
    return this.reach === REACH_LY.quasars && this.eye.length() > (0.8 * this.reach) / SKY_LY && !theVoid.open && pushEdge();
  }

  /** Back in the Sky's middle, at the Sun. */
  comeBack() {
    this.away = false;
    this.eye.set(0, 0, 0);
    this.focus.set(0, 0, 0);
    this.update();
  }

  /** Out among the 3D stars at `eye` (light years from the Sun), going round `focus` (light years; the Sun). */
  goOut(eye, focus = null) {
    this.away = true;
    this.eye.set(...eye).divideScalar(SKY_LY).clampLength(0, VOID_LY / SKY_LY);
    if (focus) this.focus.set(...focus).divideScalar(SKY_LY);
    else this.focus.set(0, 0, 0);
    this.update();
  }

  /** Into the Sky, in its middle, its frame turned into the world's by `q`. */
  enterSky(q) {
    this.body = SKY;
    this.scale = SKY_SIZE;
    this.q.copy(q);
    this.away = false;
    this.eye.set(0, 0, 0);
    this.focus.set(0, 0, 0);
    this.pitch = this.roll = 0;
    this.update();
  }

  /** The stars at (lat, lon) (rad: declination, right ascension) straight ahead, `distance` (1: from the middle) off, up `roll` clockwise of north. */
  lookAtSky(lat, lon, roll = 0, distance = this.skyDistance) {
    this.body = SKY;
    this.scale = SKY_SIZE;
    this.pitch = 0;
    this.away = false;
    this.focus.set(0, 0, 0);
    this.eye.fromArray(SKY.toCartesian(lat, lon, 0, _arr)).multiplyScalar(1 - THREE.MathUtils.clamp(distance, this.skyNearest, 1));
    this.q.copy(skyCamera(lat, lon, roll)).invert();
    this.update();
  }

  /** The point on its wall straight along world direction `d` from the head (its frame). */
  skyAlong(d, out = new THREE.Vector3()) {
    out.copy(d).applyQuaternion(_q.copy(this.q).invert()).normalize();
    const b = this.eye.dot(out);
    const t = -b + Math.sqrt(Math.max(0, b * b + 1 - this.eye.lengthSq()));
    return out.multiplyScalar(t).add(this.eye);
  }

  /** The viewer flies `delta` (world m) through it, stopping short of its wall. */
  fly(delta) {
    if (this.galaxy && !this.out && this.eye.lengthSq() < 1e-12) this.away = true; // (from the Sun: off among the 3D stars)
    if (this.out) {
      const far = Math.max(this.eye.distanceTo(this.focus), NEAREST_LY / SKY_LY);
      const most = Math.max(this.edge, this.eye.length()); // (no further, if you're past it already)
      this.eye.addScaledVector(_n.copy(delta).applyQuaternion(_q.copy(this.q).invert()), far / OUT_CLEARANCE);
      if (this.eye.length() > most * (1 + 1e-9)) this.pushOut();
      this.eye.clampLength(0, most);
      return void this.update();
    }
    this.eye.addScaledVector(_n.copy(delta).applyQuaternion(_q.copy(this.q).invert()), 1 / SKY_SIZE).clampLength(0, 1 - this.skyNearest);
    this.update();
  }

  /**
   * Toward the stars at world point `pivot`, on its wall (a factor over 1: what's left of the way divided
   * by it), or back toward its middle; they're kept where they are in the view. Returns the factor.
   */
  zoomSky(pivot, factor) {
    const at = this.toEcef(pivot, new THREE.Vector3());
    const line = at.clone().sub(this.eye);
    if (this.out || (this.galaxy && factor < 1 && this.eye.lengthSq() < 1e-12)) return this.zoomOut(line, factor);
    if (line.lengthSq() < 1e-12) line.copy(at.copy(this.skyAlong(_v.set(0, Math.sin(this.pitch), -Math.cos(this.pitch))))).sub(this.eye);
    if (factor > 1) {
      // (no nearer the wall than allowed: as much of the factor as there's room for)
      const to = (f) => _n.copy(at).addScaledVector(line, -1 / f);
      if (to(factor).length() > 1 - this.skyNearest) {
        let [lo, hi] = [1, factor];
        for (let i = 0; i < 24; i++) {
          const mid = (lo + hi) / 2;
          if (to(mid).length() > 1 - this.skyNearest) hi = mid;
          else lo = mid;
        }
        factor = lo;
      }
      this.eye.copy(to(factor));
    } else {
      const out = this.eye.length();
      if (out < 1e-9) return 1;
      this.eye.multiplyScalar(Math.max(0, 1 - (1 - out) / factor) / out);
      const now = _n.copy(at).sub(this.eye).normalize();
      this.q.multiply(_q.setFromUnitVectors(now, line.normalize())).normalize();
    }
    this.update();
    return factor;
  }

  /**
   * Out among the 3D stars, toward (a factor over 1) or away from the point along `line` (the Sky's frame) about as far as what
   * you're going round: so what's there under the pointer stays under it. Gone toward, that's what you go round from then on: the Sun,
   * if the line's near enough it (and, close to, back at it: `arriving`). Returns the factor.
   */
  zoomOut(line, factor) {
    const nearest = NEAREST_LY / SKY_LY;
    this.away = true;
    const from = Math.max(this.eye.distanceTo(this.focus), nearest);
    line.normalize();
    const ahead = _v.copy(this.focus).sub(this.eye).dot(line);
    const at = _n.copy(this.eye).addScaledVector(line, ahead > 0.2 * from ? ahead : from);
    const sun = this.eye.length();
    // (out past the last of it all, in is always back toward it, whichever way you look, till you're well inside: theVoid.js)
    const beyond = theVoid.open || sun > (1.001 * REACH_LY.quasars) / SKY_LY;
    if (factor > 1 && sun > 0 && (beyond || -this.eye.dot(line) / sun > SUN_TAKEN)) at.set(0, 0, 0);
    else if (factor > 1 && at.distanceTo(this.focus) < 0.03 * from) at.copy(this.focus); // (what you were going round)
    else if (factor > 1) {
      const big = this.landmarks.find((g) => {
        const way = _s3.copy(g).sub(this.eye);
        const d = way.length();
        return d > nearest && d < LANDMARK_NEAR * from && way.dot(line) / d > SUN_TAKEN;
      });
      if (big) at.copy(big);
    }
    const to = this.eye.clone().sub(at).divideScalar(factor).add(at);
    if (to.length() > Math.max(this.edge, sun) && !(factor < 1 && this.pushOut())) return 1; // (`sun`: how far you are from it now)
    if (factor > 1) {
      this.focus.copy(at);
      const sunward = at.lengthSq() === 0;
      if (to.distanceTo(at) < (sunward ? SUN_BACK_LY / SKY_LY : nearest)) {
        if (sunward) this.arriving = true;
        return 1;
      }
    } else if (this.focus.length() < 0.02 * to.length()) this.focus.set(0, 0, 0); // (so far out, round the Sun again)
    this.eye.copy(to);
    this.update();
    return factor;
  }

  /** The window's tilt (and roll) taken into the turn of the stars (there's no level there for it to be from): the view's the same. */
  foldPitch() {
    if (!this.pitch && !this.roll) return;
    this.q.premultiply(_q.setFromAxisAngle(_x, -this.pitch)).premultiply(_q.setFromAxisAngle(_z, -this.roll)).normalize();
    this.pitch = this.roll = 0;
    this.update();
  }

  /** Each frame there: the head at `head` (world), looking as `camera` (its turn in the world): where it's looking, and which way up, worked out. */
  stay(head, camera) {
    this.head.copy(head);
    this.anchor.copy(head);
    this.update();
    // (out among the 3D stars, only the way: not where on the wall)
    const at = this.out ? _v.set(0, 0, -1).applyQuaternion(camera).applyQuaternion(_q.copy(this.q).invert()) : this.skyAlong(_v.set(0, 0, -1).applyQuaternion(camera)).normalize();
    const { lat, lon } = SKY.toGeodetic(at.x, at.y, at.z);
    this.beneath.lat = lat;
    this.beneath.lon = lon;
    const up = _v.set(0, 1, 0).applyQuaternion(camera).applyQuaternion(_q.copy(this.q).invert());
    const east = -Math.sin(lon) * up.x + Math.cos(lon) * up.y;
    const north = -Math.sin(lat) * Math.cos(lon) * up.x - Math.sin(lat) * Math.sin(lon) * up.y + Math.cos(lat) * up.z;
    this.skyRoll = Math.atan2(east, north);
    this.clearance = this.out ? OUT_CLEARANCE : this.skyDistance * SKY_SIZE;
  }

  /** The highest ground (m, by `surfaceAt`) at `geo` and AROUND (world m) round it; -Infinity where none's loaded. */
  floorNear(geo, surfaceAt) {
    let top = surfaceAt(geo.lat, geo.lon) ?? -Infinity;
    const r = AROUND / this.scale / this.body.radius; // rad round the Earth
    const cosLat = Math.max(Math.cos(geo.lat), 1e-6);
    for (let i = 0; i < AROUND_POINTS; i++) {
      const a = (i / AROUND_POINTS) * 2 * Math.PI;
      const out = i % 2 ? r : r / 2;
      const h = surfaceAt(geo.lat + out * Math.cos(a), geo.lon + (out * Math.sin(a)) / cosLat);
      if (h != null && h > top) top = h;
    }
    return top;
  }

  /** What's kept between visits: { body, lat, lon (beneath the viewer), heading (degrees), scale, height (the head's above the ground, m) }. */
  toJSON() {
    if (this.body === SKY) return { body: 'sky', lat: THREE.MathUtils.radToDeg(this.beneath.lat), lon: THREE.MathUtils.radToDeg(this.beneath.lon), heading: THREE.MathUtils.radToDeg(this.skyRoll), pitch: 0, scale: 1, height: this.skyDistance, ...(this.out ? { away: this.eye.toArray().map((v) => v * SKY_LY), focus: this.focus.toArray().map((v) => v * SKY_LY) } : {}) };
    return { body: this.body.id, lat: THREE.MathUtils.radToDeg(this.beneath.lat), lon: THREE.MathUtils.radToDeg(this.beneath.lon), heading: THREE.MathUtils.radToDeg(this.heading), pitch: THREE.MathUtils.radToDeg(this.pitch), scale: this.scale, height: this.clearance / this.scale };
  }
}
