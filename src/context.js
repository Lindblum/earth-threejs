import * as THREE from 'three';
import { BODIES, SKY, WORLDS, bodyCentre, bodyToEcef, ecefToBody, reachOf } from './bodies.js';
import { bodyUnderRay, placeEye } from './flight.js';

// Which world you're at, by where you are. The worlds hang together as they go round one another (bodies.js
// `parent`): a moon in its planet's space, the planets in the Sun's, the Sun in the Sky. Gone further from the world
// you're at than its reach (reachOf: so many times its size), you're at its parent; come near enough one of the
// worlds that go round it, you're at that one. Its tiles are the ones loaded, its ground's up yours, the coordinates its.
//
// Handed over, you stay where you are, looking at the same thing: only the frame changes. The new world's up is
// another way, so the view's rolled level (in XR, the world's turned until it's beneath you) over a moment (EarthPose.settle).
//
// Zooming keeps to the scale of what's near: out from a world, it's that world you go on leaving, though you're at its
// parent by then, until the parent's as near; in toward one under the pointer, you go no faster than the worlds near you allow.

const ENTER = 0.7; // of a world's reach: this near, you're at it (less than its reach, so you don't go to and fro at the edge)
const ALOFT = 0.1; // (of the radius) this high over a world, zooming in goes toward another one under the pointer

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
  const h = Math.max(1, bodyCentre(to).distanceTo(eye) - to.radius);
  placeEye(pose, to, eye, h, pose.ecefTurn(new THREE.Quaternion()), pose.realScale ? pose.scale : Math.max(0.3, pose.head.y) / h, pose.head.clone());
  pose.settling = { t: 0, seconds: 0 };
}

/** Each frame (not while flying): the world you're at, by how far from it, and near which others, you are. Past the Sun's reach, sets pose.leaving: off to the Sky. */
export function updateContext(pose) {
  if (pose.body === SKY) return void (pose.nearby = null);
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

/** What zooming along world `ray` is about: another world there ({ world }), or the ground `hit` ({ body, ecef }); else null. */
export function zoomAim(pose, ray, hit) {
  if (pose.body !== SKY && ray && pose.clearance > ALOFT * pose.body.radius * pose.scale) {
    const other = bodyUnderRay(pose, ray);
    if (other) return { world: other.target };
  }
  return hit ? { body: pose.body, ecef: hit.ecef.clone() } : null;
}

/** `body`'s centre in the world, into `out`. */
const centreInWorld = (pose, body, out) => pose.toWorld(ecefToBody(pose.body, _at.copy(bodyCentre(body))), out);

/** Zoomed by `factor` (over 1: in) about `aim` (see zoomAim), the head at `head` (world): the world scaled, or at Scale 1:1 you moved. */
export function zoomStep(pose, aim, factor, head) {
  const inSky = pose.body === SKY;
  const beside = !inSky && pose.nearby && pose.nearby.distance * pose.scale < pose.clearance ? pose.nearby : null; // (another world, nearer than the one you're at)
  const pivot = new THREE.Vector3();
  if (beside && (factor < 1 || !aim)) centreInWorld(pose, beside.body, pivot);
  else if (aim?.world && aim.world !== pose.body && !inSky) centreInWorld(pose, aim.world, pivot);
  else if (aim?.ecef && (aim.body === pose.body || (!inSky && aim.body !== SKY))) {
    _at.copy(aim.ecef);
    pose.toWorld(aim.body === pose.body ? _at : ecefToBody(pose.body, bodyToEcef(aim.body, _at)), pivot);
  } else if (pose.realScale) pivot.set(head.x, pose.anchor.y, head.z);
  else pivot.copy(pose.anchor);
  if (factor > 1 && (beside || aim?.world)) {
    // (no further at once than the nearest world's away, times as much)
    const way = pivot.distanceTo(head);
    const most = pose.pace * (factor - 1);
    if (way * (1 - 1 / factor) > most) factor = 1 / (1 - most / way);
  }
  if (pose.realScale) pose.approach(pivot, head, factor);
  else pose.scaleAbout(pivot, factor);
}
