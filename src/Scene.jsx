import { Component, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import { XROrigin, useXR } from '@react-three/xr';
import * as THREE from 'three';
import { skyMapOn } from './sources.js';
import { CameraBackground, CardboardRig } from './Cardboard.jsx';
import { GazeReticle } from './Gaze.jsx';
import { ControllerGuide } from './ControllerGuide.jsx';
import { XRPanel } from './XRMenuPanel.jsx';
import { Probes, headerPlaque, useControllers } from './Grab.jsx';
import { SCREEN_STEREO_VIEWS, SOLID_BACKGROUND, VIEW_ICONS } from './menu.js';
import { apeMode } from './apeMode.js';
import { theVoid } from './theVoid.js';
import { EARTH } from './bodies.js';
import { getLastInput } from './controlsGuide.js';
import { drawHeaderLabel, headerIcons } from './headerLabel.js';
import { ui } from './theme.js';
import { FramePacing } from './FramePacing.jsx';
import { PhoneStereoCameraFeed, PhoneStereoXR } from './PhoneStereo.jsx';
import { SideBySide } from './SideBySide.jsx';
import { DesktopControls, Earth } from './Earth.jsx';
import { playTick } from './sound.js';
import { overhead } from './lighting.js';
import { SkyLayer, sunInWorld } from './SkyLayer.jsx';
import { MINIMAP_RADIUS, Minimap, minimapView } from './minimap.js';
import { FLAT_MAX, WideRenderer, setFieldOfView, setFlat } from './wideView.js';

const BASE = import.meta.env.BASE_URL;
const SKY_URL = `${BASE}img/space.jpg`;

/** Renders `fallback` if a child throws, e.g. a texture that failed to download. */
class AssetBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error) {
    console.warn('[earth] asset failed to load, continuing without it:', error.message);
  }
  render() {
    return this.state.failed ? (this.props.fallback ?? null) : this.props.children;
  }
}

// Without controllers (gaze, phones) the XR panel stands at waist height, tilted up toward the viewer
const MENU_HOME = { position: [0, 0.95, -0.75], rotation: [-0.55, 0, 0] };
const PHONE_STEREO_MENU_SCALE = 1.5;

/**
 * The starry sky, behind everything (scene.background: drawn whatever the far
 * plane). SkyLayer turns it to where the stars are now (scene.backgroundRotation).
 */
function Sky({ passthrough }) {
  const texture = useLoader(THREE.TextureLoader, SKY_URL);
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);
  const hidden = useXR((s) => passthrough && s.mode === 'immersive-ar');
  useEffect(() => {
    if (hidden) return;
    texture.mapping = THREE.EquirectangularReflectionMapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = gl.capabilities.getMaxAnisotropy();
    scene.background = texture;
    return () => {
      if (scene.background === texture) scene.background = null;
    };
  }, [texture, scene, gl, hidden]);
  return null;
}

const _eye = new THREE.Vector3();

/** The solid colour as a sphere round the viewer (in an AR session three.js clears to transparent). */
function SolidDome() {
  const dome = useRef(null);
  useFrame(({ camera }) => dome.current?.position.copy(camera.getWorldPosition(_eye)));
  return (
    <mesh ref={dome} renderOrder={-1000} frustumCulled={false} raycast={() => null}>
      <sphereGeometry args={[10, 16, 8]} />
      <meshBasicMaterial color={SOLID_BACKGROUND} side={THREE.BackSide} depthTest={false} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

function Backdrop({ background }) {
  const scene = useThree((s) => s.scene);
  const inAR = useXR((s) => s.mode === 'immersive-ar');
  const solid = background === 'solid';
  useEffect(() => {
    if (!solid || inAR) return;
    const color = new THREE.Color(SOLID_BACKGROUND);
    scene.background = color;
    return () => {
      if (scene.background === color) scene.background = null;
    };
  }, [solid, inAR, scene]);
  if (solid) return inAR ? <SolidDome /> : null;
  return (
    <AssetBoundary>
      <Suspense fallback={null}>
        <Sky passthrough={background === 'passthrough'} />
      </Suspense>
    </AssetBoundary>
  );
}

/**
 * Light for the controllers' models and probes: the Sun, where it is, and a
 * little light all round (the ground and clouds are lit in their own
 * shaders, by the same Sun: see atmosphere.js).
 */
function Lights({ pose }) {
  const sun = useRef(null);
  useFrame(() => sun.current && (overhead.value ? sun.current.position.set(0, 10, 0) : sunInWorld(pose, sun.current.position).multiplyScalar(10)));
  return (
    <>
      <hemisphereLight args={['#dfe8ff', '#3a3f4a', 0.15]} />
      <directionalLight ref={sun} intensity={2} />
    </>
  );
}

/** Display → Field of View (degrees, top to bottom) on the window's camera; the XR views set their own. */
function FieldOfView({ fov }) {
  const camera = useThree((s) => s.camera);
  useLayoutEffect(() => {
    setFieldOfView(camera, fov);
    return setFlat;
  }, [camera, fov]);
  return fov > FLAT_MAX ? <WideView /> : null;
}

/** Past FLAT_MAX: the scene drawn bent (wideView.js). Takes over rendering while mounted. */
function WideView() {
  const drawer = useMemo(() => new WideRenderer(), []);
  useEffect(() => () => drawer.dispose(), [drawer]);
  useFrame(({ gl, scene, camera }) => drawer.render(gl, scene, camera), 1); // priority > 0: R3F skips its own render while this runs
  return null;
}

const MINIMAP_PX = 150; // windowed, across, at Text Size 100%...
const MINIMAP_SHARE = 0.28; // ...and at most this much of the window's shorter side
const MINIMAP_GAP = 6; // px between it and the panels' lowest reach

/** Layers → Minimap's globe (minimap.js), kept up with the pose each frame. */
function useMinimap(pose, windowed) {
  const minimap = useMemo(() => new Minimap(), []);
  if (import.meta.env.DEV) window.__minimap = minimap; // (for tests)
  useEffect(() => () => minimap.dispose(), [minimap]);
  useFrame(({ gl, scene, camera }) => minimap.update(pose, gl.xr.isPresenting ? gl.xr.getCamera() : camera, scene, windowed));
  return minimap;
}

/**
 * The minimap over the window's bottom-left corner, in each eye's half in 3D: SBS (`sbs`: 'half', squeezed, or 'full').
 * Drawn after the view: R3F then leaves that to us, unless SideBySide or WideView draws it (`drawn`).
 */
function WindowMinimap({ pose, textSize, sbs, drawn }) {
  const minimap = useMinimap(pose, true);
  const size = useThree((s) => s.size);
  const own = useMemo(() => {
    const scene = new THREE.Scene();
    // (from far enough off to look nearly flat, its outline just within the square)
    const camera = new THREE.PerspectiveCamera(2 * Math.asin((MINIMAP_RADIUS * 1.06) / 1) * THREE.MathUtils.RAD2DEG, 1, 0.5, 2);
    camera.position.z = 1;
    camera.updateMatrixWorld();
    return { scene, camera };
  }, []);
  useEffect(() => {
    own.scene.add(minimap.group);
    return () => own.scene.remove(minimap.group);
  }, [own, minimap]);
  const across = Math.round(Math.min(MINIMAP_PX * textSize, MINIMAP_SHARE * Math.min(size.width, size.height)));
  // (clear of a phone's notch and home bar)
  const corner = useMemo(() => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;left:max(12px,env(safe-area-inset-left));bottom:max(12px,env(safe-area-inset-bottom))';
    document.body.append(probe);
    const { left, bottom } = getComputedStyle(probe);
    probe.remove();
    return { left: parseFloat(left) || 12, bottom: parseFloat(bottom) || 12 };
  }, [size.width, size.height]);
  // where it takes a drag (in either eye's half)
  useEffect(() => {
    const squeeze = sbs === 'half' ? 0.5 : 1;
    const half = across / 2;
    const on = (x, y) => {
      if (sbs) x %= size.width / 2;
      const at = { x: (x / squeeze - corner.left) / half - 1, y: (size.height - y - corner.bottom) / half - 1 }; // (-1 to 1 across it)
      return Math.hypot(at.x, at.y) > 1 ? null : at;
    };
    const raycaster = new THREE.Raycaster();
    minimapView.place = (x, y) => {
      const at = on(x, y);
      if (!at) return null;
      raycaster.setFromCamera(at, own.camera);
      return minimap.placeAt(raycaster.ray);
    };
    minimapView.at = (x, y) => {
      if (!on(x, y)) return null;
      const r = (half / 1.06) * (minimap.radius / MINIMAP_RADIUS); // (the globe's own radius, px)
      return { x: 1 / (r * squeeze), y: 1 / r };
    };
    return () => void (minimapView.at = minimapView.place = null);
  }, [own, minimap, across, corner, size.width, size.height, sbs]);
  // the panels stop above it
  useLayoutEffect(() => {
    document.documentElement.style.setProperty('--minimap-room', `${across + corner.bottom - 12 + MINIMAP_GAP}px`);
    return () => document.documentElement.style.removeProperty('--minimap-room');
  }, [across, corner]);
  useFrame(({ gl, scene, camera }) => {
    if (!drawn || gl.xr.isPresenting) gl.render(scene, camera);
    if (gl.xr.isPresenting) return; // (a session just starting)
    const { autoClear } = gl;
    gl.autoClear = false;
    gl.setScissorTest(true);
    const squeeze = sbs === 'half' ? 0.5 : 1;
    for (let eye = 0; eye < (sbs ? 2 : 1); eye++) {
      const at = [(eye * size.width) / 2 + corner.left * squeeze, corner.bottom, across * squeeze, across];
      gl.setViewport(...at);
      gl.setScissor(...at);
      gl.clearDepth();
      gl.render(own.scene, own.camera);
    }
    gl.setScissorTest(false);
    gl.setViewport(0, 0, size.width, size.height);
    gl.autoClear = autoClear;
  }, 2);
  return null;
}

/** The minimap in XR: docked, taken and placed as the panels are (Grab.jsx), by its group. */
function XRMinimap({ pose, groupRef }) {
  const minimap = useMinimap(pose, false);
  useLayoutEffect(() => {
    groupRef.current = minimap.group;
    return () => void (groupRef.current = null);
  }, [groupRef, minimap]);
  return <primitive object={minimap.group} />;
}

/** Out of XR: the window's projection back (three.js leaves the headset's on the camera). */
function RestoreViewAfterXR({ fov }) {
  const session = useXR((s) => s.session);
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const was = useRef(null);
  useEffect(() => {
    const ended = was.current && !session;
    was.current = session;
    if (!ended) return;
    camera.matrixAutoUpdate = true;
    camera.scale.set(1, 1, 1);
    camera.up.set(0, 1, 0);
    if (camera.isPerspectiveCamera) {
      camera.fov = Math.min(fov, FLAT_MAX); // (FieldOfView then sets it, if it's more)
      camera.aspect = size.width / size.height;
      camera.zoom = 1;
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    gl.setSize(size.width, size.height, false);
    invalidate();
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }, [session, camera, gl, size, invalidate, fov]);
  return null;
}

/**
 * The player: the XR origin (never moved: the Earth moves round it, see
 * EarthPose), the controllers' probes and the panels that travel with them.
 */
const LABEL_AHEAD = 0.3; // the Header Label in XR, by the chest: m before the head...
const LABEL_DOWN = 0.5; // ...m below the eyes...
const LABEL_FOLLOW = 4; // ...swinging round after the way the head faces, this much per second (archery-threejs's plaque)
const LABEL_SIZE = [0.56, 0.04]; // m, at most: the panel's as wide as its one line needs
const LABEL_PX = 2560; // its canvas's, a metre
const _lblHead = new THREE.Vector3();
const _lblDir = new THREE.Vector3();

/** Whether a ray's hit on the plaque is on its scale (`parts`: drawHeaderLabel's). */
const onScale = (hit, parts) => Boolean(hit?.uv && parts && hit.uv.x > parts[1][0] && hit.uv.x < parts[1][1]);

/**
 * The Header Label in XR (headerLabel.js): the View Mode's icon (`view`), then the `world` you're at and its `scale` (menu.js headerScale; a trigger on it: `onSelect`) and `text` (the Coordinate), in one line on a
 * plaque low in front of the chest, turned to the eyes, as physics-sandbox-threejs's and archery-threejs's.
 */
function XRHeaderLabel({ world, scale, onSelect, text, view }) {
  const gl = useThree((s) => s.gl);
  const plaque = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(LABEL_PX * LABEL_SIZE[0]);
    canvas.height = Math.round(LABEL_PX * LABEL_SIZE[1]);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...LABEL_SIZE), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }));
    mesh.renderOrder = 10;
    return { canvas, texture, mesh, text: null, yaw: null };
  }, []);
  useEffect(() => {
    headerPlaque.at = (raycaster) => onScale(raycaster.intersectObject(plaque.mesh, false)[0], plaque.parts);
    return () => (headerPlaque.at = null);
  }, [plaque]);
  useEffect(
    () => () => {
      plaque.texture.dispose();
      plaque.mesh.geometry.dispose();
      plaque.mesh.material.dispose();
    },
    [plaque],
  );
  useFrame((_, delta) => {
    if (!gl.xr.isPresenting) return;
    const icons = [...headerIcons({ view, input: getLastInput() }), ...(apeMode.on && world === EARTH.name ? ['ape'] : []), ...(theVoid.open ? ['octopus'] : [])]; // (Gyro Turning is windowed only)
    const key = `${ui.id}|${icons.join()}|${world}|${scale.label}|${text}`;
    if (key !== plaque.text) {
      plaque.text = key;
      plaque.parts = drawHeaderLabel(plaque.canvas, { icons, parts: [world, scale.label, ...(text ? [text] : [])], mainPx: 38 }, () => (plaque.text = null)); // (an icon loaded: drawn again)
      plaque.texture.needsUpdate = true;
    }
    const cam = gl.xr.getCamera();
    cam.getWorldPosition(_lblHead);
    cam.getWorldDirection(_lblDir);
    const yaw = Math.atan2(-_lblDir.x, -_lblDir.z);
    if (plaque.yaw == null) plaque.yaw = yaw;
    else plaque.yaw += Math.atan2(Math.sin(yaw - plaque.yaw), Math.cos(yaw - plaque.yaw)) * Math.min(1, delta * LABEL_FOLLOW);
    plaque.mesh.position.set(_lblHead.x - Math.sin(plaque.yaw) * LABEL_AHEAD, _lblHead.y - LABEL_DOWN, _lblHead.z - Math.cos(plaque.yaw) * LABEL_AHEAD);
    plaque.mesh.lookAt(_lblHead);
  });
  return (
    <primitive
      object={plaque.mesh}
      onClick={(e) => {
        if (!onScale(e, plaque.parts)) return;
        e.stopPropagation();
        onSelect(scale.id);
      }}
    />
  );
}

function Player({ globeRef, origin, pose, panels, menus, onSelect, onFocus, textSize, homeScale, children }) {
  const left = useRef(null);
  const right = useRef(null);
  const probes = useMemo(() => ({ left, right }), []);
  useControllers({ globeRef, origin, pose, panels, probes, home: MENU_HOME, homeScale, textSize, menus, onSelect, onFocus });
  return (
    <XROrigin ref={origin}>
      <Probes probes={probes} />
      {children}
    </XROrigin>
  );
}

/**
 * `panels`: the panels' template (Options, the View panel where a
 * headset can be used, and Performance; see menu.js, perf.js), `onSelect(id)` for their buttons.
 * `pose`: the Earth's place (EarthPose); `globeRef`: the Globe, once made;
 * `globeOptions`: its settings; `onStatus`: where you are, now and then.
 * `inSky`: you're in Space (bodies.js SKY): its stars show whatever the Background.
 * `menuOverlay`: the page shows Options over the scene (Phone AR), so no panel in it.
 */
export default function Scene({ state, panels, onSelect, menuOverlay, phone, pose, globeRef, globeOptions, onStatus, header, world, worldScale, inSky }) {
  const inSession = useXR((s) => s.mode === 'immersive-vr' || s.mode === 'immersive-ar');
  const inAR = useXR((s) => s.mode === 'immersive-ar');
  const phoneStereo = phone && inAR && state.stereo;
  const hasControllers = useXR((s) => s.inputSourceStates.some((input) => input.type === 'controller'));
  const immersive = inSession || state.handheld;
  const cameraPassthrough = state.handheld && state.passthrough;
  const [cameraFailed, setCameraFailed] = useState(false);
  useEffect(() => setCameraFailed(false), [cameraPassthrough]);
  const origin = useRef(null);
  const menuPanel = useRef(null);
  const viewPanel = useRef(null);
  const performancePanel = useRef(null);
  const minimapGroup = useRef(null);
  const panelRefs = useMemo(() => ({ menu: menuPanel, view: viewPanel, performance: performancePanel, minimap: minimapGroup }), []);
  const { options, view, performance } = panels;
  const menus = useRef(null);
  menus.current = { menu: options, view, performance };
  const [stickFocus, setStickFocus] = useState({});
  // the real world behind (a camera's view, or a headset's passthrough): no stars, Sun or Moon over it
  const seeThrough = !inSky && (cameraPassthrough && !cameraFailed) || (inAR && state.background === 'passthrough');
  // (a Sky Map's shown in place of the Solid background; Off, the background's as chosen)
  const solid = state.background === 'solid' && !inSky && !skyMapOn(state.skyMap);
  const showStars = inSky || (!solid && !seeThrough);
  return (
    <>
      {cameraPassthrough && !cameraFailed ? (
        <CameraBackground
          split={state.stereo}
          onError={(e) => {
            console.warn('[earth] camera unavailable, showing the skybox instead:', e?.message ?? e);
            setCameraFailed(true);
          }}
        />
      ) : (
        <Backdrop background={inSky || (state.background === 'solid' && !solid) ? 'skybox' : state.background} />
      )}
      <FramePacing seeThrough={false} vsync={state.vsync} />
      {!immersive && <FieldOfView fov={SCREEN_STEREO_VIEWS.includes(state.view) ? Math.min(state.fov, FLAT_MAX) : state.fov} />}
      <RestoreViewAfterXR fov={state.fov} />
      {SCREEN_STEREO_VIEWS.includes(state.view) && !immersive && (
        <SideBySide full={state.view === 'sbsFull'} depth={state.stereoDepth} convergence={state.stereoConvergence} />
      )}
      {phoneStereo && <PhoneStereoXR />}
      {phoneStereo && state.passthrough && (
        <PhoneStereoCameraFeed onUnavailable={(reason) => console.warn(`[earth] no per-eye camera image (${reason}); the browser's camera view shows behind instead`)} />
      )}
      <Lights pose={pose} />
      {/* (the controls move the Earth first; then it's placed and its tiles picked for the frame) */}
      {!immersive && <DesktopControls pose={pose} globeRef={globeRef} />}
      <Player
        origin={origin}
        globeRef={globeRef}
        pose={pose}
        panels={panelRefs}
        menus={menus}
        onSelect={onSelect}
        onFocus={(lit, stepped) => {
          setStickFocus(lit);
          if (stepped) playTick(); // (a step through a panel with a thumbstick; not the ray passing over it)
        }}
        textSize={state.textSize}
        homeScale={phone && state.stereo ? PHONE_STEREO_MENU_SCALE : 1}
      >
        {immersive && !menuOverlay && <XRPanel panel={options} onSelect={onSelect} groupRef={menuPanel} focusKey={stickFocus.menu} />}
        {inSession && view && <XRPanel panel={view} onSelect={onSelect} groupRef={viewPanel} focusKey={stickFocus.view} />}
        {inSession && <XRPanel panel={performance} onSelect={onSelect} groupRef={performancePanel} focusKey={stickFocus.performance} />}
        {immersive && state.minimap && <XRMinimap pose={pose} groupRef={minimapGroup} />}
      </Player>
      <Earth pose={pose} globeRef={globeRef} options={globeOptions} onStatus={onStatus} />
      {/* (after the Earth's placed for the frame) */}
      <SkyLayer pose={pose} stars={showStars} skyMap={state.skyMap} detail={state.detail} tileStatus={state.tileStatus} constellations={state.constellations} stars3d={state.stars3d} galaxyModel={state.galaxyModel} galaxies={state.galaxies} quasars={state.quasars} cosmicFlows={state.cosmicFlows} cmb={state.cmb} bodies={!seeThrough} markers={state.locationMarkers} />
      {!immersive && state.minimap && (
        <WindowMinimap
          pose={pose}
          textSize={state.textSize}
          sbs={SCREEN_STEREO_VIEWS.includes(state.view) ? (state.view === 'sbsFull' ? 'full' : 'half') : null}
          drawn={SCREEN_STEREO_VIEWS.includes(state.view) || state.fov > FLAT_MAX}
        />
      )}
      {inSession && hasControllers && state.controllerGuide && <ControllerGuide textSize={state.textSize} />}
      {immersive && !hasControllers && <GazeReticle />}
      {inSession && <XRHeaderLabel world={world} scale={worldScale} onSelect={onSelect} text={header} view={VIEW_ICONS[state.view] && state.view.startsWith('phone') ? VIEW_ICONS[state.view] : 'vr'} />}
      {state.handheld && <CardboardRig split={state.stereo} />}
    </>
  );
}
