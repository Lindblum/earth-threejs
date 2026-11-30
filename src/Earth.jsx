import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Globe } from './Globe.js';
import { WGS84_A } from './geo.js';
import { menuNav, menuPointer } from './menu.js';
import { readGamepad } from './gamepad.js';
import { depthClear, earthApart, setEarthDepth } from './earthDepth.js';

// The globe in the scene: placed each frame by the Earth's pose (after the
// controls have moved it), its tiles picked for the camera (the headset's in
// XR), and the camera's near and far planes fitted round it.
//
// Depth: the near plane stays a few centimetres off (hands and panels are
// close), the far one just past the horizon (or the far side of the globe),
// in powers of two so it seldom changes (in XR each change goes to the
// headset). The Earth, out of reach, has a nearer one of its own: see
// earthDepth.js.

const NEAR = 0.05; // m
const MIN_FAR = 16; // m
const PEAKS = 9000; // m: no ground's higher
const HORIZON_PEAKS = Math.sqrt((WGS84_A + PEAKS) ** 2 - WGS84_A ** 2); // m: mountains this far past the horizon still show
const REPORT_S = 0.5; // how often the status (where you are, the tiles) is told

/**
 * `pose`: the Earth's (EarthPose); `globeRef`: set to the Globe; `options`:
 * { imagery, terrain, detail, maxTiles }; `onStatus({ lat, lon, scale,
 * clearance, stats })`, now and then.
 */
export function Earth({ pose, globeRef, options, onStatus }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const size = useThree((s) => s.size);
  const viewport = useThree((s) => s.viewport);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const told = useRef(0);

  // (made and disposed in the one effect: StrictMode runs effects twice)
  useEffect(() => {
    const globe = new Globe(gl);
    globe.setOptions(optionsRef.current);
    scene.add(globe.root);
    const clear = depthClear();
    scene.add(clear);
    globeRef.current = globe;
    if (import.meta.env.DEV) Object.assign(window, { __globe: globe, __THREE: THREE, __earthApart: earthApart, __camera: () => gl.xr.isPresenting ? gl.xr.getCamera() : null }); // (for tests)
    return () => {
      scene.remove(globe.root);
      scene.remove(clear);
      clear.geometry.dispose();
      clear.material.dispose();
      globe.dispose();
      if (globeRef.current === globe) globeRef.current = null;
    };
  }, [gl, scene, globeRef]);

  useEffect(() => {
    globeRef.current?.setOptions(options);
  }, [options, globeRef]);

  useFrame((state, delta) => {
    const globe = globeRef.current;
    if (!globe) return;
    const xr = gl.xr.isPresenting;
    const camera = xr ? gl.xr.getCamera() : state.camera;
    const head = camera.getWorldPosition(new THREE.Vector3());
    // flying somewhere (Location → Search): the pose set along the way (see flight.js)
    if (pose.flight) {
      pose.flight.step(pose, Math.min(delta, 0.1), (lat, lon) => globe.heightAt(lat, lon));
      if (pose.flight.done) pose.flight = null;
    }
    pose.follow(head, (lat, lon) => globe.heightAt(lat, lon), Math.min(delta, 0.1), xr, (lat, lon) => globe.surfaceAt(lat, lon)); // (in XR, the Earth's centre kept straight below you)
    // an eye's height in pixels
    const eye = xr ? camera.cameras?.[0]?.viewport?.w : null;
    globe.update(camera, pose, eye || size.height * viewport.dpr);
    globe.captureGround(scene, pose);

    // near and far round what's to be seen
    const d = globe.viewer.ecef.length();
    const horizon = d > WGS84_A ? Math.sqrt(d * d - WGS84_A * WGS84_A) + HORIZON_PEAKS : HORIZON_PEAKS;
    const reach = Math.min(horizon, d + WGS84_A) * pose.scale * 1.1;
    const far = 2 ** Math.ceil(Math.log2(Math.max(MIN_FAR, reach)));
    const cam = state.camera;
    if (cam.far !== far || cam.near !== NEAR) {
      cam.near = NEAR;
      cam.far = far;
      cam.updateProjectionMatrix();
    }
    setEarthDepth(globe.nearest * pose.scale, NEAR, far);

    const now = state.clock.elapsedTime;
    if (onStatus && now - told.current > REPORT_S) {
      told.current = now;
      onStatus({ lat: pose.beneath.lat, lon: pose.beneath.lon, scale: pose.scale, clearance: pose.clearance, heading: pose.heading, stats: { ...globe.stats } });
    }
  });

  return null;
}

const EYE = 1.6; // m: the window's camera stands this high over the floor
const PITCH = { min: -1.55, max: 0.35 }; // rad: looking down / up (the start: EarthPose's START_PITCH)
const ZOOM_RATE = 0.0015; // per wheel unit
const LOOK_RATE = 0.0025; // rad per px of the mouse, in mouse look, and dragged with the middle button
const ORBIT_RATE = 0.005; // rad per px, dragged with the right button (or Ctrl and the left): round the point taken
const ORBIT_ELEVATION = { min: 0.03, max: 1.55 }; // rad: how high over the point taken the view can be swung (to straight overhead)
const CLICK_PX = 5; // a press that moves less than this and...
const CLICK_S = 0.4; // ...is let go within this is a click (mouse look on / off), not a drag
const KEY_SPEED = 1.5; // world m/s, standing; and...
const KEY_PER_HEIGHT = 1; // ...this many times the height over the ground a second, higher up
const KEY_TURN = 1.2; // rad/s
const KEY_ZOOM = 1.5; // per second, ×e
const BOOST = 8; // Shift held, or the gamepad's LT pulled all the way: this many times faster (as an XR trigger: see Grab.jsx)
const PAD_PITCH = 1.0; // rad/s: the gamepad's right stick, up / down, at full tilt
const TOUCH_TILT_RATE = 0.006; // rad per px: two fingers dragged up / down together
const TOUCH_DECIDE_PX = 8; // two fingers move this far (px, together) before the gesture is taken as a tilt or a pinch

const _ray = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _o = new THREE.Vector3();
const _d = new THREE.Vector3();

/** The nearest t ≥ 0 at which ray (o + t d) meets the sphere of `radius` round the origin, or null. */
function intersectSphere(o, d, radius) {
  const b = o.dot(d);
  const c = o.lengthSq() - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  if (-b - s >= 0) return -b - s;
  if (-b + s >= 0) return -b + s;
  return null;
}

/**
 * The window's controls (not in XR), as in Google Earth: drag to pan (the
 * point taken follows the mouse round the globe), the wheel zooms toward the
 * point under the mouse. As in 3D maps (Mapbox, ArcGIS; Google Maps' Ctrl and
 * drag), the right button (or Ctrl and the left) dragged swings the view round
 * the point taken: across, turned round it; up / down, lower toward the
 * horizon / higher over it, still looking at it. The middle button dragged
 * looks round where the camera stands (as mouse look). A click on the scene
 * turns mouse look on (the pointer locked: moving the mouse turns the view
 * where the camera stands, as turning your head, and tilts it) and another,
 * or Esc, off. WASD / arrows move, Q / E turn, R / F (or + / -) zoom in and out.
 *
 * Touch: one finger drags as the mouse does. Two fingers, as in Google Maps:
 * pinched apart / together they scale about the point between them, twisted
 * they turn the world about it, moved they drag it; or, side by side and
 * pushed up / down together, they tilt the view. Which of the two is decided
 * once, as the fingers first move, and kept until one is lifted.
 */
export function DesktopControls({ pose, globeRef, onScale }) {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  // (the tilt's the pose's, so it's kept with the view and comes back on a reload)
  const pitch = useMemo(() => ({ get current() { return pose.pitch; }, set current(v) { pose.pitch = v; } }), [pose]);
  if (import.meta.env.DEV) window.__pitch = pitch; // (for tests)
  const keys = useRef(new Set());
  const zoomRef = useRef(null); // (Scale 1:1: the keys' zoom moves you, as the wheel does)

  useEffect(() => {
    const canvas = gl.domElement;
    const rayAt = (e) => {
      const r = canvas.getBoundingClientRect();
      _ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      camera.updateMatrixWorld();
      _ray.setFromCamera(_ndc, camera);
      return _ray.ray;
    };
    const hitAt = (e) => globeRef.current?.raycast(rayAt(e), pose) ?? null;
    const centreHit = () => {
      _ndc.set(0, 0);
      camera.updateMatrixWorld();
      _ray.setFromCamera(_ndc, camera);
      return globeRef.current?.raycast(_ray.ray, pose) ?? null;
    };
    zoomRef.current = (factor) => zoomTo(centreHit()?.world, factor);
    /** Scale 1:1: toward (a factor over 1) or away from world point `pivot` (else the ground straight down), as scaling about it would seem to. */
    const zoomTo = (pivot, factor) => {
      camera.updateMatrixWorld();
      const head = camera.getWorldPosition(new THREE.Vector3());
      // (no ground in the middle of the view: straight up or down)
      pose.approach(pivot ?? new THREE.Vector3(head.x, pose.anchor.y, head.z), head, factor);
    };
    let drag = null; // { mode: 'pan' | 'orbit' | 'look', id, point (ECEF: pan, the direction; orbit, the point), radius, x, y (the last) }
    let press = null; // a left press on the scene, until let go: { id, x, y, t, menu (Options was open) }
    const looking = () => document.pointerLockElement === canvas;
    const onDown = (e) => {
      if (gl.xr.isPresenting) return;
      const orbit = e.pointerType === 'mouse' && (e.button === 2 || (e.button === 0 && e.ctrlKey));
      if ((orbit || e.button === 1) && !drag && !looking()) {
        // swung round the point taken (none: looked round, on the spot), or looked round with the middle button
        const hit = orbit ? (hitAt(e) ?? centreHit()) : null;
        drag = hit ? { mode: 'orbit', id: e.pointerId, point: hit.ecef.clone(), x: e.clientX, y: e.clientY } : { mode: 'look', id: e.pointerId, x: e.clientX, y: e.clientY };
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = hit ? 'grabbing' : 'move';
        if (e.button !== 0) return;
      }
      if (e.button !== 0) return;
      // (with Options open, a click on the scene only closes it: see useClickOutside in App.jsx)
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), menu: menuNav.open, mouse: e.pointerType === 'mouse' };
      if (looking() || drag) return; // (in mouse look the pointer's hidden: nothing to take hold of)
      const hit = hitAt(e);
      if (!hit) return;
      drag = { mode: 'pan', id: e.pointerId, point: hit.ecef.clone().normalize(), radius: hit.ecef.length() };
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = 'grabbing';
    };
    const onMove = (e) => {
      if (looking()) {
        // mouse look: turned (moved right: turned right) and tilted (up: looking up), on the spot
        if (e.movementX) pose.turnAbout(camera.position, e.movementX * LOOK_RATE);
        if (e.movementY) pitch.current = THREE.MathUtils.clamp(pitch.current - e.movementY * LOOK_RATE, PITCH.min, PITCH.max);
        if (e.movementX || e.movementY) pose.flight = null;
        return;
      }
      if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch) return void onPinch();
      }
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.mode === 'pan') return void panTo(e, drag.point, drag.radius);
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!dx && !dy) return;
      pose.flight = null;
      if (drag.mode === 'look') {
        // (as mouse look: moved right, turned right; up, looking up)
        pose.turnAbout(camera.position, dx * LOOK_RATE);
        pitch.current = THREE.MathUtils.clamp(pitch.current - dy * LOOK_RATE, PITCH.min, PITCH.max);
      } else orbitBy(drag.point, dx * ORBIT_RATE, dy * ORBIT_RATE);
    };
    /**
     * The view swung round ECEF point `point`: turned `turn` rad about the upright through it (the
     * near side carried the way the mouse went), and raised `lift` rad over it (less: lower), still at
     * the same distance and tilted to look at it as before.
     */
    const orbitBy = (point, turn, lift) => {
      const pivot = pose.toWorld(point, new THREE.Vector3());
      if (turn) pose.turnAbout(pivot, turn);
      if (!lift) return;
      pose.toWorld(point, pivot); // (the pose has moved)
      camera.updateMatrixWorld();
      const eye = camera.getWorldPosition(new THREE.Vector3());
      const v = eye.sub(pivot);
      const across = Math.hypot(v.x, v.z);
      const distance = v.length();
      if (across < 1e-6 || distance < 1e-6) return;
      const elevation = Math.atan2(v.y, across);
      const to = THREE.MathUtils.clamp(elevation + lift, ORBIT_ELEVATION.min, ORBIT_ELEVATION.max);
      const pitchTo = THREE.MathUtils.clamp(pitch.current - (to - elevation), PITCH.min, PITCH.max);
      const turned = pitchTo - pitch.current; // (held at the tilt's limits: swung only as far as the view still turns to follow)
      const swing = -turned;
      if (Math.abs(swing) < 1e-9) return;
      const next = elevation + swing;
      const k = (distance * Math.cos(next) - across) / across; // (along the ground, away from the point)
      pose.travel(new THREE.Vector3(v.x * k, 0, v.z * k));
      pose.rise(distance * Math.sin(next) - v.y);
      pitch.current = pitchTo;
    };
    /** The Earth turned about its centre so ECEF direction `point` (on the sphere of `radius`) comes under screen point `at`. */
    const panTo = (at, point, radius) => {
      const ray = rayAt(at);
      _o.copy(ray.origin).applyMatrix4(pose.inverse);
      _d.copy(ray.direction).transformDirection(pose.inverse);
      const t = intersectSphere(_o, _d, radius);
      if (t == null) return;
      const now = _o.addScaledVector(_d, t).normalize();
      if (now.distanceToSquared(point) < 1e-18) return;
      pose.rotateEarth(new THREE.Quaternion().setFromUnitVectors(now, point));
    };

    // Touch: the fingers down on the scene (id → { x, y }), and two of them at work (see onPinch)
    const touches = new Map();
    let pinch = null; // { ids, last: [a, b], moved: [a, b] (since they went down), mode: null | 'tilt' | 'move', point, radius }
    const fingers = () => pinch.ids.map((id) => touches.get(id));
    const startPinch = () => {
      drag = null; // (one finger's drag handed over to the two)
      const ids = [...touches.keys()].slice(0, 2);
      pinch = { ids, mode: null, point: null, radius: 0 };
      const [a, b] = fingers();
      pinch.last = [{ ...a }, { ...b }];
      pinch.start = [{ ...a }, { ...b }];
      const mid = { clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 };
      const hit = hitAt(mid) ?? centreHit();
      if (hit) {
        pinch.point = hit.ecef.clone().normalize();
        pinch.radius = hit.ecef.length();
      }
    };
    const onPinch = () => {
      const [a, b] = fingers();
      const [a0, b0] = pinch.last;
      if (!pinch.mode) {
        // decided once, as the fingers first move: both side by side, pushed up or down together, is a tilt
        const [as, bs] = pinch.start;
        const da = { x: a.x - as.x, y: a.y - as.y };
        const db = { x: b.x - bs.x, y: b.y - bs.y };
        if (Math.max(Math.hypot(da.x, da.y), Math.hypot(db.x, db.y)) < TOUCH_DECIDE_PX) return;
        const vertical = (d) => Math.abs(d.y) > 2 * Math.abs(d.x);
        const together = Math.sign(da.y) === Math.sign(db.y) && Math.min(Math.abs(da.y), Math.abs(db.y)) > 0.5 * Math.max(Math.abs(da.y), Math.abs(db.y));
        const sideBySide = Math.abs(as.x - bs.x) > Math.abs(as.y - bs.y);
        pinch.mode = vertical(da) && vertical(db) && together && sideBySide ? 'tilt' : 'move';
      }
      pinch.last = [{ ...a }, { ...b }];
      pose.flight = null;
      if (pinch.mode === 'tilt') {
        // pushed up: looking up, toward the horizon
        const dy = (a.y - a0.y + b.y - b0.y) / 2;
        pitch.current = THREE.MathUtils.clamp(pitch.current - dy * TOUCH_TILT_RATE, PITCH.min, PITCH.max);
        return;
      }
      const span0 = Math.hypot(b0.x - a0.x, b0.y - a0.y);
      const span = Math.hypot(b.x - a.x, b.y - a.y);
      if (span0 < 1 || span < 1) return;
      const factor = span / span0;
      // (screen y is down: an angle growing is the fingers turned clockwise, the world turned with them)
      let twist = Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x);
      twist = Math.atan2(Math.sin(twist), Math.cos(twist));
      const mid = { clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 };
      if (!pinch.point) return; // (begun on the sky with no ground in view: nothing to hold)
      const pivot = pose.toWorld(_o.copy(pinch.point).multiplyScalar(pinch.radius), new THREE.Vector3());
      if (pose.realScale) {
        // Scale 1:1: apart, toward the point held; together, away
        camera.updateMatrixWorld();
        pose.approach(pivot, camera.getWorldPosition(new THREE.Vector3()), factor);
      } else {
        pose.scaleAbout(pivot, factor);
        onScale?.(pose.scale);
      }
      if (twist) pose.turnAbout(pivot, -twist);
      panTo(mid, pinch.point, pinch.radius); // (the point held kept between the fingers)
    };
    const touchDown = (e) => {
      if (gl.xr.isPresenting || e.pointerType !== 'touch') return;
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      canvas.setPointerCapture(e.pointerId);
      if (touches.size === 2) startPinch();
    };
    const touchUp = (e) => {
      if (!touches.delete(e.pointerId)) return;
      if (!pinch || !pinch.ids.includes(e.pointerId)) return;
      pinch = null;
      if (touches.size >= 2) return startPinch();
      // one finger left: it takes up the drag where it is (no jump)
      const [id, at] = [...touches][0] ?? [];
      if (id == null) return;
      const hit = hitAt({ clientX: at.x, clientY: at.y });
      if (hit) drag = { mode: 'pan', id, point: hit.ecef.clone().normalize(), radius: hit.ecef.length() };
    };
    const onUp = (e) => {
      touchUp(e);
      const p = press;
      if (p && e.pointerId === p.id) {
        press = null;
        // a click (not a drag), with the mouse: mouse look on or off
        const still = looking() || Math.hypot(e.clientX - p.x, e.clientY - p.y) < CLICK_PX;
        if (still && p.mouse && !p.menu && performance.now() - p.t < CLICK_S * 1000) {
          if (looking()) document.exitPointerLock();
          else canvas.requestPointerLock?.()?.catch?.(() => {});
        }
      }
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      canvas.style.cursor = '';
    };
    // (the middle button's own scrolling, which a press would start, kept off)
    const onMouseDown = (e) => {
      if (e.button === 1) e.preventDefault();
    };
    const onWheel = (e) => {
      if (gl.xr.isPresenting) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      const factor = Math.exp(-e.deltaY * unit * ZOOM_RATE);
      if (pose.realScale) return void zoomTo(centreHit()?.world, factor); // (Scale 1:1: toward the ground in the middle of the view)
      const pivot = (looking() ? null : hitAt(e)?.world) ?? centreHit()?.world ?? pose.anchor.clone(); // (in mouse look, about the middle of the view)
      pose.scaleAbout(pivot, factor);
      onScale?.(pose.scale);
    };
    const onContext = (e) => e.preventDefault();
    const onKey = (e) => {
      if (e.target.closest?.('input, select, textarea')) return;
      if (e.type === 'keydown') {
        if (!menuPointer.over) {
          keys.current.add(e.code); // (over a panel, the keys work it: see useMenuKeys in App.jsx)
          pose.flight = null;
        }
      }
      else keys.current.delete(e.code);
    };
    const onBlur = () => keys.current.clear();
    // taking the controls ends a flight (see flight.js)
    const land = () => (pose.flight = null);
    canvas.addEventListener('pointerdown', land, true);
    canvas.addEventListener('wheel', land, true);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerdown', touchDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContext);
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      canvas.removeEventListener('pointerdown', land, true);
      canvas.removeEventListener('wheel', land, true);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerdown', touchDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContext);
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onBlur);
      if (looking()) document.exitPointerLock();
    };
  }, [gl, camera, pose, globeRef, onScale]);

  useFrame((_, delta) => {
    if (gl.xr.isPresenting) return;
    const dt = Math.min(delta, 0.1);
    // the camera stands at eye height over the floor, tilted; turning is the world's
    camera.position.set(0, EYE, 0);
    camera.rotation.set(pitch.current, 0, 0, 'YXZ');
    camera.updateMatrixWorld();
    // Options opened (Enter, the gamepad's Start): mouse look off, so the pointer's back to work it
    if (menuNav.open && document.pointerLockElement === gl.domElement) document.exitPointerLock();
    // the gamepad (see gamepad.js): Options, or flying the way you look
    const pad = readGamepad(dt);
    if (pad) {
      const { move, turn } = pad;
      if (move.x || move.y || turn.x || turn.y) pose.flight = null; // (taking the controls ends a flight)
      if (move.x || move.y) {
        const speed = Math.max(KEY_SPEED, KEY_PER_HEIGHT * pose.clearance) * (1 + (BOOST - 1) * pad.boost) * dt;
        const forward = camera.getWorldDirection(new THREE.Vector3());
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).setY(0);
        if (right.lengthSq() > 1e-6) right.normalize();
        const step = forward.multiplyScalar(move.y * speed).addScaledVector(right, move.x * speed);
        pose.rise(step.y);
        pose.travel(step.setY(0));
      }
      if (turn.x) pose.turnAbout(camera.position, turn.x * KEY_TURN * dt); // (pushed right: turned right, as the XR right stick)
      if (turn.y) pitch.current = THREE.MathUtils.clamp(pitch.current + turn.y * PAD_PITCH * dt, PITCH.min, PITCH.max);
    }
    const k = keys.current;
    if (!k.size) return;
    if (menuPointer.over) return k.clear(); // (the mouse moved onto a panel: the keys are its now)
    const held = (...codes) => codes.some((c) => k.has(c));
    const boost = held('ShiftLeft', 'ShiftRight') ? BOOST : 1; // (Shift: faster, as an XR trigger)
    const forward = (held('KeyW', 'ArrowUp') ? 1 : 0) - (held('KeyS', 'ArrowDown') ? 1 : 0);
    const right = (held('KeyD', 'ArrowRight') ? 1 : 0) - (held('KeyA', 'ArrowLeft') ? 1 : 0);
    if (forward || right) {
      const speed = Math.max(KEY_SPEED, KEY_PER_HEIGHT * pose.clearance) * boost * dt;
      pose.travel(new THREE.Vector3(right * speed, 0, -forward * speed));
    }
    const turn = (held('KeyQ') ? 1 : 0) - (held('KeyE') ? 1 : 0);
    if (turn) pose.turnAbout(camera.position, turn * KEY_TURN * dt);
    const zoom = (held('KeyR', 'Equal', 'NumpadAdd') ? 1 : 0) - (held('KeyF', 'Minus', 'NumpadSubtract') ? 1 : 0);
    if (zoom && pose.realScale) zoomRef.current?.(Math.exp(zoom * KEY_ZOOM * boost * dt));
    else if (zoom) {
      _ndc.set(0, 0);
      _ray.setFromCamera(_ndc, camera);
      const pivot = globeRef.current?.raycast(_ray.ray, pose)?.world ?? pose.anchor.clone();
      pose.scaleAbout(pivot, Math.exp(zoom * KEY_ZOOM * boost * dt));
      onScale?.(pose.scale);
    }
  });

  return null;
}
