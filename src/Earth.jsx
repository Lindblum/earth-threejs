import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import * as THREE from 'three';
import { Globe } from './Globe.js';
import { menuNav, menuPointer } from './menu.js';
import { gyroUse, readGamepad } from './gamepad.js';
import { takeGyro } from './gyro.js';
import { depthClear, earthApart, setEarthDepth } from './earthDepth.js';
import { useFramePerf } from './perf.js';
import { MoonGlobe } from './moonGlobe.js';
import { EARTH, MOON } from './bodies.js';
import { sunInWorld } from './SkyLayer.jsx';
import { BodyFlight, bodyUnderRay } from './flight.js';
import { sky } from './sky.js';
import { START_PITCH } from './EarthPose.js';
import { makePin, placePin } from './pin.js';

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
const MOON_PEAKS = 10800; // m: the Moon's highest
const horizonPeaks = (r, peaks) => Math.sqrt((r + peaks) ** 2 - r ** 2); // m: mountains this far past the horizon still show
const REPORT_S = 0.5; // how often the status (where you are, the tiles) is told

/**
 * `pose`: the Earth's (EarthPose); `globeRef`: set to the Globe; `options`:
 * { imagery, terrain, detail, maxTiles }; `onStatus({ lat, lon, scale,
 * clearance, stats })`, now and then; `stats`: measure the frames too (stats.perf: see perf.js).
 */
export function Earth({ pose, globeRef, options, onStatus, stats }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const size = useThree((s) => s.size);
  const viewport = useThree((s) => s.viewport);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const told = useRef(0);
  const session = useXR((s) => s.session);
  const perf = useFramePerf(gl, scene, session, !!stats);

  // (made and disposed in the one effect: StrictMode runs effects twice)
  useEffect(() => {
    const globe = new Globe(gl);
    globe.setOptions(optionsRef.current);
    scene.add(globe.root);
    // (the Moon's tiles: drawn instead while you're there)
    const moon = new MoonGlobe(gl);
    moon.setOptions(optionsRef.current);
    scene.add(moon.root);
    globe.moon = moon;
    const clear = depthClear();
    scene.add(clear);
    // (Location → Search: the pin on the place chosen, see pin.js)
    const pin = makePin();
    scene.add(pin);
    globe.pin = pin;
    globeRef.current = globe;
    if (import.meta.env.DEV) Object.assign(window, { __globe: globe, __moon: moon, __bodies: { MOON, EARTH }, __BodyFlight: BodyFlight, __bodyUnderRay: bodyUnderRay, __sky: sky, __THREE: THREE, __earthApart: earthApart, __camera: () => gl.xr.isPresenting ? gl.xr.getCamera() : null }); // (for tests)
    return () => {
      scene.remove(globe.root);
      scene.remove(moon.root);
      moon.dispose();
      scene.remove(clear);
      scene.remove(pin);
      pin.material.map.dispose();
      pin.material.dispose();
      clear.geometry.dispose();
      clear.material.dispose();
      globe.dispose();
      if (globeRef.current === globe) globeRef.current = null;
    };
  }, [gl, scene, globeRef]);

  useEffect(() => {
    globeRef.current?.setOptions(options);
    globeRef.current?.moon?.setOptions(options);
  }, [options, globeRef]);

  useFrame((state, delta) => {
    const globe = globeRef.current;
    if (!globe) return;
    const xr = gl.xr.isPresenting;
    const camera = xr ? gl.xr.getCamera() : state.camera;
    const head = camera.getWorldPosition(new THREE.Vector3());
    // flying somewhere (Location → Search, or to the Moon and back): the pose set along the way (see flight.js)
    if (pose.flight) {
      pose.flight.step(pose, Math.min(delta, 0.1), (lat, lon) => globe.ground(pose).heightAt(lat, lon)); // (the body you're at as it asks: a flight to the Moon changes it)
      if (pose.flight.done) pose.flight = null;
    }
    // the ground underfoot: the Earth's, or at the Moon its own (the Earth's hidden, and let be)
    const atMoon = pose.body === MOON;
    const ground = globe.ground(pose);
    globe.root.visible = !atMoon;
    globe.moon.setActive(atMoon);
    if (!pose.flight?.free) pose.follow(head, (lat, lon) => ground.heightAt(lat, lon), Math.min(delta, 0.1), xr, (lat, lon) => ground.surfaceAt(lat, lon)); // (in XR, the Earth's centre kept straight below you)
    // an eye's height in pixels
    const eye = xr ? camera.cameras?.[0]?.viewport?.w : null;
    if (atMoon) globe.moon.update(camera, pose, eye || size.height * viewport.dpr, sunInWorld(pose, _sun));
    else {
      globe.update(camera, pose, eye || size.height * viewport.dpr);
      globe.captureGround(scene, pose);
    }
    placePin(globe.pin, pose, ground);

    // near and far round what's to be seen
    const R = pose.body.radius;
    const d = ground.viewer.ecef.length();
    const peaks = horizonPeaks(R, atMoon ? MOON_PEAKS : PEAKS);
    const horizon = d > R ? Math.sqrt(d * d - R * R) + peaks : peaks;
    const reach = Math.min(horizon, d + R) * pose.scale * 1.1;
    const far = 2 ** Math.ceil(Math.log2(Math.max(MIN_FAR, reach)));
    const cam = state.camera;
    if (cam.far !== far || cam.near !== NEAR) {
      cam.near = NEAR;
      cam.far = far;
      cam.updateProjectionMatrix();
    }
    setEarthDepth(ground.nearest * pose.scale, NEAR, far);

    const now = state.clock.elapsedTime;
    if (onStatus && now - told.current > REPORT_S) {
      told.current = now;
      onStatus({ lat: pose.beneath.lat, lon: pose.beneath.lon, scale: pose.scale, clearance: pose.clearance, heading: pose.heading, stats: { tiles: globe.tileStats(), loadsDone: globe.loadsDoneAll(), wind: globe.stats.wind, rain: globe.stats.rain, perf: perf.current }, body: pose.body.id });
    }
  });

  return null;
}

const EYE = 1.6; // m: the window's camera stands this high over the floor
const PITCH = { min: -1.55, max: 0.35 }; // rad: looking down / up (the start: EarthPose's START_PITCH)
const ZOOM_RATE = 0.0015; // per wheel unit
const WHEEL_EASE_S = 0.09; // the wheel's zoom eased in: what's left of it shrinks by e this often
const LOOK_RATE = 0.0025; // rad per px, dragged with the middle button
const ORBIT_RATE = 0.005; // rad per px, dragged with the right button: round the point taken
const ORBIT_ELEVATION = { min: 0.03 }; // rad: the view swung no lower than this over the point taken
const CLICK_PX = 5; // a press that moves less than this and...
const CLICK_S = 0.4; // ...is let go within this is a click (Tile Status: a tile asked for again), not a drag
const TAP_PX = 12; // a finger's tap may move this much
const DOUBLE_TAP_S = 0.35; // a second tap within this...
const DOUBLE_TAP_PX = 40; // ...and this near the first: a double tap (as a double-click)
const KEY_SPEED = 1.5; // world m/s, standing; and...
const KEY_PER_HEIGHT = 1; // ...this many times the height over the ground a second, higher up
const KEY_TURN = 1.2; // rad/s
const KEY_ZOOM = 1.5; // per second, ×e
const BOOST = 8; // Shift held, or the gamepad's L3 pressed: this many times faster (as an XR trigger: see Grab.jsx)
const PAD_PITCH = 1.0; // rad/s: the gamepad's right stick, up / down, at full tilt
const TOUCH_TILT_RATE = 0.006; // rad per px: two fingers dragged up / down together
const TOUCH_DECIDE_PX = 8; // two fingers move this far (px, together) before the gesture is taken as a tilt or a pinch

const _ray = new THREE.Raycaster();
const _sun = new THREE.Vector3();
const _ndc = new THREE.Vector2();
const _o = new THREE.Vector3();
const _d = new THREE.Vector3();
const _x = new THREE.Vector3(1, 0, 0);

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
 * point under the mouse. As in 3D maps (Mapbox, ArcGIS), the right button
 * dragged swings the view round the point taken: across, turned round it;
 * up / down, lower toward the horizon / higher over it, still looking at it.
 * The middle button dragged looks round where the camera stands, as turning
 * your head (moved right: turned right; up: looking up). With Display → Show
 * Tile Status on, a click on a tile asks for its finer tiles again. WASD /
 * arrows move, Q / E turn, R / F (or + / -) zoom in and out.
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
  if (import.meta.env.DEV) Object.assign(window, { __pitch: pitch, __viewCamera: camera }); // (for tests)
  const keys = useRef(new Set());
  const zoomRef = useRef(null); // (Scale 1:1: the keys' zoom moves you, as the wheel does)
  const wheel = useRef({ log: 0, ecef: null, body: null, real: false }); // the wheel's zoom still to come (its log), about the point taken (the body's frame)

  useEffect(() => {
    const canvas = gl.domElement;
    const rayAt = (e) => {
      const r = canvas.getBoundingClientRect();
      _ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      camera.updateMatrixWorld();
      _ray.setFromCamera(_ndc, camera);
      return _ray.ray;
    };
    const hitAt = (e) => globeRef.current?.ground(pose).raycast(rayAt(e), pose) ?? null;
    const centreHit = () => {
      _ndc.set(0, 0);
      camera.updateMatrixWorld();
      _ray.setFromCamera(_ndc, camera);
      return globeRef.current?.ground(pose).raycast(_ray.ray, pose) ?? null;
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
    let lastTap = null; // a finger's last tap: { t, x, y }
    let doubleTapAt = 0; // when a double tap last flew you (performance.now())
    const onDown = (e) => {
      if (gl.xr.isPresenting) return;
      const orbit = e.pointerType === 'mouse' && e.button === 2;
      if ((orbit || e.button === 1) && !drag) {
        // swung round the point taken (none: looked round, on the spot), or looked round with the middle button
        const hit = orbit ? (hitAt(e) ?? centreHit()) : null;
        drag = hit ? { mode: 'orbit', id: e.pointerId, point: hit.ecef.clone(), x: e.clientX, y: e.clientY } : { mode: 'look', id: e.pointerId, x: e.clientX, y: e.clientY };
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = hit ? 'grabbing' : 'move';
        return;
      }
      if (e.button !== 0) return;
      // (with Options open, a click on the scene only closes it: see useClickOutside in App.jsx)
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), menu: menuNav.open };
      const hit = hitAt(e);
      if (!hit) return;
      drag = { mode: 'pan', id: e.pointerId, point: hit.ecef.clone().normalize(), radius: hit.ecef.length() };
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = 'grabbing';
    };
    const onMove = (e) => {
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
        // (moved right: turned right; up: looking up)
        pose.turnAbout(camera.position, dx * LOOK_RATE);
        pitch.current = THREE.MathUtils.clamp(pitch.current - dy * LOOK_RATE, PITCH.min, PITCH.max);
      } else orbitBy(drag.point, dx * ORBIT_RATE, dy * ORBIT_RATE);
    };
    /**
     * The view swung round ECEF point `point`, which stays on the same pixel: turned `turn` rad
     * about the upright through it (the near side carried the way the mouse went), and `lift` rad
     * about the level line across the view through it (more: higher over it, looking further down).
     * The camera's place and its tilt turn together, as a camera on an arm from the point would.
     */
    const orbitBy = (point, turn, lift) => {
      camera.updateMatrixWorld();
      const eye = camera.getWorldPosition(new THREE.Vector3());
      const pivot = pose.toWorld(point, new THREE.Vector3());
      const body = pose.body;
      const pg = body.toGeodetic(point.x, point.y, point.z);
      const up = new THREE.Vector3(...body.normal(pg.lat, pg.lon)); // (the point's own up, the body's frame)
      if (turn) {
        // (about the point's own up, which on a small globe seen from high isn't the world's upright)
        pose.turnAboutAxis(pivot, up.clone().applyQuaternion(pose.q), turn);
        pitch.current += pose.reanchor(eye);
      }
      if (lift) {
        // the swing worked out first in the body's frame: the camera carried round the point about the
        // world's x (its tilt's axis); where it'd be, and how it'd be tilted against the level there
        const back = pose.q.clone().invert();
        const axis = _x.clone().applyQuaternion(back);
        const e0 = pose.toEcef(eye, new THREE.Vector3());
        const p0 = pitch.current;
        const fwd = new THREE.Vector3(0, Math.sin(p0), -Math.cos(p0)).applyQuaternion(back);
        const camUp = new THREE.Vector3(0, Math.cos(p0), Math.sin(p0)).applyQuaternion(back);
        const elevation = (e) => _o.copy(e).sub(point).normalize().dot(up); // (sin of the view's height over the point)
        const el0 = elevation(e0);
        const r = new THREE.Quaternion();
        const e1 = new THREE.Vector3();
        const allowed = (a) => {
          r.setFromAxisAngle(axis, a);
          e1.copy(e0).sub(point).applyQuaternion(r).add(point);
          const g = body.toGeodetic(e1.x, e1.y, e1.z);
          const n = _d.set(...body.normal(g.lat, g.lon));
          if (_o.copy(camUp).applyQuaternion(r).dot(n) <= 0) return false; // (over the top: upside down)
          const p1 = Math.asin(THREE.MathUtils.clamp(_o.copy(fwd).applyQuaternion(r).dot(n), -1, 1));
          const pitchOk = (p1 >= PITCH.min && p1 <= PITCH.max) || Math.abs(p1 - THREE.MathUtils.clamp(p1, PITCH.min, PITCH.max)) < Math.abs(p0 - THREE.MathUtils.clamp(p0, PITCH.min, PITCH.max));
          const el1 = elevation(e1);
          return pitchOk && (el1 >= Math.sin(ORBIT_ELEVATION.min) || el1 > el0); // (not down to the point's own level, unless rising)
        };
        let angle = -lift;
        if (!allowed(angle)) {
          // (held at the limits: as far as it may go)
          let ok = 0;
          for (let k = 0; k < 12; k++) {
            const mid = (ok + angle) / 2;
            if (allowed(mid)) ok = mid;
            else angle = mid;
          }
          angle = ok;
        }
        if (Math.abs(angle) > 1e-9) {
          pose.turnAboutAxis(pivot, _x, -angle); // (the world the other way: the camera swung round the point)
          pitch.current += pose.reanchor(eye); // (levelled beneath you again, the tilt following)
        }
      }
      pose.regrounded = true; // (the height you're at now kept, not eased back toward the ground's: see EarthPose.follow)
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
        // a click or tap (not a drag), with Display → Tile Status on: the tile asked for its next level of detail again
        const touch = e.pointerType === 'touch';
        const still = Math.hypot(e.clientX - p.x, e.clientY - p.y) < (touch ? TAP_PX : CLICK_PX);
        const now = performance.now();
        if (still && !p.menu && now - p.t < CLICK_S * 1000 && globeRef.current?.options.tileStatus && pose.body.id === 'earth') globeRef.current.retryUnder(rayAt(e), pose);
        // a finger's double tap: as a double-click (some phones' browsers send none)
        if (touch && still && now - p.t < CLICK_S * 1000) {
          const t = lastTap;
          if (t && now - t.t < DOUBLE_TAP_S * 1000 && Math.hypot(e.clientX - t.x, e.clientY - t.y) < DOUBLE_TAP_PX) {
            lastTap = null;
            doubleTapAt = now;
            onDoubleClick(e);
          } else lastTap = { t: now, x: e.clientX, y: e.clientY };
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
      // (eased in over the next frames: see the frame below; a turn more adds to what's left)
      const w = wheel.current;
      if (w.body !== pose.body) w.log = 0;
      w.log += -e.deltaY * unit * ZOOM_RATE;
      w.body = pose.body;
      w.real = pose.realScale; // (Scale 1:1: toward the ground in the middle of the view)
      if (!w.real) w.ecef = (hitAt(e) ?? centreHit())?.ecef.clone() ?? null;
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
    const endFlight = () => (pose.flight = null);
    const land = () => {
      pose.flight = null;
      wheel.current.log = 0; // (a press stops the wheel's zoom where it is)
    };
    // a double-click on the Moon (from the Earth) or the Earth (from the Moon): flown there
    const onDoubleClick = (e) => {
      if (e.type === 'dblclick' && performance.now() - doubleTapAt < 1000) return; // (a double tap's, already taken)
      if (menuPointer.over) return;
      const hit = bodyUnderRay(pose, rayAt(e));
      if (hit) pose.flight = new BodyFlight(pose, hit.target, hit.lat, hit.lon, false, START_PITCH);
    };
    canvas.addEventListener('dblclick', onDoubleClick);
    canvas.addEventListener('pointerdown', land, true);
    canvas.addEventListener('wheel', endFlight, true);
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
      canvas.removeEventListener('dblclick', onDoubleClick);
      canvas.removeEventListener('pointerdown', land, true);
      canvas.removeEventListener('wheel', endFlight, true);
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
    };
  }, [gl, camera, pose, globeRef, onScale]);

  useFrame((_, delta) => {
    if (gl.xr.isPresenting) return;
    const dt = Math.min(delta, 0.1);
    // the camera stands at eye height over the floor, tilted; turning is the world's
    camera.position.set(0, EYE, 0);
    camera.rotation.set(pitch.current, 0, 0, 'YXZ');
    camera.updateMatrixWorld();
    /** Zooms by `factor` about the ground at the view's centre (the keys' and the gamepad's; Scale 1:1: moves you instead, as the wheel does). */
    const zoomCentre = (factor) => {
      if (pose.realScale) return void zoomRef.current?.(factor);
      _ndc.set(0, 0);
      _ray.setFromCamera(_ndc, camera);
      const pivot = globeRef.current?.ground(pose).raycast(_ray.ray, pose)?.world ?? pose.anchor.clone();
      pose.scaleAbout(pivot, factor);
      onScale?.(pose.scale);
    };
    // the gamepad (see gamepad.js): Options, or flying the way you look
    const pad = readGamepad(dt);
    if (pad) {
      const { move, turn } = pad;
      const zoom = Math.abs(pad.zoom) < 0.05 ? 0 : pad.zoom; // (a trigger resting not quite at 0)
      if (move.x || move.y || turn.x || turn.y || zoom) pose.flight = null; // (taking the controls ends a flight)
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
      if (zoom) zoomCentre(Math.exp(zoom * KEY_ZOOM * (1 + (BOOST - 1) * pad.boost) * dt)); // (RT in, LT out, as R / F)
    }
    // Controls → Gyro Turning: the pad turned turns the view as far (× Gyro Sensitivity), beside the right stick;
    // not in Options nor during a flight (a hand never holds quite still: it mustn't end one). Always taken, so turns don't pile up meanwhile.
    const gyro = takeGyro();
    if (gyroUse.on && !menuNav.open && !pose.flight && (gyro.yaw || gyro.pitch)) {
      const k = gyroUse.sensitivity * THREE.MathUtils.DEG2RAD;
      if (gyro.yaw) pose.turnAbout(camera.position, -gyro.yaw * k); // (gyro yaw +: turned left; turnAbout +: right, as the stick)
      if (gyro.pitch) pitch.current = THREE.MathUtils.clamp(pitch.current + gyro.pitch * k, PITCH.min, PITCH.max);
    }
    // the wheel's zoom, eased in
    const w = wheel.current;
    if (w.log && (pose.flight || w.body !== pose.body)) w.log = 0;
    if (w.log) {
      const step = Math.abs(w.log) < 1e-4 ? w.log : w.log * (1 - Math.exp(-dt / WHEEL_EASE_S));
      w.log -= step;
      if (w.real) zoomRef.current?.(Math.exp(step));
      else {
        pose.scaleAbout(w.ecef ? pose.toWorld(w.ecef) : pose.anchor.clone(), Math.exp(step));
        onScale?.(pose.scale);
      }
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
    if (zoom) zoomCentre(Math.exp(zoom * KEY_ZOOM * boost * dt));
  }, -1); // (before the Earth's frame, which keeps the head out of the ground: so it has the last word, however these remount)

  return null;
}
