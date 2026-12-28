import * as THREE from 'three';
import { useEffect } from 'react';
import { HeadTracker } from './eye/head.js';
import { turnCamera } from './eye/turnCamera.js';
import { SKY } from './bodies.js';

// Controls → Head Tracking and Head Turning (eye/: threejs-ui's, unchanged), on the windowed view. DesktopControls
// stands the camera in its place again each frame, so the lean and the turn are only ever added: after the pose has settled for the
// frame (it goes by where you stand, not by how you lean), before the tiles are picked for what's then seen (Earth.jsx).

const head = new HeadTracker();
/** As App.jsx last drew it: `tracks`, `turns` (each on, a camera chosen, windowed). */
const now = { tracker: null, tracks: false, turns: false, parallax: 1, multiplier: 1 };
const _lean = new THREE.Vector3();
const NEAREST = 0.3; // world m: a lean stops this far above the ground (EarthPose.js's HEAD_CLEARANCE)

/** `tracking`: useCameraTracking's; `settings`: App's (eye/options.js's among them); `enabled`: windowed. */
export function useHeadView(tracking, settings, enabled) {
  const { home } = tracking;
  const tracks = enabled && tracking.headTracking;
  const turns = enabled && tracking.headTurning;
  Object.assign(now, { tracker: tracking.tracker, tracks, turns, parallax: settings.headParallax, multiplier: settings.turnMultiplier });
  useEffect(() => head.setHome(home), [home]);
  useEffect(() => head.setSmoothing(settings.headSmoothing, settings.eyeSmoothing), [settings.headSmoothing, settings.eyeSmoothing]);
  useEffect(() => {
    if (!tracks && !turns) head.reset();
  }, [tracks, turns]);
}

/**
 * Per frame: leans `camera` by the head's offset from home (a real head's cm, whatever the world's scale, as in XR), and
 * turns it by the face's turn from home (Head Turning), both over where DesktopControls stood it this frame.
 */
export function headCamera(camera, pose, dt) {
  if (!now.tracks && !now.turns) return;
  head.read(now.tracker.latest);
  const offset = now.tracks ? head.offset(dt) : null;
  const turn = now.turns ? head.turning(dt, now.multiplier) : null;
  if (offset) lean(camera, pose, offset);
  if (turn) turnCamera(camera, turn);
  if (offset || turn) camera.updateMatrixWorld();
}

function lean(camera, pose, offset) {
  _lean.set(offset.x, offset.y, offset.z).multiplyScalar(0.01 * now.parallax).applyQuaternion(camera.quaternion);
  if (pose.body !== SKY) _lean.y = Math.max(_lean.y, Math.min(0, NEAREST - pose.clearance));
  camera.position.add(_lean);
}
