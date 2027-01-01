import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Globe } from './Globe.js';
import { menuNav, menuPointer } from './menu.js';
import { gyroUse, orbitMode, padHoldsArrow, readGamepad } from './gamepad.js';
import { takeGyro } from './gyro.js';
import { headCamera } from './headView.js';
import { cameraPanel } from './cameraPanel.js';
import { depthClear, earthApart, setEarthDepth } from './earthDepth.js';
import { WorldGlobe } from './moonGlobe.js';
import { BODIES, EARTH, SKY, SUN, bodyCentre, bodyTurn } from './bodies.js';
import { sunInWorld } from './SkyLayer.jsx';
import { SkyWorld } from './skyWorld.js';
import { ViewLoad, facing } from './viewLoad.js';
import { starting, startupStep } from './startup.js';
import { noContextMenu } from './noContextMenu.js';
import { SunGlobe } from './sunGlobe.js';
import { skyNames } from './constellations.js';
import { flightToHit, flyable, lightNames } from './labelAim.js';
import { getLastInput } from './controlsGuide.js';
import { playTick } from './sound.js';
import { BodyFlight, bodyUnderRay, facingPoint, flightTo } from './flight.js';
import { sky } from './sky.js';
import { START_PITCH } from './EarthPose.js';
import { apeWatch } from './apeMode.js';
import { inToSun, outToStars, updateContext, zoomAim, zoomStep } from './context.js';
import { angleDiff } from './geo.js';
import { makePin, placePin } from './pin.js';
import { CURSORS } from './cursors.js';
import { minimapView } from './minimap.js';
import { rayThrough, viewSpan } from './wideView.js';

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
const MOON_PEAKS = 10800; // m: the Moon's highest (another world's own, where higher: WorldGlobe maxTerrain)
const horizonPeaks = (r, peaks) => Math.sqrt((r + peaks) ** 2 - r ** 2); // m: mountains this far past the horizon still show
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
    // (another world's tiles: drawn instead while you're there; each made the first time it's wanted)
    globe.worlds = new Map();
    globe.worldFor = (body) => {
      let world = globe.worlds.get(body.id);
      if (!world) {
        world = body === SKY ? new SkyWorld() : body === SUN ? new SunGlobe(gl) : new WorldGlobe(gl, body);
        world.setOptions(optionsRef.current);
        scene.add(world.root);
        globe.worlds.set(body.id, world);
      }
      return world;
    };
    const clear = depthClear();
    scene.add(clear);
    // (Location → Search: the pin on the place chosen, see pin.js)
    const pin = makePin();
    scene.add(pin);
    globe.pin = pin;
    globeRef.current = globe;
    if (import.meta.env.DEV) Object.assign(window, { __globe: globe, __bodies: BODIES, __BodyFlight: BodyFlight, __bodyUnderRay: bodyUnderRay, __sky: sky, __THREE: THREE, __bodyCentre: bodyCentre, __bodyTurn: bodyTurn, __facingPoint: facingPoint, __flightTo: flightTo, __skyNames: skyNames, __earthApart: earthApart, __camera: () => gl.xr.isPresenting ? gl.xr.getCamera() : null }); // (for tests)
    return () => {
      scene.remove(globe.root);
      for (const world of globe.worlds.values()) {
        scene.remove(world.root);
        world.dispose();
      }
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
    for (const world of globeRef.current?.worlds.values() ?? []) world.setOptions(options);
  }, [options, globeRef]);

  const viewLoad = useRef(null);
  useFrame((state, delta) => {
    const globe = globeRef.current;
    if (!globe) return;
    const xr = gl.xr.isPresenting;
    const camera = xr ? gl.xr.getCamera() : state.camera;
    const head = camera.getWorldPosition(new THREE.Vector3());
    // which world you're at, by how near it and the others you are (context.js); past the Sun's reach, off to the Sky, looking the
    // same way. The zooming out that set it off, going on, doesn't end it (`itself`), as taking the controls ends the others
    if (pose.flight) pose.settling = pose.nearby = null;
    else updateContext(pose);
    apeWatch(pose.body.id);
    if (pose.leaving) {
      pose.leaving = false;
      if (!xr && pose.galaxy && !pose.flight) {
        // (with Layers → Milky Way Stars on, straight on out among them)
        outToStars(pose, head);
        camera.rotation.set(0, 0, 0); // (the tilt and roll taken into the turn of the stars, this frame's too)
        camera.updateMatrixWorld();
      } else if (!pose.flight && pose.body !== SKY) {
        pose.flight = flightTo(pose, SKY, null, null, xr, START_PITCH);
        pose.flight.itself = true;
      }
    }
    if (pose.arriving) {
      pose.arriving = false;
      if (xr) pose.comeBack();
      else if (pose.out && !pose.flight) inToSun(pose, head);
    }
    // flying somewhere (Location → Search, or to another world and back): the pose set along the way (see flight.js)
    if (pose.flight) {
      pose.flight.step(pose, Math.min(delta, 0.1), (lat, lon) => globe.ground(pose).heightAt(lat, lon)); // (the body you're at as it asks: a flight to another world changes it)
      if (pose.flight.done) pose.flight = null;
    }
    // the ground underfoot: the Earth's, or at another world its own (the Earth's hidden, and let be)
    const atMoon = pose.body !== EARTH; // (at the Moon, or another world: its own tiles)
    const ground = globe.ground(pose);
    globe.root.visible = !atMoon;
    for (const world of globe.worlds.values()) world.setActive(world === ground);
    const inSky = pose.body === SKY;
    if (inSky) pose.stay(head, camera.getWorldQuaternion(new THREE.Quaternion())); // (no ground there: see EarthPose)
    else if (pose.settling) {
      const turn = pose.settle(head, camera.getWorldQuaternion(new THREE.Quaternion()), Math.min(delta, 0.1), xr);
      if (turn && !xr) {
        // (level now: the window's tilt following, this frame's too)
        pose.pitch = angleDiff(pose.pitch + turn, 0);
        camera.rotation.x = pose.pitch;
        camera.updateMatrixWorld();
      }
    } else if (!pose.flight?.free) pose.follow(head, (lat, lon) => ground.heightAt(lat, lon), Math.min(delta, 0.1), xr, (lat, lon) => ground.surfaceAt(lat, lon)); // (in XR, the Earth's centre kept straight below you)
    if (!xr) headCamera(camera, pose, Math.min(delta, 0.1)); // Controls → Head Tracking, Head Turning
    // an eye's height in pixels
    const eye = xr ? camera.cameras?.[0]?.viewport?.w : null;
    if (atMoon) ground.update(camera, pose, eye || size.height * viewport.dpr, sunInWorld(pose, _sun));
    else {
      globe.update(camera, pose, eye || size.height * viewport.dpr);
      globe.captureGround(scene, pose);
    }
    placePin(globe.pin, pose, ground);

    // near and far round what's to be seen
    const R = pose.body.radius;
    const d = ground.viewer.ecef.length();
    const peaks = horizonPeaks(R, atMoon ? Math.max(MOON_PEAKS, ground.maxTerrain ?? 0) : PEAKS);
    const horizon = d > R ? Math.sqrt(d * d - R * R) + peaks : peaks;
    const reach = inSky ? MIN_FAR : Math.min(horizon, d + R) * pose.scale * 1.1; // (the sky's drawn at infinity)
    // (auroras are seen past the horizon; the magnetic field's lines go on far out past the Earth)
    const past = inSky || atMoon ? 0 : Math.max(globe.aurora?.reach ? horizon + globe.aurora.reach : 0, globe.magnetic?.reach ? d + globe.magnetic.reach : 0) * pose.scale;
    const far = 2 ** Math.ceil(Math.log2(Math.max(MIN_FAR, reach, past)));
    const cam = state.camera;
    if (cam.far !== far || cam.near !== NEAR) {
      cam.near = NEAR;
      cam.far = far;
      cam.updateProjectionMatrix();
    }
    setEarthDepth(ground.nearest * pose.scale, NEAR, far);

    // (Performance → Tile Loading: from nothing again as the view changes)
    const load = (viewLoad.current ??= new ViewLoad());
    if (import.meta.env.DEV) window.__viewLoad = load;
    const height = pose.out ? pose.orbitDistance : inSky ? pose.skyDistance : pose.clearance / pose.scale;
    load.step({ body: pose.body.id, eye: ground.viewer.ecef, height, way: facing(camera, pose.inverse), fov: xr ? 0 : state.camera.projectionMatrix.elements[5], xr }, globe.tilesNeeded(ground, !starting()), performance.now()); // (starting: by the ground's alone)
    startupStep(load.loading, load.share); // (the page's bar, till the first view's there)

    const now = state.clock.elapsedTime;
    if (onStatus && now - told.current > REPORT_S) {
      told.current = now;
      onStatus({ lat: pose.beneath.lat, lon: pose.beneath.lon, scale: pose.scale, clearance: pose.body === SKY ? pose.skyDistance * pose.scale : pose.clearance, away: pose.out ? { sun: pose.sunDistance, round: pose.orbitDistance, at: pose.eye.toArray() } : null, heading: pose.heading, stats: { tiles: globe.tileStats(), load: { share: load.share, view: load.views }, wind: globe.stats.wind, rain: globe.stats.rain, auroras: globe.stats.auroras, magneticField: globe.stats.magneticField }, body: pose.body.id });
    }
  });

  return null;
}

const EYE = 1.6; // m: the window's camera stands this high over the floor
const ZOOM_RATE = 0.0015; // per wheel unit
const WHEEL_EASE_S = 0.09; // the wheel's zoom eased in: what's left of it shrinks by e this often
const LOOK_RATE = 0.0025; // rad per px, dragged with the right button at Orbit: User
const SPIN_RATE = 0.01; // rad per px at most, dragged with the right button at Orbit: Object: the world spun round its centre
const OUT_SPIN_RATE = 0.005; // rad per px: among the 3D stars (Layers → Milky Way Stars), turned round the Sun or a star
const MOVE_REACH = 3; // a drag moves you as if what it took were no further off than this many times your height, or by the horizon you'd be off at a bound
const CLICK_PX = 5; // a press that moves less than this and...
const CLICK_S = 0.4; // ...is let go within this is a click (Tile Status: a tile asked for again), not a drag
const TAP_PX = 12; // a finger's tap may move this much
const AGAIN_S = 0.5; // a press this soon after a click that flies you off is a double-click's second: it doesn't stop the flight
const TURN_EASE_S = 0.07; // turning by a drag eased, as the wheel: what's left of it shrinks by e this often...
const STICK_EASE_S = 0.1; // ...and the keys' and the gamepad's turning comes up to speed, and stops, so
const KEY_SPEED = 1.5; // world m/s, standing; and...
const KEY_PER_HEIGHT = 1; // ...this many times the height over the ground a second, higher up
const KEY_TURN = 1.2; // rad/s
const ZOOM_IN_KEYS = ['KeyR', 'Equal', 'NumpadAdd', 'PageUp'];
const ZOOM_OUT_KEYS = ['KeyF', 'Minus', 'NumpadSubtract', 'PageDown'];
const KEY_ZOOM = 1.5; // per second, ×e
const BOOST = 8; // Shift held, or the gamepad's L3 pressed: this many times faster (as an XR trigger: see Grab.jsx)
const LEVEL_WITHIN = 3 * THREE.MathUtils.DEG2RAD; // rolled no more than this, and let go: level again...
const LEVEL_S = 0.25; // ...eased, as with LB and RB together, and on a flight
const PAD_PITCH = 1.0; // rad/s: the gamepad's right stick, up / down, at full tilt
const TOUCH_TILT_RATE = 0.006; // rad per px: two fingers dragged up / down together
const TOUCH_SPACE = 0.1; // a finger beside the world spins it, from this high up (× its radius); lower, the sky over the horizon is looked round
const TOUCH_DECIDE_PX = 8; // two fingers move this far (px, together) before the gesture is taken as a tilt or a pinch

/** The view's tilt (rad, looking up above 0) kept within half a turn either way: it goes on past straight down and straight up, all the way round. */
const tilted = (pitch) => angleDiff(pitch, 0);
/** The view upside down (tilted past straight down or up): a turn about the ground's up then goes the other way across the screen. */
const upsideDown = (pitch) => (Math.cos(pitch) < 0 ? -1 : 1);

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

/** (x, y) (right, up on the screen) as it is with the view's roll `roll` taken off: [x, y]. */
const unrolled = (x, y, roll) => (roll ? [x * Math.cos(roll) - y * Math.sin(roll), x * Math.sin(roll) + y * Math.cos(roll)] : [x, y]);

/**
 * The window's controls (not in XR), as in Google Earth: drag to pan (the
 * point taken follows the mouse round the globe), the wheel zooms toward the point under the mouse. Dragged with the
 * middle button you move as the gamepad's left stick moves you, by as much as the mouse goes, what you took keeping about
 * under it: over the ground, or far from the world straight past it, the way you face kept, wherever on the screen it's
 * begun, the sky too. The right button
 * dragged, at Controls → Orbit: User, looks round where the camera stands, as
 * turning your head (moved right: turned right; up: looking up); at Orbit:
 * Object, it spins the world (Earth, Moon) round its own centre, as a globe
 * on a desk turned by hand: across, about the line up the view; up / down,
 * about the line across it; the ground taken keeping under the mouse, near
 * enough. Shift + the right button does the other. The gamepad's right stick
 * follows Orbit too. With Display → Show
 * Tile Status on, a click on a tile asks for its finer tiles again; a click
 * (or a tap) on another world in the sky flies there. WASD /
 * arrows move, Q / E turn, R / F (or + / -) zoom in and out.
 *
 * Out among the 3D stars there (Layers → Milky Way Stars), a drag turns them round the Sun, or the star flown to (the middle button's moves you past them), and the
 * wheel goes nearer or further from it.
 *
 * A drag that starts on the minimap (minimap.js), with any button or a finger, spins the world with it, as Orbit: Object does;
 * a click or tap on it flies you over the place there.
 *
 * In Space (bodies.js SKY: you're inside its ball of stars) they're the same: a drag moves the stars under
 * the pointer, the wheel goes toward the ones under it, or back to the middle; Q / E roll the view, and WASD
 * fly through it.
 *
 * Touch: one finger drags as the mouse does, but in space beside the world it spins it too (see TOUCH_SPACE). Two fingers, as in Google Maps:
 * pinched apart / together they scale about the point between them, twisted
 * they turn the world about it, moved they drag it (on the sky beside the world:
 * about the ground at the view's centre, or beneath you, and moved as one finger there does); or, side by side and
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
  const aimRef = useRef(null); // (what a click or A would fly to, its name lit)
  const spinRef = useRef(null); // (the right stick, at Orbit: Object: the world spun round its centre)
  const zoomRef = useRef(null); // (Scale 1:1: the keys' zoom moves you, as the wheel does)
  const turning = useRef({ dx: 0, dy: 0, apply: null }); // a drag's turning still to come (px), and what it does with it
  const sticks = useRef({ x: 0, y: 0, keys: 0, roll: 0 }); // the turning's speeds now (the gamepad's right stick; Q / E; LB / RB), eased
  const wheel = useRef({ log: 0, aim: null, body: null }); // the wheel's zoom still to come (its log), about what was under the pointer (context.js zoomAim)

  useEffect(() => {
    const canvas = gl.domElement;
    const rayAt = (e) => {
      const r = canvas.getBoundingClientRect();
      _ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      camera.updateMatrixWorld();
      rayThrough(_ray, _ndc, camera);
      return _ray.ray;
    };
    /** On the minimap at `e`: the turn there per px dragged (minimapView.at); else null. */
    const minimapAt = (e) => {
      if (!minimapView.at) return null;
      const r = canvas.getBoundingClientRect();
      return minimapView.at(e.clientX - r.left, e.clientY - r.top);
    };
    const hitAt = (e) => globeRef.current?.ground(pose).raycast(rayAt(e), pose) ?? null;
    const centreHit = () => {
      _ndc.set(0, 0);
      camera.updateMatrixWorld();
      rayThrough(_ray, _ndc, camera);
      return globeRef.current?.ground(pose).raycast(_ray.ray, pose) ?? null;
    };
    /** What zooming's about (context.js zoomAim) at `e`, or null: the middle of the view. */
    const aimAt = (e) => (e && zoomAim(pose, rayAt(e), hitAt(e))) || centreAim();
    const centreAim = () => {
      const hit = centreHit(); // (_ray: down the middle)
      return zoomAim(pose, _ray.ray, hit);
    };
    const zoomBy = (aim, factor) => {
      camera.updateMatrixWorld();
      zoomStep(pose, aim, factor, camera.getWorldPosition(new THREE.Vector3()));
      onScale?.(pose.scale);
    };
    zoomRef.current = { by: zoomBy, centre: centreAim };
    spinRef.current = (turn, lift) => spinBy(turn, lift); // (spinBy: below)
    let drag = null; // { mode: 'move' (reach: how far off what's taken is, in your heights) | 'pan' | 'sky' | 'spin' | 'look', id, point (ECEF: pan, the direction), radius, rate (spin: rad per px), x, y (the last) }
    let press = null; // a left press on the scene, until let go: { id, x, y, t, menu (Options was open) }
    let flownAt = -Infinity; // when a click last flew you off (performance.now())
    let landed = false; // the press now down stopped a flight: it's no click on a world
    /** A left drag (or a finger's) begun at `e`: on the ground, it's moved over (pan); on the sky, the sky's grabbed (the view turned). A middle one: you're moved (in Space's ball of stars, not out among them, as the left). */
    const grabAt = (e, id) => {
      const globe = minimapAt(e);
      if (globe) return { mode: 'minimap', id, x: e.clientX, y: e.clientY, rate: globe };
      if (e.button === 1 && e.pointerType !== 'touch' && (pose.body !== SKY || pose.out)) {
        const hit = pose.out ? null : hitAt(e);
        const reach = hit ? THREE.MathUtils.clamp(camera.getWorldPosition(_o).distanceTo(hit.world) / pose.pace, 1, MOVE_REACH) : 1;
        return { mode: 'move', id, x: e.clientX, y: e.clientY, reach };
      }
      if (pose.out) return { mode: 'spin', id, x: e.clientX, y: e.clientY, rate: OUT_SPIN_RATE }; // (among the 3D stars: they're turned round what you're going round)
      const hit = hitAt(e);
      if (hit) return { mode: 'pan', id, body: pose.body, point: hit.ecef.clone().normalize(), radius: hit.ecef.length(), touch: e.pointerType === 'touch' };
      return { ...(e.pointerType === 'touch' ? besideDrag() : { mode: 'sky' }), id, x: e.clientX, y: e.clientY };
    };
    /** Seen from high enough that a finger beside the world is in space, not on the sky over its horizon. */
    const inSpace = () => pose.body !== SKY && pose.clearance > TOUCH_SPACE * pose.body.radius * pose.scale;
    /** What fingers dragged off the world do: spin it, as on it; low down, look round. */
    const besideDrag = () => (inSpace() ? { mode: 'spin', rate: spinRate(pose.clearance) } : { mode: 'sky' });
    const onDown = (e) => {
      if (gl.xr.isPresenting) return;
      if (!drag && minimapAt(e)) {
        // (whichever button; and no click on what's behind it: on the place there, with the left)
        if (e.button === 0) press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), minimap: true };
        drag = grabAt(e, e.pointerId);
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = CURSORS.orbit;
        return;
      }
      if (e.button === 1 && !drag) {
        // the middle button: dragged over the world, or the sky, as the left (but no click)
        drag = grabAt(e, e.pointerId);
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = CURSORS.pan;
        return;
      }
      if (e.pointerType === 'mouse' && e.button === 2 && !drag) {
        // the right button: Orbit: User, looked round, on the spot; Object, the world spun round its centre. Shift: the other
        const spin = orbitMode.on !== e.shiftKey;
        drag = { mode: spin ? 'spin' : 'look', id: e.pointerId, x: e.clientX, y: e.clientY };
        if (spin) {
          // (the ground taken, or none, off the world's edge: as far as the ground beneath)
          const hit = hitAt(e);
          camera.updateMatrixWorld();
          drag.rate = pose.out ? OUT_SPIN_RATE : spinRate(hit ? camera.getWorldPosition(_o).distanceTo(hit.world) : pose.clearance);
        }
        canvas.setPointerCapture(e.pointerId);
        canvas.style.cursor = spin ? CURSORS.orbit : CURSORS.look;
        return;
      }
      if (e.button !== 0) return;
      // (with Options open, a click on the scene only closes it: see useClickOutside in App.jsx)
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), menu: menuNav.open };
      drag = grabAt(e, e.pointerId);
      canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = CURSORS.pan;
    };
    /** The place on the minimap at `e` (Minimap.placeAt), or null. */
    const placeOnMap = (e) => {
      const r = canvas.getBoundingClientRect();
      return minimapView.place?.(e.clientX - r.left, e.clientY - r.top) ?? null;
    };
    /** Where a click at `e` would fly (labelAim.js flyable): a place by its name, another world, or a name in the sky; or null. */
    const flightAt = (e) => flyable(pose, rayAt(e), globeRef.current?.ground(pose));
    let aimed = false; // (whether the mouse was on one)
    /** Each frame: what a click, or the gamepad's A, would fly to, its name lit; returned. */
    aimRef.current = () => {
      let hit = null;
      const input = getLastInput();
      if (!pose.flight && !menuNav.open && input === 'pad') {
        _ndc.set(0, 0);
        camera.updateMatrixWorld();
        rayThrough(_ray, _ndc, camera);
        hit = flyable(pose, _ray.ray, globeRef.current?.ground(pose));
      } else if (!pose.flight && input === 'mk' && hoverAt && !drag && !menuPointer.over && !minimapAt(hoverAt)) hit = flightAt(hoverAt);
      lightNames([hit]);
      if (Boolean(hit) !== aimed && hoverAt && !drag) hover(hoverAt); // (the world moved under it)
      aimed = Boolean(hit);
      return hit;
    };
    const onLeave = () => (hoverAt = null);
    // the cursor while no button's held: what a press would do there (cursors.js), looked at once a frame at most
    let hoverAt = null; // the mouse's last move
    let hoverFrame = 0;
    const hoverCursor = (e) => (gl.xr.isPresenting ? '' : minimapAt(e) ? CURSORS.orbit : flightAt(e) ? CURSORS.body : hitAt(e) ? CURSORS.ground : CURSORS.sky);
    const hover = (e) => {
      hoverAt = e;
      if (hoverFrame) return;
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0;
        if (!drag) canvas.style.cursor = hoverCursor(hoverAt);
      });
    };
    const onMove = (e) => {
      if (!drag && e.pointerType === 'mouse') hover(e);
      if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch) return void onPinch();
      }
      if (!drag || e.pointerId !== drag.id) return;
      if (drag.mode === 'pan' && drag.body !== pose.body) drag = grabAt(e, drag.id); // (at another world by now)
      if (drag.mode === 'pan') {
        // (a finger gone off the world's edge: it goes on spinning it)
        if (!panTo(e, drag.point, drag.radius) && drag.touch && inSpace()) drag = { ...besideDrag(), id: drag.id, x: e.clientX, y: e.clientY };
        return;
      }
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!dx && !dy) return;
      if (!pose.flight) turnBy(drag, dx, dy);
      else if (Math.hypot(e.clientX - press?.x, e.clientY - press?.y) > CLICK_PX) pose.flight = null; // (a double-click's second press, moved: a drag after all)
    };
    /** Drag `d`'s turning by (dx, dy) px, eased in over the next frames (see the frame below). */
    const turnBy = (d, dx, dy) => {
      const t = turning.current;
      if (t.drag !== d) Object.assign(t, { drag: d, dx: 0, dy: 0 });
      t.dx += dx;
      t.dy += dy;
      t.apply = applyTurn;
    };
    /** The camera's height over the plain globe (m); null in Space. */
    const heightNow = () => {
      if (pose.body === SKY) return null;
      const at = pose.toEcef(camera.getWorldPosition(_o), _d);
      return pose.body.toGeodetic(at.x, at.y, at.z).h;
    };
    const applyTurn = (drag, dx, dy) => {
      if (drag.mode !== 'minimap') [dx, dy] = unrolled(dx, dy, -pose.roll); // (y down)
      if (drag.mode === 'move') return void moveBy(dx, dy, drag.reach);
      if (drag.mode === 'sky') {
        // the sky held: what's under the pointer kept under it (moved right: turned left; down: looking up)
        const perPx = viewSpan(camera) / Math.max(1, canvas.clientHeight);
        pose.turnAbout(camera.position, -dx * perPx * upsideDown(pitch.current));
        pitch.current = tilted(pitch.current + dy * perPx);
      } else if (drag.mode === 'look') {
        // (moved right: turned right; up: looking up)
        pose.turnAbout(camera.position, dx * LOOK_RATE * upsideDown(pitch.current));
        pitch.current = tilted(pitch.current - dy * LOOK_RATE);
      } else if (drag.mode === 'minimap') {
        // (its globe kept under the pointer: the near side of a world, the far side of the ball of stars)
        const side = pose.out ? -1 : 1;
        const before = heightNow();
        spinBy(side * dx * drag.rate.x, side * dy * drag.rate.y);
        if (before != null) pose.rise((before - heightNow()) * pose.scale); // (so far round, the Earth's bulge would take you kilometres nearer its ground, or further)
      } else spinBy(dx * drag.rate, dy * drag.rate);
    };
    /** You moved as by the left stick (EarthPose.move), the other way from a drag of (dx, dy) px, what's `reach` × your height off going as far on the screen. */
    const moveBy = (dx, dy, reach) => {
      if (pose.body === SKY && !pose.out) return; // (gone back to the Sun's ball of stars meanwhile)
      const p = pitch.current;
      const perPx = (viewSpan(camera) / Math.max(1, canvas.clientHeight)) * reach * pose.pace;
      const [right, up] = [-dx * perPx, dy * perPx];
      if (pose.out || pose.aloft || pose.settling) return void pose.move(new THREE.Vector3(right, up * Math.cos(p), up * Math.sin(p)), Infinity); // (across the view)
      // over the ground: ahead on it for up the screen (further, as aslant as it's seen); as fast over it however high you go round it
      const ahead = (p > Math.PI / 2 || p < -0.75 * Math.PI ? -up : up) * reach;
      pose.move(new THREE.Vector3(right, 0, -ahead).multiplyScalar(1 + pose.clearance / (pose.body.radius * pose.scale)), Infinity);
    };
    /**
     * The world (Earth, Moon) spun about its own centre: `turn` rad about the line up the view (more: its near side
     * carried right), `lift` rad about the line across it (more: its near side carried down), as a globe on a desk
     * turned by hand. Your height over it stays; the view's levelled again beneath you, its tilt following.
     */
    const spinBy = (turn, lift) => {
      camera.updateMatrixWorld();
      const eye = camera.getWorldPosition(new THREE.Vector3());
      const centre = pose.toWorld(pose.out ? _o.copy(pose.focus) : _o.set(0, 0, 0), new THREE.Vector3());
      const p = pitch.current;
      if (pose.body === SKY && !pose.out) [turn, lift] = [-turn, -lift]; // (inside it: its far side's the one ahead)
      if (turn) pose.turnAboutAxis(centre, new THREE.Vector3(0, Math.cos(p), Math.sin(p)), turn); // (the camera's up)
      if (lift) pose.turnAboutAxis(centre, _x, lift); // (the camera's right)
      pitch.current = tilted(pitch.current + pose.reanchor(eye));
      pose.regrounded = true; // (the height you're at now kept, not eased back toward the ground's: see EarthPose.follow)
    };
    /**
     * The spin's rad per px for a drag that took the ground `distance` world m away: the point taken keeps under the
     * mouse, roughly (the angle a pixel spans × the distance, over the world's radius), at most SPIN_RATE.
     */
    const spinRate = (distance) => {
      const perPx = viewSpan(camera) / Math.max(1, canvas.clientHeight);
      return Math.min(SPIN_RATE, (perPx * distance) / (pose.body.radius * pose.scale)) * Math.min(1, pose.pace / pose.clearance); // (slower beside another world)
    };
    /** The Earth turned about its centre so ECEF direction `point` (on the sphere of `radius`) comes under screen point `at`; false if that's off the sphere. */
    const panTo = (at, point, radius) => {
      const ray = rayAt(at);
      _o.copy(ray.origin).applyMatrix4(pose.inverse);
      _d.copy(ray.direction).transformDirection(pose.inverse);
      const t = intersectSphere(_o, _d, radius);
      if (t == null) return false;
      const now = _o.addScaledVector(_d, t).normalize();
      if (now.distanceToSquared(point) < 1e-18) return true;
      pose.rotateEarth(new THREE.Quaternion().setFromUnitVectors(now, point));
      return true;
    };

    // Touch: the fingers down on the scene (id → { x, y }), and two of them at work (see onPinch)
    const touches = new Map();
    let pinch = null; // { ids, last: [a, b], moved: [a, b] (since they went down), mode: null | 'tilt' | 'move', point, radius, space (off the world) }
    const fingers = () => pinch.ids.map((id) => touches.get(id));
    const startPinch = () => {
      drag = null; // (one finger's drag handed over to the two)
      press = null; // (nor is it a tap on what's under either)
      const ids = [...touches.keys()].slice(0, 2);
      pinch = { ids, mode: null, point: null, radius: 0, body: pose.body };
      const [a, b] = fingers();
      pinch.last = [{ ...a }, { ...b }];
      pinch.start = [{ ...a }, { ...b }];
      const mid = { clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 };
      const hit = hitAt(mid);
      pinch.space = !hit;
      pinch.aim = aimAt(mid);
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
        const far = [Math.hypot(da.x, da.y), Math.hypot(db.x, db.y)];
        if (Math.max(...far) < TOUCH_DECIDE_PX) return;
        if (Math.min(...far) < TOUCH_DECIDE_PX / 2 && Math.max(...far) < TOUCH_DECIDE_PX * 2) return; // (each finger's move comes on its own: the other's waited for)
        const vertical = (d) => Math.abs(d.y) > 2 * Math.abs(d.x);
        const together = Math.sign(da.y) === Math.sign(db.y) && Math.min(Math.abs(da.y), Math.abs(db.y)) > 0.5 * Math.max(Math.abs(da.y), Math.abs(db.y));
        const sideBySide = Math.abs(as.x - bs.x) > Math.abs(as.y - bs.y);
        pinch.mode = vertical(da) && vertical(db) && together && sideBySide ? 'tilt' : 'move';
      }
      if (pose.flight?.itself) return void (pinch = null); // (zoomed out to the Sky: begun again there)
      if (pinch.body !== pose.body) {
        // (at another world by now: taken up there)
        startPinch();
        pinch.mode = 'move';
      }
      pinch.last = [{ ...a }, { ...b }];
      pose.flight = null;
      if (pinch.mode === 'tilt') {
        // pushed up: looking up, toward the horizon
        const dy = (a.y - a0.y + b.y - b0.y) / 2;
        pitch.current = tilted(pitch.current - dy * TOUCH_TILT_RATE);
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
      // (off the world: about the ground at the view's centre, or with none there, beneath you, as the wheel)
      zoomBy(pinch.aim, factor);
      const pivot = pinch.space ? (centreHit()?.world ?? pose.anchor).clone() : pose.toWorld(_o.copy(pinch.point).multiplyScalar(pinch.radius), new THREE.Vector3());
      if (twist && pose.body === SKY) pose.turnAboutAxis(camera.position, camera.position.clone().sub(pivot).normalize(), -twist); // (no level to keep there: rolled)
      else if (twist) pose.turnAbout(pivot, -twist);
      if (pose.out) return void spinBy(((a.x - a0.x + b.x - b0.x) / 2) * OUT_SPIN_RATE, ((a.y - a0.y + b.y - b0.y) / 2) * OUT_SPIN_RATE);
      if (pinch.space) applyTurn(besideDrag(), (a.x - a0.x + b.x - b0.x) / 2, (a.y - a0.y + b.y - b0.y) / 2);
      else if (!panTo(mid, pinch.point, pinch.radius) && inSpace()) pinch.space = true; // (the point held kept between the fingers, till they're off the world's edge)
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
      drag = grabAt({ clientX: at.x, clientY: at.y, pointerType: 'touch' }, id);
    };
    const onUp = (e) => {
      touchUp(e);
      const p = press;
      if (p && e.pointerId === p.id) {
        press = null;
        // a click or tap (not a drag), with Layers → Tile Status on: the tile asked for its next level of detail again
        const touch = e.pointerType === 'touch';
        const still = Math.hypot(e.clientX - p.x, e.clientY - p.y) < (touch ? TAP_PX : CLICK_PX);
        const now = performance.now();
        if (still && !p.menu && !p.minimap && now - p.t < CLICK_S * 1000 && globeRef.current?.options.tileStatus && pose.body.id === 'earth') globeRef.current.retryUnder(rayAt(e), pose);
        // on another world in the sky (the Moon, the Earth, a planet, a moon…), or a name in it: flown there
        if (still && !p.menu && !landed && !pose.flight && !menuPointer.over && now - p.t < CLICK_S * 1000) {
          const place = p.minimap ? placeOnMap(e) : null;
          const hit = p.minimap ? null : flightAt(e);
          if (place || hit) {
            pose.flight = flightToHit(pose, place ? { place } : hit, false, globeRef.current?.ground(pose));
            playTick();
            flownAt = now;
          }
        }
      }
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      canvas.style.cursor = e.pointerType === 'mouse' ? hoverCursor(e) : '';
    };
    // (the middle button's own scrolling, which a press would start, kept off)
    const onMouseDown = (e) => {
      if (e.button === 1) e.preventDefault();
    };
    const onWheel = (e) => {
      if (gl.xr.isPresenting) return;
      e.preventDefault();
      if (pose.flight?.itself) return;
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      // (eased in over the next frames: see the frame below; a turn more adds to what's left)
      const w = wheel.current;
      w.log += -e.deltaY * unit * ZOOM_RATE;
      w.body = pose.body;
      w.aim = aimAt(pose.realScale || minimapAt(e) ? null : e); // (Scale 1:1: toward the ground in the middle of the view)
    };
    const onKey = (e) => {
      if (e.target.closest?.('input, select, textarea')) return;
      if (e.type === 'keydown') {
        if (!menuPointer.over) {
          if (e.code === 'PageUp' || e.code === 'PageDown') e.preventDefault(); // (not scrolling a panel too)
          keys.current.add(e.code); // (over a panel, the keys work it: see useMenuKeys in App.jsx)
          if (!(pose.flight?.itself && ZOOM_OUT_KEYS.includes(e.code))) pose.flight = null;
        }
      }
      else keys.current.delete(e.code);
    };
    const onBlur = () => keys.current.clear();
    // taking the controls ends a flight (see flight.js)
    const endFlight = () => (pose.flight = null);
    const land = () => {
      wheel.current.log = 0; // (a press stops the wheel's zoom where it is, and a drag's turning)
      turning.current.dx = turning.current.dy = 0;
      landed = Boolean(pose.flight);
      if (performance.now() - flownAt < AGAIN_S * 1000) return;
      pose.flight = null;
    };
    canvas.addEventListener('pointerdown', land, true);
    const wheelTaken = (e) => !(pose.flight?.itself && e.deltaY > 0) && endFlight();
    canvas.addEventListener('wheel', wheelTaken, true);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerdown', touchDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    const menuBack = noContextMenu(canvas);
    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      cancelAnimationFrame(hoverFrame);
      canvas.removeEventListener('pointerdown', land, true);
      canvas.removeEventListener('wheel', wheelTaken, true);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerdown', touchDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      aimRef.current = null;
      lightNames([]);
      canvas.removeEventListener('wheel', onWheel);
      menuBack();
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [gl, camera, pose, globeRef, onScale]);

  useFrame((_, delta) => {
    if (gl.xr.isPresenting) return;
    const dt = Math.min(delta, 0.1);
    const aim = aimRef.current?.(); // (what's under the crosshair as it was drawn: before the camera's stood back in its place)
    // the camera stands at eye height over the floor, tilted; turning is the world's
    camera.position.set(0, EYE, 0);
    if (pose.body === SKY) pose.foldPitch(); // (nothing's level there: tilted, the stars are)
    if (pose.roll && pose.flight) pose.roll = Math.abs(pose.roll) < 1e-3 ? 0 : pose.roll * Math.exp(-dt / LEVEL_S); // (flown somewhere: level there)
    camera.rotation.set(pitch.current, 0, pose.roll, 'YXZ');
    camera.updateMatrixWorld();
    /** Zooms by `factor` about the ground at the view's centre (the keys' and the gamepad's; Scale 1:1: moves you instead, as the wheel does). */
    const zoomCentre = (factor) => {
      if (pose.flight?.itself) return;
      zoomRef.current?.by(zoomRef.current.centre(), factor);
    };
    // a drag's turning, eased in
    const tn = turning.current;
    if (pose.flight) tn.dx = tn.dy = 0;
    if (tn.dx || tn.dy) {
      const share = Math.hypot(tn.dx, tn.dy) < 0.05 ? 1 : 1 - Math.exp(-dt / TURN_EASE_S);
      const [dx, dy] = [tn.dx * share, tn.dy * share];
      tn.dx -= dx;
      tn.dy -= dy;
      tn.apply(tn.drag, dx, dy);
      camera.rotation.x = pitch.current;
      camera.updateMatrixWorld();
    }
    /** Speed `now` brought toward `to`, eased; stopped once it's hardly there. */
    const eased = (now, to) => {
      const v = now + (to - now) * (1 - Math.exp(-dt / STICK_EASE_S));
      return !to && Math.abs(v) < 0.004 ? 0 : v;
    };
    // the gamepad (see gamepad.js): Options, or flying the way you look
    const pad = readGamepad(dt);
    if (pad?.fly && aim) {
      pose.flight = flightToHit(pose, aim, false, globeRef.current?.ground(pose));
      playTick();
    } else if (pad) {
      const { move } = pad;
      const st = sticks.current;
      const pushed = pad.turn.x || pad.turn.y;
      st.roll = eased(st.roll, pad.roll);
      if (pose.flight && !pushed) st.x = st.y = 0;
      st.x = eased(st.x, pad.turn.x);
      st.y = eased(st.y, pad.turn.y);
      const [turnX, turnY] = unrolled(st.x, st.y, pose.roll);
      const turn = { x: turnX, y: turnY }; // (the way it's pushed on the screen, however it's rolled)
      const zoom = Math.abs(pad.zoom) < 0.05 ? 0 : pad.zoom; // (a trigger resting not quite at 0)
      if (move.x || move.y || turn.x || turn.y || (zoom && !(zoom < 0 && pose.flight?.itself)) || pad.rise || pad.roll) pose.flight = null; // (taking the controls ends a flight)
      if (move.x || move.y) {
        const speed = Math.max(KEY_SPEED, KEY_PER_HEIGHT * pose.pace) * (1 + (BOOST - 1) * pad.boost) * dt;
        const forward = camera.getWorldDirection(new THREE.Vector3());
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).setY(0);
        if (right.lengthSq() > 1e-6) right.normalize();
        const step = forward.multiplyScalar(move.y * speed).addScaledVector(right, move.x * speed);
        pose.move(step, KEY_TURN * dt);
      }
      // the D-pad: straight up / down, as fast as flying (faster the higher you are). Down, with the world smaller than
      // real size, stops at standing height (EYE, world m) and grows the world about the ground beneath you instead, at
      // the same pace, so you go on down to the ground at real size (as low as 1:1 lets you then)
      if (pad.rise) {
        const step = pad.rise * Math.max(KEY_SPEED, KEY_PER_HEIGHT * pose.pace) * (1 + (BOOST - 1) * pad.boost) * dt;
        const shrunk = !pose.realScale && pose.scale < 1;
        if (step > 0 || !shrunk || pose.clearance + step >= EYE) pose.rise(step);
        else {
          if (pose.clearance > EYE) pose.rise(EYE - pose.clearance); // (down to standing height first)
          const factor = Math.min(pose.clearance / Math.max(pose.clearance + step, 1e-3), 1 / pose.scale);
          if (factor > 1) {
            pose.scaleAbout(pose.anchor.clone(), factor);
            onScale?.(pose.scale);
          }
          else pose.rise(step); // (at real size now: on down as usual)
        }
      }
      const spin = (turn.x || turn.y) && orbitMode.on;
      if (spin) {
        // Orbit: Object: the world spun round its centre, as if you went round it the way the stick's pushed (right: its
        // near side carried left; up: down), at KEY_TURN rad/s from as high as its radius, slower below (the ground as fast)
        const k = KEY_TURN * (pose.out ? 1 : Math.min(1, pose.clearance / (pose.body.radius * pose.scale)) * (pose.pace / pose.clearance)) * dt;
        spinRef.current?.(-turn.x * k, turn.y * k);
      } else if (turn.x) pose.turnAbout(camera.position, turn.x * KEY_TURN * upsideDown(pitch.current) * dt); // (pushed right: turned right, as the XR right stick)
      if (turn.y && !spin) pitch.current = tilted(pitch.current + turn.y * PAD_PITCH * dt);
      // LB / RB: rolled about the way you look: near a world the camera, in Space the stars
      if (pose.body === SKY) {
        if (st.roll && !pose.flight) pose.turnAboutAxis(camera.position, camera.getWorldDirection(_d).negate(), st.roll * KEY_TURN * dt);
      } else if (!pose.flight) {
        if (st.roll) pose.roll = Math.atan2(Math.sin(pose.roll - st.roll * KEY_TURN * dt), Math.cos(pose.roll - st.roll * KEY_TURN * dt));
        if (pose.roll && (pad.level || (!pad.roll && !st.roll && Math.abs(pose.roll) < LEVEL_WITHIN))) pose.roll = Math.abs(pose.roll) < 1e-3 ? 0 : pose.roll * Math.exp(-dt / LEVEL_S);
        if (camera.rotation.z !== pose.roll) {
          camera.rotation.z = pose.roll;
          camera.updateMatrixWorld();
        }
      }
      if (zoom) zoomCentre(Math.exp(zoom * KEY_ZOOM * (1 + (BOOST - 1) * pad.boost) * dt)); // (RT in, LT out, as R / F)
    }
    // Controls → Gyro Turning: the pad turned turns the view as far (× Gyro Sensitivity), beside the right stick;
    // not in Options nor during a flight (a hand never holds quite still: it mustn't end one). Always taken, so turns don't pile up meanwhile.
    const gyro = takeGyro();
    if (gyroUse.on && !menuNav.open && !cameraPanel.open && !pose.flight && (gyro.yaw || gyro.pitch)) {
      const k = gyroUse.sensitivity * THREE.MathUtils.DEG2RAD;
      const [right, up] = unrolled(-gyro.yaw, gyro.pitch, pose.roll);
      if (right) pose.turnAbout(camera.position, right * k * upsideDown(pitch.current)); // (gyro yaw +: turned left; turnAbout +: right, as the stick)
      if (up) pitch.current = tilted(pitch.current + up * k);
    }
    // the wheel's zoom, eased in
    const w = wheel.current;
    if (w.log && pose.flight) w.log = 0;
    if (w.log && w.body !== pose.body && (w.body === SKY || pose.body === SKY)) {
      // (gone over to the stars, or back at the Sun, meanwhile: on about the middle of the view)
      w.body = pose.body;
      w.aim = zoomRef.current?.centre();
    }
    if (w.log) {
      const step = Math.abs(w.log) < 1e-4 ? w.log : w.log * (1 - Math.exp(-dt / WHEEL_EASE_S));
      w.log -= step;
      zoomRef.current?.by(w.aim, Math.exp(step));
    }
    const k = keys.current;
    if (!k.size && !sticks.current.keys) return;
    if (menuPointer.over || cameraPanel.open) return k.clear(); // (the mouse moved onto a panel: the keys are its now)
    const held = (...codes) => codes.some((c) => k.has(c) && !padHoldsArrow(c)); // (an arrow sent for the D-pad by a key mapper: the pad's)
    const boost = held('ShiftLeft', 'ShiftRight') ? BOOST : 1; // (Shift: faster, as an XR trigger)
    const forward = (held('KeyW', 'ArrowUp') ? 1 : 0) - (held('KeyS', 'ArrowDown') ? 1 : 0);
    const right = (held('KeyD', 'ArrowRight') ? 1 : 0) - (held('KeyA', 'ArrowLeft') ? 1 : 0);
    if (forward || right) {
      const speed = Math.max(KEY_SPEED, KEY_PER_HEIGHT * pose.pace) * boost * dt;
      const step = new THREE.Vector3(right * speed, 0, -forward * speed);
      if (pose.aloft || pose.settling) step.applyAxisAngle(_x, pitch.current); // (far from the world: the way you look, as the left stick)
      pose.move(step, KEY_TURN * dt);
    }
    const turn = (sticks.current.keys = pose.flight ? 0 : eased(sticks.current.keys, (held('KeyQ') ? 1 : 0) - (held('KeyE') ? 1 : 0)));
    if (turn && pose.body === SKY) pose.turnAboutAxis(camera.position, camera.getWorldDirection(_d).negate(), turn * KEY_TURN * dt); // (rolled)
    else if (turn) pose.turnAbout(camera.position, turn * KEY_TURN * upsideDown(pitch.current) * dt);
    const zoom = (held(...ZOOM_IN_KEYS) ? 1 : 0) - (held(...ZOOM_OUT_KEYS) ? 1 : 0);
    if (zoom) zoomCentre(Math.exp(zoom * KEY_ZOOM * boost * dt));
  }, -1); // (before the Earth's frame, which keeps the head out of the ground: so it has the last word, however these remount)

  return null;
}
