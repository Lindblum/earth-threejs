import * as THREE from 'three';
import { BODIES, SKY, SUN, WORLDS, bodyCentre, bodyToEcef, ecefToBody, reachOf } from './bodies.js';
import { bodyUnderRay, placeEye } from './flight.js';
import { ZOOMING_MS } from './EarthPose.js';
import { sky } from './sky.js';

// Which world you're at, by where you are. The worlds hang together as they go round one another (bodies.js
// `parent`): a moon in its planet's space, the planets in the Sun's, the Sun in Space. Gone further from the world
// you're at than its reach (reachOf: so many times its size), you're at its parent; come near enough one of the
// worlds that go round it, you're at that one. Its tiles are the ones loaded, its ground's up yours, the coordinates its.
//
// Handed over, you stay where you are, looking at the same thing: only the frame changes. The new world's up is
// another way, so the view's rolled level (in XR, the world's turned until it's beneath you) over a moment (EarthPose.settle).
//
// Zooming keeps to the scale of what's near: out from a world, it's that world you go on leaving, though you're at its
// parent by then (`pose.hub`): straight back the way you look, faster the further it is, so all that's round it gathers into the
// middle of the view as it shrinks; in toward one under the pointer, you go no faster than the worlds near you allow.

const ENTER = 0.7; // of a world's reach: this near, you're at it (less than its reach, so you don't go to and fro at the edge)
const ALOFT = 0.1; // (of the radius) this high over a world, zooming in goes toward another one under the pointer

const LY = 9.4607e15; // m
const IN_VIEW = 0.3; // rad: a world whose edge is this near the middle of the view is in it
const FIND_TURN = 0.7; // ...and one that isn't, zoomed in on, is turned to, so many rad each time e nearer
const BY_THE_SUN = (3 * Math.PI) / 180;

const _right = new THREE.Vector3(1, 0, 0);
const _back = new THREE.Vector3(0, 0, 1);
const _turn = new THREE.Quaternion();
const _eye = new THREE.Vector3();
const _at = new THREE.Vector3();

/** The world nearest you but the one you're at: { body, distance (to its surface, m) }, into pose.nearby. */
function lookRound(pose, eye) {
  let near = null;
  for (const body of WORLDS) {
    if (body === pose.body) continue;
    const distance = Math.max(1, bodyCentre(body).distanceTo(eye) - body.radius);
    if (!near || distance < near.distance) near = { body, distance };
  }
  pose.nearby = near;
}

/** `pose` handed over to world `to`: the eye where it is, looking the same way. */
function handOver(pose, to, eye) {
  pose.hub = pose.body.parent === to.id ? pose.body : null;
  const h = Math.max(1, bodyCentre(to).distanceTo(eye) - to.radius);
  placeEye(pose, to, eye, h, pose.ecefTurn(new THREE.Quaternion()), pose.realScale ? pose.scale : Math.max(0.3, pose.head.y) / h, pose.head.clone());
  pose.settling = { t: 0, seconds: 0, held: pose.settling?.held };
}

/** Each frame (not while flying): the world you're at, by how far from it, and near which others, you are. Past the Sun's reach, sets pose.leaving: off to the Sky. */
export function updateContext(pose) {
  if (pose.body === SKY) return void (pose.nearby = pose.hub = null);
  const home = pose.body;
  const eye = bodyToEcef(home, pose.toEcef(pose.head, _eye));
  if (bodyCentre(home).distanceTo(eye) > reachOf(home)) {
    const parent = BODIES[home.parent];
    if (parent === SKY) pose.leaving = true;
    else if (parent) handOver(pose, parent, eye);
  } else {
    let best = null;
    for (const body of WORLDS) {
      if (body.parent !== home.id) continue;
      const share = bodyCentre(body).distanceTo(eye) / reachOf(body);
      if (share < ENTER && (!best || share < best.share)) best = { body, share };
    }
    if (best) handOver(pose, best.body, eye);
  }
  lookRound(pose, eye);
}

/**
 * Zooming out past the Sun's reach with Layers → Milky Way Stars on (windowed): on among them from where you are, looking the same way, without a stop.
 * `head`: the eye (world).
 */
export function outToStars(pose, head) {
  const eye = bodyToEcef(pose.body, pose.toEcef(head, new THREE.Vector3())).sub(sky.sunAt);
  const turn = pose.ecefTurn(new THREE.Quaternion()).multiply(sky.stars); // (the stars' frame into the world)
  eye.applyQuaternion(_turn.copy(sky.stars).invert()).divideScalar(LY);
  pose.settling = null;
  pose.enterSky(turn.premultiply(_turn.setFromAxisAngle(_right, -pose.pitch)).premultiply(_turn.setFromAxisAngle(_back, -pose.roll)));
  SKY.at.set(0, 0, 0);
  pose.head.copy(head);
  pose.goOut(eye.toArray());
}

/** ...and zooming in from them on the Sun, come this near it (EarthPose.arriving): at the Sun as a world, from where you are, looking the same way. */
export function inToSun(pose, head) {
  const E = pose.eye.clone().multiplyScalar(pose.skyLy * LY).applyQuaternion(sky.stars);
  const h = Math.max(1, E.length() - SUN.radius);
  const turn = pose.q.clone().multiply(_turn.copy(sky.stars).invert()); // (the Earth's frame into the world)
  pose.away = false;
  placeEye(pose, SUN, E.add(sky.sunAt), h, turn, pose.realScale ? 1 : Math.max(0.3, head.y) / h, head.clone());
  pose.settling = { t: 0, seconds: 0 };
}

/** Is `body` so near the Sun in the view, from out here, that it's the Sun that's meant? (From far off, all the planets are.) */
function besideSun(pose, body) {
  const eye = bodyToEcef(pose.body, pose.toEcef(pose.head, _eye));
  const toSun = new THREE.Vector3().copy(sky.sunAt).sub(eye);
  const to = _at.copy(bodyCentre(body)).sub(eye);
  return to.length() > 0.5 * toSun.length() && to.angleTo(toSun) < BY_THE_SUN;
}

/** What zooming along world `ray` is about: another world there ({ world }), or the ground `hit` ({ body, ecef }); else null. */
export function zoomAim(pose, ray, hit) {
  if (pose.body !== SKY && ray && pose.clearance > ALOFT * pose.body.radius * pose.scale) {
    const other = bodyUnderRay(pose, ray);
    if (other && pose.body === SUN && besideSun(pose, other.target)) return { world: SUN };
    if (other) return { world: other.target };
  }
  return hit ? { body: pose.body, ecef: hit.ecef.clone() } : null;
}

/** `body`'s centre in the world, into `out`. */
const centreInWorld = (pose, body, out) => pose.toWorld(ecefToBody(pose.body, _at.copy(bodyCentre(body))), out);

/** Zooming in with nothing under the pointer or ahead: toward the world you're at, the one just left or the one nearest you: whichever's nearest the middle of the view; none in it, back to the one just left. */
function worldAhead(pose, head) {
  const ahead = new THREE.Vector3(0, Math.sin(pose.pitch), -Math.cos(pose.pitch));
  let best = null;
  for (const body of new Set([pose.body, pose.hub, pose.nearby?.body])) {
    if (!body) continue;
    const off = centreInWorld(pose, body, new THREE.Vector3()).sub(head).angleTo(ahead);
    if (!best || off < best.off) best = { body, off };
  }
  if (best.off < 2 * IN_VIEW) return best.body;
  return pose.hub ?? (pose.body === SUN && pose.nearby ? pose.nearby.body : pose.body);
}

/** Zooming in by `factor` from far off on `body`, out of the view: the view turned some of the way to it. */
function turnTo(pose, body, factor, head) {
  const to = centreInWorld(pose, body, new THREE.Vector3()).sub(head);
  const ahead = new THREE.Vector3(0, Math.sin(pose.pitch), -Math.cos(pose.pitch));
  const off = to.angleTo(ahead) - Math.asin(Math.min(1, (body.radius * pose.scale) / to.length())) - IN_VIEW;
  if (off <= 0) return;
  pose.finding = body;
  const axis = to.cross(ahead);
  if (axis.lengthSq() < 1e-12 * ahead.lengthSq()) axis.copy(_right); // (right behind you)
  pose.settling ??= { t: 0, seconds: 0 }; // (levelled again once it's near)
  pose.settling.held = true;
  pose.turnAboutAxis(head, axis.normalize(), Math.min(off, FIND_TURN * Math.log(factor)));
}

/** Zoomed by `factor` (over 1: in) about `aim` (see zoomAim), the head at `head` (world): the world scaled, or at Scale 1:1 you moved. */
export function zoomStep(pose, aim, factor, head) {
  const inSky = pose.body === SKY;
  const beside = !inSky && pose.nearby && pose.nearby.distance * pose.scale < pose.clearance ? pose.nearby : null; // (another world, nearer than the one you're at)
  const pivot = new THREE.Vector3();
  if (inSky || factor < 1 || performance.now() - pose.zoomedAt > ZOOMING_MS || (pose.finding === pose.body && !pose.aloft)) pose.finding = null;
  const lost = pose.finding ?? (!inSky && !aim && factor > 1 && (beside || pose.settling || pose.aloft) ? worldAhead(pose, head) : null);
  if (lost && pose.aloft) turnTo(pose, lost, factor, head);
  pose.zoomedAt = performance.now(); // (not levelled meanwhile: see EarthPose.settle)
  const hub = !inSky && factor < 1 && pose.hub;
  if (hub) {
    const away = centreInWorld(pose, hub, pivot).distanceTo(head);
    pivot.set(0, Math.sin(pose.pitch), -Math.cos(pose.pitch)).multiplyScalar(away).add(head);
  } else if (lost === pose.body) {
    // (its ground beneath you)
    centreInWorld(pose, lost, pivot).sub(head).setLength(pose.clearance).add(head);
  } else if (lost) centreInWorld(pose, lost, pivot);
  else if (beside && factor < 1) centreInWorld(pose, beside.body, pivot);
  else if (aim?.world && aim.world !== pose.body && !inSky) centreInWorld(pose, aim.world, pivot);
  else if (aim?.ecef && (aim.body === pose.body || (!inSky && aim.body !== SKY))) {
    _at.copy(aim.ecef);
    pose.toWorld(aim.body === pose.body ? _at : ecefToBody(pose.body, bodyToEcef(aim.body, _at)), pivot);
  } else if (pose.realScale) pivot.set(head.x, pose.anchor.y, head.z);
  else pivot.copy(pose.anchor);
  if (factor > 1 && (beside || aim?.world || (lost && lost !== pose.body))) {
    // (no further at once than the nearest world's away, times as much)
    const way = pivot.distanceTo(head);
    const most = pose.pace * (factor - 1);
    if (way * (1 - 1 / factor) > most) factor = 1 / (1 - most / way);
  }
  if (pose.realScale) pose.approach(pivot, head, factor);
  else pose.scaleAbout(pivot, factor);
  if (hub && !pose.realScale) {
    // (its size about you put back to suit how far it is, which nothing shows: else, gone back so far, it would run out of sizes)
    const h = Math.max(1, pose.toEcef(head, _at).length() - pose.body.radius);
    pose.scaleAbout(head, Math.max(0.3, head.y) / (h * pose.scale));
  }
}
