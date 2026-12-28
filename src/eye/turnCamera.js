// Head Turning's layer on a three.js camera (head.js's `turning`), over the way the app's controls point it.

import * as THREE from 'three';

const STEEPEST = (89 * Math.PI) / 180; // (never over the top: the view would flip)
const _up = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();
const RIGHT = new THREE.Vector3(1, 0, 0);

/**
 * Turns `camera` from where its controls point it by `angles` ({ yaw (+: left), pitch (+: up) }, radians), about its own
 * `up`, so the horizon stays level. Not a step: each frame starts from the controls' own orientation again, so put that
 * back before they (or anything that goes by it) next move the camera.
 */
export function turnCamera(camera, { yaw, pitch }) {
  _up.copy(camera.up).normalize();
  const slope = Math.asin(Math.min(1, Math.max(-1, _dir.set(0, 0, -1).applyQuaternion(camera.quaternion).dot(_up))));
  const to = Math.min(Math.max(STEEPEST, slope), Math.max(Math.min(-STEEPEST, slope), slope + pitch));
  camera.quaternion.premultiply(_q.setFromAxisAngle(_up, yaw)).multiply(_q.setFromAxisAngle(RIGHT, to - slope));
}
