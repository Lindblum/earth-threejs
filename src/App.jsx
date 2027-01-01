import { LINK_PREFIX, openLink } from './about.js';
import { Fragment, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { addAfterEffect, addEffect, Canvas } from '@react-three/fiber';
import { XR, createXRStore, useXRSessionModeSupported } from '@react-three/xr';
import Scene from './Scene.jsx';
import { useTheme } from './useTheme.js';
import Icon from './Icon.jsx';
import { getLastInput, subscribeLastInput, watchXRInput } from './controlsGuide.js';
import { phoneARSessionInit } from './PhoneStereo.jsx';
import { XR_RESOLUTION, setXRViewportScale } from './xrResolution.js';
import { CardboardOverlay, canUseCardboard, enterCardboard, exitCardboard } from './Cardboard.jsx';
import { Stopped, rememberError, takeLastError } from './Recovery.jsx';
import { setVibration } from './grip.js';
import { initSound, playPauseChime, playTick, setVolume, wakeSoundInXR } from './sound.js';
import { useViewKeys } from './viewKeys.js';
import CameraPanel from './eye/CameraPanel.jsx';
import HeadGuide from './eye/HeadGuide.jsx';
import { useCameraTracking } from './eye/useCameraTracking.js';
import { cameraPanel, useCameraKey } from './cameraPanel.js';
import { ALLOW_CAMERAS, CAMERA_DEFAULTS, CAMERA_SLIDERS, CAMERA_TOGGLES } from './eye/options.js';
import { AUTO, choosePad, useGamepads } from './gamepads.js';
import { useHeadView } from './headView.js';
import { readSetting, writeSetting } from './settings.js';
import { gyroName, gyroSupported, requestGyro, restoreGyro, subscribeGyro } from './gyro.js';
import { gyroUse, orbitMode, padHoldsArrow } from './gamepad.js';
import { EarthPose, START_PITCH } from './EarthPose.js';
import { BODIES, EARTH, SKY, WORLDS } from './bodies.js';
import { DEG, angleDiff, formatLatLon, formatRaDec, formatSolar } from './geo.js';
import { CLOUD_MOTIONS } from './clouds.js';
import { SOLAR_MOTIONS, solarRows } from './solar.js';
import { nearestFor } from './skyMap.js';
import { AURORA, IMAGERY, MAGNETIC, SKY_MAPS, WORLD_MAPS, WORLD_TILES, creditRow, credits, imageryDate, skyMapOn, worldCredits, worldMap } from './sources.js';
import { clearTileCache } from './tileCache.js';
import { clearPictures } from './sunCache.js';
import { approximateLocation, keepView, lastView, preciseLocation } from './location.js';
import {
  DETAIL,
  CMB,
  REDSHIFT,
  TEMPERATURE_SATURATION,
  GYRO_SENSITIVITY,
  MENU_TOGGLE,
  PICK_PREFIX,
  UNSAVE_PREFIX,
  SCALE_RESET,
  TEXT_SIZE,
  TILE_MEMORY,
  VIBRATION,
  VIEW_TOGGLE,
  VOLUME,
  XR_VIEWS,
  STEREO_CONVERGENCE,
  FOV,
  STEREO_DEPTH,
  SCREEN_STEREO_VIEWS,
  availableViews,
  menuItems,
  optionsPanel,
  parseSlide,
  parseSlideEnd,
  pickedChoice,
  possibleLabels,
  possibleSliderNames,
  possibleHalves,
  settingItems,
  slideEndId,
  slideId,
  menuPointer,
  menuNav,
  stepCell,
  snapToSlider,
  splitLabel,
  viewPanel,
  SEARCH_FINDING,
  SEARCH_LISTENING,
  SEARCH_NONE,
  SEARCH_STATUSES,
  SEARCH_SUBMIT,
  SEARCH_UNHEARD,
  SEARCH_VOICE,
  parseSearchText,
  searchTextId,
  WIND_MODES,
  CLOUD_MODES,
  VIEW_ICONS,
  headerScale,
  starScaleLabel,
} from './menu.js';
import { isToggle, switchState, toggleProps } from './toggle.js';
import { apeMode } from './apeMode.js';
import { NOWHERE, inVoid, onVoid, theVoid } from './theVoid.js';
import { headerIcons, shownOrbit } from './headerLabel.js';
import { GEOCODE_CREDIT, addressAt, addressZoom, searchPlaces } from './geocode.js';
import { Flight, flightOver, flightTo, heightFor, skyFlight } from './flight.js';
import { LIGHTINGS, setLighting } from './lighting.js';
import { setRedshift } from './redshift.js';
import { setTemperatureSaturation } from './temperature.js';
import { setLabelScale } from './places.js';
import { lightYears } from './cosmicNames.js';
import { REACH_LY, SKY_LY } from './EarthPose.js';
import { searchWorlds } from './moonPlaces.js';
import { typeInXR } from './xrTyping.js';
import { readSavedLocations, savedHere, uniqueName, writeSavedLocations } from './savedLocations.js';
import { PERFORMANCE_TOGGLE, getPerf, perfFrameEnd, perfFrameStart, performancePanel, setPerf, subscribePerf, watchPerf } from './perf.js';
import { useKeepPlace } from './keepPlace.js';

// How the display settings work:
//   Background (Solid / Skybox / Passthrough): what is behind the globe. Changes live.
//   View: picks from the views this device supports (see menu.js):
//     Normal and 3D: SBS (Half, for 3D TVs; Full, for phone viewers like
//     Cardboard) are windowed; 3D Depth and 3D Convergence set their eyes.
//     The XR views start a session, only from a tap, as browsers require.
//
// XR: HMD Stereo (headsets) starts an AR session where supported (so every
// background, passthrough included, can be switched live), otherwise VR.
// XR: Phone AR / Phone Viewer start one AR session (tracked by ARCore) that
// the app draws as one view, or two lens-corrected eyes for a phone viewer.
// Phones without AR get a view steered by the motion sensors instead.

const xrOptions = {
  // the grips hold the world and the panels themselves (see Grab.jsx): no grab pointers
  controller: { grabPointer: false },
  frameRate: 'high',
  emulate: import.meta.env.DEV ? 'metaQuest3' : false,
  foveation: 0.5,
  frameBufferScaling: undefined, // Options → Display → XR Resolution, set as each session starts (see enterXR)
};
const store = createXRStore(xrOptions);
if (import.meta.env.DEV) window.__xrStore = store;

function enterPhoneAR() {
  xrOptions.customSessionInit = phoneARSessionInit(store.getState().domOverlayRoot);
  try {
    return store.enterAR();
  } finally {
    xrOptions.customSessionInit = undefined;
  }
}

function isPhone() {
  if (isHeadsetBrowser()) return false;
  return /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) && canUseCardboard();
}

function isHeadsetBrowser() {
  return /OculusBrowser|Quest|Pico|Wolvic/i.test(navigator.userAgent);
}

/** `id` added to the list, or taken out if there; added, it closes the others at its level (`siblings`), to save the panel's height (threejs-ui). */
const toggleAlone = (id, siblings) => (list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list.filter((x) => !siblings.includes(x)), id]);

/** Settings kept in this browser (cookies: see settings.js), read back with `fallback` for anything missing. */
const loadSetting = (key, fallback) => readSetting(key, fallback);
function useKept(key, initial) {
  const [value, setValue] = useState(initial);
  useEffect(() => writeSetting(key, value), [key, value]);
  return [value, setValue];
}

const MAP_KEY = 'earth.map';
const MAP_VERSION = 2; // (the saved Map settings' format)
const ACCESSIBILITY_KEY = 'earth.accessibility';
const XR_RESOLUTION_KEY = 'earth.xrResolution';
const STEREO_KEY = 'earth.stereo';
const VSYNC_KEY = 'earth.vsync';
const FOV_KEY = 'earth.fov';
const LOAD_LOW = 0.8; // Performance → Tile Loading: reddish under this share loaded (as Frame Rate, perf.js)…
const LOAD_LOW_MS = 1000; // ...for this long
const TILE_STATUS_KEY = 'earth.tileStatus';
const SCALE_KEY = 'earth.realScale'; // Display → Scale: 1:1 (true) or Variable
const CONTROLS_KEY = 'earth.controls'; // Controls → Gyro Turning, Gyro Sensitivity, and the camera's (eye/options.js)

/** Map settings: { imagery, worldImagery ({ world -> its map's id }, where not its usual one), terrain, buildings, locationMarkers, borders, clouds ('off', 'layered' or 'surface'), rain, auroras, magneticField, wind, temperatureSaturation, lighting (LIGHTINGS), nightLights, skyMap (SKY_MAPS' id), constellations, stars3d, galaxyModel, galaxies, quasars, redshift, cmb, solarMotion (SOLAR_MOTIONS' id), solarFeatures, minimap, detail, tileMemory }, as last left. */
function loadMap() {
  const saved = loadSetting(MAP_KEY, {});
  return {
    imagery: IMAGERY[saved.imagery] ? saved.imagery : 'esri',
    worldImagery: Object.fromEntries(Object.entries(saved.worldImagery ?? {}).filter(([world, map]) => WORLD_MAPS[world]?.[map])),
    terrain: saved.terrain !== false,
    buildings: saved.buildings !== false,
    locationMarkers: saved.locationMarkers !== false,
    version: MAP_VERSION,
    borders: saved.borders === true,
    clouds: CLOUD_MODES.includes(saved.clouds) ? saved.clouds : saved.clouds === true ? 'layered' : 'off', // (true: On, before the dropdown)
    rain: saved.rain === true,
    auroras: saved.auroras === true,
    magneticField: MAGNETIC.offered && saved.magneticField === true,
    wind: WIND_MODES.includes(saved.wind) ? saved.wind : 'off',
    temperatureSaturation: snapToSlider(TEMPERATURE_SATURATION, saved.temperatureSaturation),
    lighting: LIGHTINGS.includes(saved.lighting) ? saved.lighting : 'sun',
    nightLights: saved.nightLights === true,
    skyMap: SKY_MAPS[saved.skyMap] ? saved.skyMap : 'milkyWay',
    constellations: saved.constellations === true,
    stars3d: saved.stars3d !== false, // (on unless turned off: without it zooming out stops in Space, at the Sun)
    galaxyModel: saved.galaxyModel !== false,
    redshift: snapToSlider(REDSHIFT, saved.redshift),
    galaxies: saved.galaxies !== false,
    quasars: saved.quasars !== false,
    cosmicFlows: saved.cosmicFlows === true,
    cmb: snapToSlider(CMB, saved.cmb),
    cloudMotion: CLOUD_MOTIONS[saved.cloudMotion] ? saved.cloudMotion : 'off',
    solarMotion: SOLAR_MOTIONS[saved.solarMotion] ? saved.solarMotion : 'off',
    solarFeatures: saved.solarFeatures === true,
    minimap: saved.minimap === true,
    detail: snapToSlider(DETAIL, saved.detail),
    tileMemory: snapToSlider(TILE_MEMORY, saved.tileMemory ?? (isHeadsetBrowser() ? 350 : TILE_MEMORY.default)),
  };
}

/** Display → 3D Depth and 3D Convergence: { stereoDepth, stereoConvergence }. */
function loadStereo() {
  const saved = loadSetting(STEREO_KEY, {}) ?? {};
  return {
    stereoDepth: snapToSlider(STEREO_DEPTH, saved.stereoDepth),
    stereoConvergence: snapToSlider(STEREO_CONVERGENCE, saved.stereoConvergence),
  };
}

function loadAccessibility() {
  const saved = loadSetting(ACCESSIBILITY_KEY, {});
  return {
    volume: snapToSlider(VOLUME, saved.volume),
    vibration: snapToSlider(VIBRATION, saved.vibration),
    textSize: snapToSlider(TEXT_SIZE, saved.textSize),
    controllerGuide: saved.controllerGuide === true,
  };
}

/** Controls: { orbit ('user' | 'object'), gamepad, gyroTurning, gyroSensitivity, and CAMERA_DEFAULTS' }. */
function loadControls() {
  const saved = loadSetting(CONTROLS_KEY, {}) ?? {};
  const camera = { ...CAMERA_DEFAULTS, ...(typeof saved.camera === 'string' && { camera: saved.camera }) };
  for (const id of CAMERA_TOGGLES) camera[id] = saved[id] === true;
  for (const [id, spec] of Object.entries(CAMERA_SLIDERS)) camera[id] = snapToSlider(spec, saved[id]);
  return { orbit: saved.orbit === 'object' ? 'object' : 'user', gamepad: typeof saved.gamepad === 'string' ? saved.gamepad : AUTO, gyroTurning: saved.gyroTurning === true, gyroSensitivity: snapToSlider(GYRO_SENSITIVITY, saved.gyroSensitivity), ...camera };
}

/** Where you start, and at what scale: 1:1,000 (a city in a room, standing a giant over it). */
const START_SCALE = 1e-3;

function useViewerState() {
  const [background, setBackground] = useState('skybox');
  const [screenView, setScreenView] = useState('normal');
  const [phoneStereo, setPhoneStereo] = useState(true);
  const [handheld, setHandheld] = useState(false);
  const [keepXRPose, setKeepXRPose] = useState(false);
  const [menuOpen, setMenuOpen] = useState(true);
  // Options opening or closing, however it's done: the soft chime physics-sandbox-threejs pauses and goes on with
  const menuWasOpen = useRef(menuOpen);
  useEffect(() => {
    if (menuWasOpen.current === menuOpen) return;
    menuWasOpen.current = menuOpen;
    playPauseChime(menuOpen);
  }, [menuOpen]);
  const [groups, setGroups] = useState([]);
  const [dropdowns, setDropdowns] = useState([]);
  const [map, setMap] = useKept(MAP_KEY, loadMap());
  const [accessibility, setAccessibility] = useKept(ACCESSIBILITY_KEY, loadAccessibility());
  const [controls, setControls] = useKept(CONTROLS_KEY, loadControls());
  useEffect(() => setVibration(accessibility.vibration), [accessibility.vibration]);
  useEffect(() => setVolume(accessibility.volume), [accessibility.volume]);
  const [fov, setFov] = useKept(FOV_KEY, snapToSlider(FOV, loadSetting(FOV_KEY, FOV.default)));
  const [vsync, setVSync] = useKept(VSYNC_KEY, loadSetting(VSYNC_KEY, true) !== false);
  const [performanceOpen, setPerformanceOpen] = useState(false); // (closed each time the page starts)
  const [tileStatus, setTileStatus] = useKept(TILE_STATUS_KEY, loadSetting(TILE_STATUS_KEY, false) === true);
  const [xrResolution, setXRResolution] = useKept(XR_RESOLUTION_KEY, snapToSlider(XR_RESOLUTION, loadSetting(XR_RESOLUTION_KEY, null)));
  const [xrResolutionActive, setXRResolutionActive] = useState(null);
  const [stereo, setStereo] = useKept(STEREO_KEY, loadStereo()); // { stereoDepth, stereoConvergence }
  useEffect(() => setXRViewportScale(xrResolution, xrResolutionActive), [xrResolution, xrResolutionActive]);
  const [scale, setScale] = useState(START_SCALE);
  const [realScale, setRealScale] = useKept(SCALE_KEY, loadSetting(SCALE_KEY, false) === true);
  const [locating, setLocating] = useState(null); // 'network' | 'device' while finding where you are
  const [cacheCleared, setCacheCleared] = useState(false);
  // Text Size being dragged: only its label shows the new size, until it's let go
  const [textSizeDragged, setTextSizeDragged] = useState(null);
  const dragged = useRef(null);
  const dragTextSize = (v) => setTextSizeDragged((dragged.current = snapToSlider(TEXT_SIZE, v)));
  const commitTextSize = () => {
    const v = dragged.current;
    if (v == null) return;
    dragged.current = null;
    setTextSizeDragged(null);
    setAccessibility((a) => ({ ...a, textSize: v }));
  };
  useEffect(() => {
    if (textSizeDragged == null) return;
    window.addEventListener('pointerup', commitTextSize);
    window.addEventListener('pointercancel', commitTextSize);
    return () => {
      window.removeEventListener('pointerup', commitTextSize);
      window.removeEventListener('pointercancel', commitTextSize);
    };
  }, [textSizeDragged != null]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    document.documentElement.style.setProperty('--text-scale', String(accessibility.textSize));
    document.documentElement.toggleAttribute('data-large-text', accessibility.textSize > 1); // (styles.css: the header label on a phone)
    setLabelScale(accessibility.textSize); // (the names of places, stars…)
  }, [accessibility.textSize]);

  const actions = useMemo(
    () => ({
      toggleOrbit: () => setControls((c) => ({ ...c, orbit: c.orbit === 'object' ? 'user' : 'object' })),
      setGamepad: (gamepad) => setControls((c) => ({ ...c, gamepad })),
      toggleGyroTurning: () => setControls((c) => ({ ...c, gyroTurning: !c.gyroTurning })),
      setCamera: (change) => setControls((c) => ({ ...c, ...change })), // (Camera Tracking's settings: eye/options.js)
      setGyroSensitivity: (v) => setControls((c) => ({ ...c, gyroSensitivity: snapToSlider(GYRO_SENSITIVITY, v) })),
      setVibration: (v) => setAccessibility((a) => ({ ...a, vibration: snapToSlider(VIBRATION, v) })),
      setVolume: (v) => setAccessibility((a) => ({ ...a, volume: snapToSlider(VOLUME, v) })),
      setMap: (change) => setMap((m) => ({ ...m, ...change })),
      toggleLocationMarkers: () => setMap((m) => ({ ...m, locationMarkers: !m.locationMarkers })),
      toggleMinimap: () => setMap((m) => ({ ...m, minimap: !m.minimap })),
      setScale,
      toggleRealScale: () => setRealScale((v) => !v),
      setLocating,
      setCacheCleared,
      togglePerformance: () => setPerformanceOpen((v) => !v), // (Options, and what it has open, left as they are)
      toggleTileStatus: () => setTileStatus((v) => !v),
      setBackground,
      setScreenView,
      setPhoneStereo,
      setHandheld,
      toggleMenu: () => {
        setMenuOpen((v) => !v);
        setGroups([]);
        setDropdowns([]);
      },
      // one group open at a time, and one dropdown in each: opening one closes the others beside it
      // (`items`: the panel's, to find them); a group closed takes its open dropdowns with it
      toggleGroup: (id, items) => {
        const groups = items.filter((item) => item.group);
        setGroups(toggleAlone(id, groups.map((g) => g.id)));
        const hidden = settingItems(groups.filter((g) => g.id !== id)).map((item) => item.id);
        setDropdowns((list) => list.filter((x) => !hidden.includes(x)));
      },
      toggleDropdown: (id, items) => {
        const home = items.find((item) => item.group && settingItems([item]).some((s) => s.id === id));
        const siblings = settingItems(home ? [home] : items.filter((item) => !item.group)).filter((item) => item.dropdown).map((item) => item.id);
        setDropdowns(toggleAlone(id, siblings));
      },
      closeDropdown: (id) => setDropdowns((list) => list.filter((x) => x !== id)),
      dragTextSize,
      commitTextSize,
      toggleControllerGuide: () => setAccessibility((a) => ({ ...a, controllerGuide: !a.controllerGuide })),
      setXRResolution: (v) => setXRResolution(snapToSlider(XR_RESOLUTION, v)),
      setFov: (v) => setFov(snapToSlider(FOV, v)),
      toggleVSync: () => setVSync((v) => !v),
      setStereoDepth: (v) => setStereo((s) => ({ ...s, stereoDepth: snapToSlider(STEREO_DEPTH, v) })),
      setStereoConvergence: (v) => setStereo((s) => ({ ...s, stereoConvergence: snapToSlider(STEREO_CONVERGENCE, v) })),
      setXRResolutionActive,
      setKeepXRPose,
    }),
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const state = {
    ...map,
    performanceOpen,
    tileStatus,
    scale,
    realScale,
    locating,
    cacheCleared,
    background,
    passthrough: background === 'passthrough',
    screenView,
    stereo: phoneStereo,
    handheld,
    menuOpen,
    groups,
    dropdowns,
    ...accessibility,
    ...controls,
    ...stereo,
    textSizeDragged,
    vsync,
    fov,
    xrResolution,
    xrResolutionActive,
    keepXRPose,
  };
  return [state, actions];
}

function useKeyboard(actions) {
  useEffect(() => {
    // (each with the menu tick, as its button)
    const ticked = (action) => () => {
      playTick();
      action();
    };
    const keymap = { Enter: actions.toggleMenu, NumpadEnter: actions.toggleMenu, Escape: actions.toggleMenu };
    const altKeys = { KeyL: ticked(actions.toggleLocationMarkers), KeyM: ticked(actions.toggleMinimap), KeyT: ticked(actions.toggleTileStatus) }; // (with Alt held)
    const onKey = (e) => {
      if (e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.target.closest?.('input, select, textarea')) return;
      const action = (e.altKey ? altKeys : keymap)[e.code];
      if (!action) return;
      e.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions]);
}

// The windowed panels with the keys that move you (the sticks' stand-ins),
// while the mouse is over a panel: they work the panel instead of the world,
// as a stick does in XR while its controller points at one. W / S or up /
// down step through its buttons, settings and choices, starting at the one
// under the mouse; A / D or left / right set a slider; Enter or Space presses
// the one lit; Backspace goes up a level (closes its group or dropdown). Up from the
// first goes round to the last, down from the last to the first.
const MENU_KEYS = {
  KeyW: 'up',
  ArrowUp: 'up',
  KeyS: 'down',
  ArrowDown: 'down',
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Enter: 'press',
  NumpadEnter: 'press',
  Space: 'press',
  Backspace: 'back',
};
const MENU_CONTROLS = '.hud button.collapse, .hud button.menu-btn, .hud .menu-option, .hud .menu-remove, .hud input[type="range"], .hud input[type="search"], .hud button.search-mic, .hud .menu-well a';

/** The keys that move you work the panel under the mouse instead (see above); `selectRef`: ref to onSelect. */
function useMenuKeys(selectRef) {
  useEffect(() => {
    let stack = null; // the panels under the mouse (in 3D: SBS, one eye's copy)
    let hovered = null; // the control under the mouse, as last seen
    let started = null; // ...when the keys last took over from it
    let sliding = null; // a slider being set with the keys: its id
    const controlOf = (el) => {
      const c = el?.closest?.('button, label.menu-slider');
      return c?.matches('label') ? c.querySelector('input') : c;
    };
    // (the gamepad's: no mouse over a panel, so the first panel stack's, the left eye's in 3D: SBS)
    const controls = () => [...(stack ?? document.querySelector('.hud-stack') ?? document).querySelectorAll(MENU_CONTROLS)].filter((c) => !c.disabled && !c.closest('.menu-sizer'));
    const onMove = (e) => {
      const over = Boolean(e.target.closest?.('.hud:not([data-panel="performance"], .cam-panel)')); // (Performance takes no focus: the keys go on moving you; the Camera Tracking panel has keys of its own)
      menuPointer.over = over;
      if (over) stack = e.target.closest('.hud-stack');
      hovered = over ? controlOf(e.target) : null;
    };
    const onLeave = () => {
      menuPointer.over = false;
      hovered = null;
    };
    const onKey = (e) => {
      const action = MENU_KEYS[e.code];
      if (!action || cameraPanel.open || !menuPointer.over || padHoldsArrow(e.code)) return; // (an arrow a key mapper sent for the D-pad: the pad steps already)
      // typing in the search field: the keys are its (W and S letters too), but the arrows up and down still move through the panel
      if (e.target.matches?.('input[type="search"]') && e.code !== 'ArrowUp' && e.code !== 'ArrowDown') return;
      if (e.type === 'keyup') return void act(action, { release: true });
      e.preventDefault(); // (no scrolling, no native presses or slider steps, and the world doesn't move: see DesktopControls)
      act(action, { repeat: e.repeat });
    };
    /** Where each control's drawn (menu.js stepCell): its row, counted down the panel, and its left edge. */
    const cellsOf = (list) => {
      let row = -1;
      let middle = -Infinity;
      return list.map((c) => {
        const r = (c.closest('label.menu-slider') ?? c).getBoundingClientRect();
        const y = r.top + r.height / 2;
        if (Math.abs(y - middle) > r.height / 2) row++;
        middle = y;
        return { row, x: r.left };
      });
    };
    /** Lights `next`, a tick for it. */
    const light = (next) => {
      next.focus({ focusVisible: true });
      next.scrollIntoView({ block: 'nearest' });
      playTick();
    };
    /** A step through the panel: 'up' | 'down' | 'left' | 'right' | 'press' | 'back' (`release`: let go; `repeat`: held). The keys' and the gamepad's (see menuNav). 'back' returns true if it went back a level (false: already at the top). */
    const act = (action, { repeat = false, release = false } = {}) => {
      if (release) {
        if (sliding && (action === 'left' || action === 'right')) {
          selectRef.current?.(slideEndId(sliding));
          sliding = null;
        }
        return;
      }
      const list = controls();
      if (!list.length) return;
      let at = list.indexOf(document.activeElement);
      // the mouse has moved onto another control since: the keys go on from there
      if (hovered && hovered !== started && list.includes(hovered)) {
        const litAlready = hovered === document.activeElement; // (then this step's already on from it)
        at = list.indexOf(hovered);
        started = hovered;
        if (!litAlready && (action === 'up' || action === 'down')) {
          hovered.focus({ focusVisible: true });
          playTick();
          return;
        }
      }
      if (at < 0) {
        // nothing lit yet, nor under the mouse: up / down light the first
        if (action === 'up' || action === 'down') {
          list[0].focus({ focusVisible: true });
          playTick();
        }
        return;
      }
      const control = list[at];
      if (action === 'up' || action === 'down') {
        const next = list[stepCell(cellsOf(list), at, action)];
        if (next !== control) light(next);
      } else if (action === 'left' || action === 'right') {
        if (control.type !== 'range') {
          // (choices two to a row, and buttons side by side: across)
          const next = list[stepCell(cellsOf(list), at, action)];
          if (next !== control) light(next);
          return;
        }
        control.focus({ focusVisible: true });
        const step = Number(control.step) || 1;
        const value = Math.min(Number(control.max), Math.max(Number(control.min), +(Number(control.value) + (action === 'left' ? -step : step)).toFixed(4)));
        if (value === Number(control.value)) return;
        sliding = control.dataset.id;
        selectRef.current?.(slideId(sliding, value));
      } else if (action === 'press') {
        if (repeat || control.type === 'range') return;
        control.focus({ focusVisible: true });
        control.click();
      } else if (action === 'back') {
        const parent = control.closest('.menu-group, .menu-options')?.previousElementSibling;
        if (!parent?.matches('button')) return false;
        parent.click();
        parent.focus({ focusVisible: true });
        return true;
      }
    };
    menuNav.act = act;
    menuNav.select = (id) => {
      started = hovered; // (Options opened by the pad: on from its button, not from wherever the mouse was left)
      selectRef.current?.(id);
    };
    window.addEventListener('pointermove', onMove, true);
    document.documentElement.addEventListener('pointerleave', onLeave);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      menuPointer.over = false;
      menuNav.act = null;
      menuNav.select = null;
    };
  }, [selectRef]);
}

function useXRSupport() {
  const vr = useXRSessionModeSupported('immersive-vr');
  const ar = useXRSessionModeSupported('immersive-ar');
  return { vr, ar, checked: vr !== undefined || ar !== undefined };
}

const getSessionActive = () => store.getState().session != null;
const getSessionMode = () => store.getState().mode ?? null;
const getDomOverlay = () => store.getState().session?.domOverlayState != null;

const describe = (e) => `${e?.name ?? 'Error'}${e?.message ? ` - ${e.message}` : ''}`;

/** "Name: Value": the name on the left, the value against the right edge; `toggle`: an On or Off as a switch (toggle.js). */
function Label({ text, toggle }) {
  const { name, value } = splitLabel(text);
  return (
    <span className="label">
      <span className="name">{value ? `${name}:` : name}</span>
      {value && (
        <span className="value" data-switch={toggle ? switchState(value) : undefined}>
          {value}
        </span>
      )}
    </span>
  );
}

function MenuButtons({ items, labels, sliderNames = [], halves = [], onSelect }) {
  return (
    <div className="menu-items">
      <MenuList items={items} onSelect={onSelect} />
      {/* invisible, zero-height copies of every possible label and dropdown
          choice, indented like the settings in a group: they set the panel's width */}
      <div className="menu-sizer menu-group" aria-hidden="true">
        {labels.map((label) =>
          sliderNames.includes(splitLabel(label).name) ? (
            <div key={label} className="menu-btn menu-slider">
              <Icon name="layers" />
              <Label text={label} toggle />
              <input type="range" tabIndex={-1} />
            </div>
          ) : (
            <div key={label} className="menu-btn">
              <Icon name="layers" />
              <Label text={label} toggle />
              <Icon name="dropdown" />
            </div>
          ),
        )}
        {/* (two side by side: Location's My Location and IP Location) */}
        {halves.map((label) => (
          <div key={`half:${label}`} className="menu-row">
            {[0, 1].map((i) => (
              <div key={i} className="menu-btn">
                <Icon name="layers" />
                <Label text={label} toggle />
              </div>
            ))}
          </div>
        ))}
        <div className="menu-options">
          {settingItems(items).flatMap((item) =>
            (item.dropdown?.wide ? [] : item.dropdown?.options ?? []).map((option) => ( // (a wide dropdown's, the places found, are cut to the panel)
              <div key={option.id} className="menu-option">
                {option.icon && <Icon name={option.icon} />}
                <span className="option-label">{option.label}</span>
                <Icon name="check" />
              </div>
            )),
          )}
        </div>
      </div>
    </div>
  );
}

/** Buttons, each followed when open by its group's settings or its dropdown's choices. */
function MenuList({ items, onSelect }) {
  return items.map((item) => {
    const open = (item.group ?? item.dropdown)?.open;
    if (item.row) {
      // settings side by side, sharing the row
      return (
        <div key={item.id} className="menu-row">
          <MenuList items={item.row} onSelect={onSelect} />
        </div>
      );
    }
    if (item.well) {
      // read-only: names dimmed, values beside them
      return (
        <div key={item.id} className={`menu-well${item.selectable ? ' selectable' : ''}`}>
          {item.well.map(([name, value, more]) => {
            // (the third: how many lines it takes in XR, or { meter: a bar, 0 to 1, warn: reddish, title })
            const { meter, warn, title } = typeof more === 'object' ? more : {};
            return (
              <Fragment key={name}>
                <span className="well-name" title={title}>
                  {name}
                </span>
                <span className={`well-value${meter != null ? ' metered' : ''}${warn ? ' warn' : ''}`} title={title}>
                  {item.links?.[name] ? (
                    <a href={item.links[name]} target="_blank" rel="noreferrer">
                      {value}
                    </a>
                  ) : (
                    value
                  )}
                  {meter != null && (
                    <span className="menu-meter" aria-hidden="true">
                      <span style={{ width: `${Math.round(meter * 1000) / 10}%` }} />
                    </span>
                  )}
                </span>
              </Fragment>
            );
          })}
        </div>
      );
    }
    if (item.search) {
      const open = item.dropdown?.open;
      const status = splitLabel(item.label).value;
      return (
        <Fragment key={item.id}>
          <label className="menu-btn menu-search" title={item.title}>
            <Icon name={item.icon} />
            <input
              type="search"
              value={item.search.text}
              placeholder={item.search.placeholder}
              aria-label={item.search.placeholder}
              enterKeyHint="search"
              onChange={(e) => onSelect(searchTextId(e.target.value))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onSelect(SEARCH_SUBMIT);
              }}
            />
            {SEARCH_STATUSES.includes(status) ? <span className="value">{status}</span> : null}
            {item.search.voice && (
              <button
                type="button"
                className={`search-mic${item.search.voice.listening ? ' listening' : ''}`}
                title={item.search.voice.listening ? 'Stop listening' : 'Say a place to search for it'}
                aria-label={item.search.voice.listening ? 'Stop listening' : 'Search by voice'}
                aria-pressed={item.search.voice.listening}
                onClick={(e) => {
                  e.preventDefault(); // (not the field's: the label would focus it)
                  onSelect(SEARCH_VOICE);
                }}
              >
                <Icon name="microphone" />
              </button>
            )}
          </label>
          {open && (
            <div className="menu-options wide" role="listbox">
              {item.dropdown.options.map((option) => (
                <button key={option.id} className="menu-option" data-id={option.id} role="option" title={option.label} onClick={() => onSelect(option.id)}>
                  {option.icon && <Icon name={option.icon} />}
                  <span className="option-label">{option.label}</span>
                </button>
              ))}
            </div>
          )}
        </Fragment>
      );
    }
    if (item.slider) {
      const { min, max, step, value } = item.slider;
      return (
        <label key={item.id} className={`menu-btn menu-slider${item.disabled ? ' disabled' : ''}`} title={item.title}>
          <Icon name={item.icon} />
          <Label text={item.label} />
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            disabled={item.disabled}
            aria-label={splitLabel(item.label).name}
            data-id={item.id}
            onChange={(e) => onSelect(slideId(item.id, Number(e.target.value)))}
            onPointerUp={() => onSelect(slideEndId(item.id))}
            onKeyUp={() => onSelect(slideEndId(item.id))}
          />
        </label>
      );
    }
    return (
      <Fragment key={item.id}>
        <button
          className="menu-btn"
          data-id={item.id}
          disabled={item.disabled}
          title={item.title}
          aria-expanded={item.group || item.dropdown ? open : undefined}
          {...toggleProps(item)}
          onClick={() => onSelect(item.id)}
        >
          <Icon name={item.icon} />
          <Label text={item.label} toggle={isToggle(item)} />
          {(item.group || item.dropdown) && <Icon name={open ? 'dropdownOpen' : 'dropdown'} />}
          {item.more && <Icon name="more" />}
        </button>
        {item.group?.open && (
          <div className="menu-group">
            <MenuList items={item.group.items} onSelect={onSelect} />
            {/* Controls: a drawing of what the input last touched does (controlsGuide.js) */}
            {item.group.guide && <div className="controls-guide" dangerouslySetInnerHTML={{ __html: item.group.guide.svg }} />}
          </div>
        )}
        {item.dropdown?.open && (
          <div className={`menu-options${item.dropdown.wide ? ' wide' : ''}`} role="listbox">
            {item.dropdown.options.map((option) => {
              const button = (
                <button
                  key={option.id}
                  className={`menu-option${option.selected ? ' selected' : ''}`}
                  data-id={option.id}
                  role="option"
                  aria-selected={option.selected}
                  disabled={option.disabled}
                  title={option.title}
                  onClick={() => onSelect(option.id)}
                >
                  {option.icon && <Icon name={option.icon} />}
                  <span className="option-label">{option.label}</span>
                  {option.selected && <Icon name="check" />}
                </button>
              );
              if (!option.remove) return button;
              // a saved location: an X at its right end deletes it
              return (
                <div key={option.id} className="menu-choice">
                  {button}
                  <button
                    className="menu-remove"
                    title={option.remove.title}
                    aria-label={option.remove.title}
                    onClick={(e) => {
                      // (the last in the list, stepped to by the keys: the focus to the one above it, or the group's button, not lost with it)
                      const row = e.currentTarget.parentElement;
                      if (!row.nextElementSibling) (row.previousElementSibling?.querySelector('.menu-remove') ?? row.closest('.menu-group')?.previousElementSibling)?.focus({ focusVisible: e.currentTarget.matches(':focus-visible') });
                      onSelect(option.remove.id);
                    }}
                  >
                    <Icon name="remove" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Fragment>
    );
  });
}

/** Calls `onOutside` for a click or tap (not a drag) outside `ref`'s element while `active`. */
function useClickOutside(ref, active, onOutside) {
  const latest = useRef(onOutside);
  latest.current = onOutside;
  useEffect(() => {
    if (!active) return;
    let down = null;
    const onDown = (e) => {
      down = ref.current?.contains(e.target) || e.target.closest?.('.hud-stack') ? null : { x: e.clientX, y: e.clientY };
    };
    const onUp = (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) latest.current();
      down = null;
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointerup', onUp, true);
    };
  }, [ref, active]);
}

/** Page elements shown over a phone's AR session, in the store's DOM overlay. */
function XROverlay({ children }) {
  const wrapper = useRef(null);
  useEffect(() => {
    const el = wrapper.current;
    const keep = (e) => e.preventDefault();
    el?.addEventListener('beforexrselect', keep);
    return () => el?.removeEventListener('beforexrselect', keep);
  }, []);
  const root = store.getState().domOverlayRoot;
  return root ? createPortal(<div ref={wrapper}>{children}</div>, root) : null;
}

/**
 * The windowed panels, stacked in the top-left corner (in 3D: SBS a copy for
 * each eye). A click outside them closes Options.
 */
/**
 * 3D: SBS draws each panel twice, a copy for each eye: scrolling either
 * copy's body (wheel, drag, keys) scrolls the other's to match, so both
 * eyes see the same. `ref`: the element round both copies (.sbs-eyes).
 */
function useMirroredScroll(ref, active) {
  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    let mirroring = false;
    const onScroll = (e) => {
      const el = e.target;
      if (mirroring || !(el instanceof Element) || !el.classList.contains('hud-body')) return;
      const eye = el.closest('.sbs-eye');
      const index = [...eye.querySelectorAll('.hud-body')].indexOf(el);
      mirroring = true;
      for (const other of root.querySelectorAll('.sbs-eye')) {
        if (other === eye) continue;
        const body = other.querySelectorAll('.hud-body')[index];
        if (body) body.scrollTop = el.scrollTop;
      }
      requestAnimationFrame(() => (mirroring = false));
    };
    // (scroll events don't bubble: caught on the way down)
    root.addEventListener('scroll', onScroll, true);
    return () => root.removeEventListener('scroll', onScroll, true);
  }, [ref, active]);
}

const FIELDS = 'button, input, .menu-btn';
/**
 * ...and what's lit in one eye's copy (pointed at, or stepped to by the keys or the gamepad) is lit in the
 * other's: `data-twin`, `hover` and / or `lit` (styles.css). Looked at each frame, as the panels are drawn anew.
 */
function useMirroredLight(ref, active) {
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const look = () => {
      frame = requestAnimationFrame(look);
      const eyes = [...(ref.current?.querySelectorAll('.sbs-eye') ?? [])].map((eye) => [...eye.querySelectorAll(FIELDS)]);
      if (eyes.length !== 2) return;
      eyes.forEach((fields, k) => {
        fields.forEach((field, i) => {
          const twin = eyes[1 - k][i];
          const light = twin ? [twin.matches(':hover') && 'hover', twin.matches(':focus-visible, [data-lit]:focus') && 'lit'].filter(Boolean).join(' ') : '';
          if (light === (field.dataset.twin ?? '')) return;
          if (light) field.dataset.twin = light;
          else delete field.dataset.twin;
        });
      });
    };
    look();
    return () => cancelAnimationFrame(frame); // (out of 3D: SBS, both copies go)
  }, [ref, active]);
}

/**
 * The Header Label (headerLabel.js), at the top in the middle: the mode icons (the View Mode, Orbit: User / Object, the input last touched,
 * Gyro Turning while it's on), then `world`, the one you're at, its `scale` (menu.js headerScale: a button, back to real size), and `text`: the Coordinate beneath you (Location's well's). Orbit's icon flips while
 * Shift's held with the mouse and keyboard (Shift + right-drag: the other orbit mode). One in each eye in 3D: SBS (`sbs`).
 */
function HeaderLabel({ world, scale, onSelect, text, view, orbit, input, gyro, headTurning, headTracking, ape, sbs }) {
  const octopus = useSyncExternalStore(onVoid, () => theVoid.open);
  // (drawn again as Shift goes down or up: shownOrbit reads it)
  const [, redraw] = useState(0);
  useEffect(() => {
    const onKey = (e) => e.key === 'Shift' && redraw((n) => n + 1);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onKey);
    };
  }, []);
  const label = (
    <div className="header-label">
      <span className="header-icons">
        {[...headerIcons({ view: VIEW_ICONS[view], orbit: shownOrbit(orbit), input, gyro, headTurning, headTracking }), ...(ape ? ['ape'] : []), ...(octopus ? ['octopus'] : [])].map((name) => (
          <Icon key={name} name={name} />
        ))}
      </span>
      <span className="header-world">{world}</span>
      <span className="header-scale">
        {/* (not taking the keys' focus from the world or the menu) */}
        <button onMouseDown={(e) => e.preventDefault()} onClick={() => onSelect(scale.id)} title={scale.title} tabIndex={-1}>
          {scale.label}
        </button>
      </span>
      {text && <span className="header-text">{text}</span>}
    </div>
  );
  if (!sbs) return label;
  // 3D: SBS: one in each eye, at the top of its half
  return (
    <div className={`sbs-eyes labels ${sbs}`}>
      {[0, 1].map((eye) => (
        <div key={eye} className="sbs-eye" aria-hidden={eye === 1 || undefined}>
          {label}
        </div>
      ))}
    </div>
  );
}

/** A panel's size as dragged ({ width, height }, null: to fit), remembered. */
function usePanelSize(id) {
  const key = `earth.hudSize.${id}`;
  const [size, setSize] = useState(() => {
    try {
      const s = JSON.parse(localStorage.getItem(key));
      return Number.isFinite(s?.width) && Number.isFinite(s?.height) ? s : null;
    } catch {
      return null;
    }
  });
  const set = (s) => {
    setSize(s);
    try {
      if (s) localStorage.setItem(key, JSON.stringify(s));
      else localStorage.removeItem(key);
    } catch {
      // (storage full or blocked: kept till reload)
    }
  };
  return [size, set];
}

function Hud({ panels, onSelect, error, sbs, resizable }) {
  const panel = useRef(null);
  const [size, setSize] = usePanelSize('options');
  const [perfSize, setPerfSize] = usePanelSize('performance');
  useClickOutside(panel, panels[0].open, () => onSelect(MENU_TOGGLE));
  useMirroredScroll(panel, sbs);
  useMirroredLight(panel, sbs);
  useKeepPlace(panel, panels[0].open, MENU_CONTROLS);
  // Options opened, or open as the page starts: its button (top left) lit, the keys and the gamepad stepping on from it
  // (threejs-ui; the button's drawn anew as the panel opens, so the focus it had is gone). In 3D: SBS, the left eye's copy.
  // Lit by data-lit too, until it loses the focus: opened by a click, the browser doesn't count the focus as visible.
  const wasOpen = useRef(false);
  useEffect(() => {
    const button = panels[0].open && !wasOpen.current ? panel.current?.querySelector('button.collapse') : null;
    if (button) {
      button.focus({ focusVisible: true });
      button.dataset.lit = '';
      button.addEventListener('blur', () => delete button.dataset.lit, { once: true });
    }
    wasOpen.current = panels[0].open;
  }, [panels[0].open]);
  const panelProps = { panels, onSelect, error, size: resizable ? size : null, onResize: resizable ? setSize : null, others: resizable ? { performance: { size: perfSize, onResize: setPerfSize } } : {} };
  if (!sbs) return <HudPanel {...panelProps} panelRef={panel} />;
  return (
    <div className={`sbs-eyes panels ${sbs}`} ref={panel}>
      {[0, 1].map((eye) => (
        <div key={eye} className="sbs-eye" aria-hidden={eye === 1 || undefined}>
          <HudPanel {...panelProps} stretch={sbs === 'half' ? 2 : 1} />
        </div>
      ))}
    </div>
  );
}

const HUD_MIN_WIDTH = 200;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const HUD_MIN_HEIGHT = 120;

function ResizeHandle({ stretch = 1, onResize }) {
  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const hud = handle.closest('.hud');
    const start = { x: e.clientX, y: e.clientY, width: hud.offsetWidth, height: hud.offsetHeight };
    handle.setPointerCapture(e.pointerId);
    const onMove = (m) =>
      onResize({
        width: clamp(start.width + (m.clientX - start.x) * stretch, HUD_MIN_WIDTH, window.innerWidth - 24),
        height: clamp(start.height + m.clientY - start.y, HUD_MIN_HEIGHT, window.innerHeight - 24),
      });
    const onEnd = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onEnd);
      handle.removeEventListener('pointercancel', onEnd);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onEnd);
    handle.addEventListener('pointercancel', onEnd);
  };
  return <div className="hud-resize" onPointerDown={onPointerDown} onDoubleClick={() => onResize(null)} title="Resize (double-click to fit)" />;
}

function HudPanel({ others = {}, panelRef, panels, onSelect, error, size, onResize, stretch }) {
  return (
    <div className="hud-stack" ref={panelRef}>
      {panels.map((panel, i) => (
        <Panel key={panel.id} panel={panel} onSelect={onSelect} error={panel.id === 'performance' ? error : null} size={i === 0 ? size : others[panel.id]?.size} onResize={i === 0 ? onResize : others[panel.id]?.onResize} stretch={stretch} />
      ))}
    </div>
  );
}

function Panel({ panel, onSelect, error, size, onResize, stretch }) {
  const { toggle, open } = panel;
  // (a press in Performance leaves the controls' focus where it is)
  const aside = { 'data-panel': panel.id, onMouseDown: panel.id === 'performance' ? (e) => e.preventDefault() : undefined };
  const button = (
    <button className="collapse" onClick={() => onSelect(toggle.id)} aria-label={toggle.label} aria-expanded={panel.items.length ? open : undefined} title={toggle.label}>
      <Icon name={toggle.icon} />
    </button>
  );
  if (!open) {
    return (
      <aside className="hud collapsed" {...aside}>
        <header>{button}</header>
      </aside>
    );
  }
  const status = (Array.isArray(panel.status) ? panel.status : [panel.status]).filter(Boolean);
  return (
    <aside className="hud" {...aside} style={size ? { '--hud-width': `${size.width}px`, '--hud-height': `${size.height}px` } : undefined}>
      <header>
        {button}
        <h1>{panel.title}</h1>
      </header>
      <div className="hud-body">
        {status.map((line) => (
          <p key={line} className="stats">
            {line}
          </p>
        ))}
        <MenuButtons items={panel.items} labels={panel.labels} sliderNames={panel.sliderNames} halves={panel.halves} onSelect={onSelect} />
        {error && (
          <p className="note error" role="alert">
            {error}
          </p>
        )}
      </div>
      {onResize && <ResizeHandle stretch={stretch} onResize={onResize} />}
    </aside>
  );
}

/** How many times nearer the stars you are than from the Sky's middle: "4.0×", "250×". */
const magnification = (n) => `${n >= 9.95 ? Math.round(n) : n.toFixed(1)}×`;

/** "4.2 LY from Sun", "2.7 × 10⁴ LY from Sun". */
const fromTheSun = (ly) => `${lightYears(ly)} from Sun`;

/** "3.2 km above the ground", "450 m...", "1.7 m...": the viewer's height over the ground, in real metres. */
function heightLabel(clearance, scale) {
  const m = clearance / scale;
  if (!Number.isFinite(m)) return '';
  if (m >= 1.5e10) return `${(m / 1.495978707e11).toFixed(m >= 1.5e12 ? 0 : 1)} AU`;
  if (m >= 1e6) return `${Math.round(m / 1000).toLocaleString('en-US')} km`;
  if (m >= 1000) return `${(m / 1000).toFixed(m >= 1e4 ? 0 : 1)} km`;
  return `${m >= 10 ? Math.round(m) : m.toFixed(1)} m`;
}

/** Frames a second, measured over the last second. */
// the browser's speech recognition, where it has one (not Firefox's, nor a headset's browser)
const SpeechRecognizer = typeof window !== 'undefined' ? (window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null) : null;

export default function App() {
  const [viewerState, actions] = useViewerState();
  const [theme, setTheme] = useTheme('earth'); // Options → Display → Theme
  const perf = useSyncExternalStore(subscribePerf, getPerf);
  useKeyboard(actions);
  const selectRef = useRef(null);
  useMenuKeys(selectRef);
  useEffect(initSound, []);
  const pose = useMemo(() => new EarthPose(), []);
  const globeRef = useRef(null);
  if (import.meta.env.DEV) window.__pose = pose;

  const support = useXRSupport();
  const phone = useMemo(isPhone, []);
  const headset = useMemo(isHeadsetBrowser, []);
  const sessionActive = useSyncExternalStore(store.subscribe, getSessionActive);
  const input = useSyncExternalStore(subscribeLastInput, getLastInput); // (the input last touched: Options → Controls shows it)
  // Controls → Gyro Turning: the pad picked before is found again by itself; Gyro Controller picks one (gyro.js)
  const gyro = useSyncExternalStore(subscribeGyro, gyroName);
  const [gyroStatus, setGyroStatus] = useState(null);
  useEffect(() => {
    restoreGyro();
  }, []);
  const sessionMode = useSyncExternalStore(store.subscribe, getSessionMode);
  const domOverlay = useSyncExternalStore(store.subscribe, getDomOverlay);
  const inXR = sessionActive || viewerState.handheld;
  const xrSupported = Boolean(support.vr || support.ar);
  const views = useMemo(() => availableViews({ phone, headset, xrSupported }), [phone, headset, xrSupported]);
  const view = inXR ? (phone ? (viewerState.stereo ? 'phoneViewer' : 'phoneAR') : 'hmd') : viewerState.screenView;
  const state = { ...viewerState, theme, view };
  const passthroughAvailable = Boolean(support.ar) || phone;
  const menuOverlay = phone && inXR && !viewerState.stereo && (viewerState.handheld || domOverlay);
  const [error, setError] = useState(takeLastError);
  const [contextLost, setContextLost] = useState(false);
  const [where, setWhere] = useState(null); // { lat, lon, scale, clearance, stats } (see Earth.jsx)
  const [place, setPlace] = useState(null); // the place found at the start, by name
  const start = useRef(null); // where you started (IP Location goes back there)
  // when the imagery under you is from (Esri's photos: asked for the place and zoom shown; others: fixed)
  const [dataDate, setDataDate] = useState(null);
  const imageryRef = useRef(state.imagery);
  imageryRef.current = state.imagery;
  useEffect(() => {
    let asked = '';
    const look = () => {
      if (pose.body.id !== 'earth') return; // (the other worlds' imagery has no dates to ask)
      const { lat: la, lon: lo } = pose.beneath;
      const zoom = globeRef.current?.zoomAt(la, lo);
      if (zoom == null) return;
      const imagery = imageryRef.current;
      const lat = la / DEG;
      const lon = lo / DEG;
      const key = `${imagery}/${zoom}/${lat.toFixed(2)}/${lon.toFixed(2)}`;
      if (key === asked) return;
      asked = key;
      imageryDate(imagery, lat, lon, zoom).then((date) => {
        if (asked === key) setDataDate(date);
      });
    };
    const timer = setInterval(look, 1500);
    return () => clearInterval(timer);
  }, [pose]);
  useEffect(() => setDataDate(null), [state.imagery]);

  /**
   * To (lat, lon) in degrees, at `scale` (or as you are), facing `heading`
   * (rad; north), standing on the ground. At Scale 1:1 the world stays at real
   * size and you're raised to the height `scale` would have shown you from.
   */
  const goTo = (lat, lon, scale = pose.scale, heading = 0, body = EARTH) => {
    pose.flight = null;
    pose.body = body; // (places are the Earth's; a reload at another world comes back there)
    const h = Math.max(0, pose.head.y) / scale; // (m: how high your eyes would seem)
    pose.scale = pose.realScale ? 1 : scale;
    // (the place beneath the head: in XR you may have walked off the origin)
    pose.setLocation(lat * DEG, lon * DEG, heading, pose.anchor.set(pose.head.x, 0, pose.head.z), globeRef.current?.ground(pose).heightAt(lat * DEG, lon * DEG) ?? 0);
    if (pose.realScale) pose.liftTo(h);
    actions.setScale(pose.scale);
  };
  // Display → Scale: 1:1 keeps the world at real size, the view as it was (you're raised to the height you seemed to be at)
  const scaleModeSeen = useRef(false);
  useEffect(() => {
    if (!scaleModeSeen.current) return void (scaleModeSeen.current = true); // (the start: see below)
    if (pose.realScale === state.realScale) return;
    pose.realScale = state.realScale;
    if (pose.body === SKY) return; // (it has no size)
    if (!state.realScale || Math.abs(pose.scale - 1) < 1e-9) return;
    const h = pose.clearance / pose.scale;
    pose.flight = null;
    pose.scale = 1;
    pose.setLocation(pose.beneath.lat, pose.beneath.lon, pose.heading, pose.anchor.set(pose.head.x, 0, pose.head.z), globeRef.current?.ground(pose).heightAt(pose.beneath.lat, pose.beneath.lon) ?? 0);
    pose.liftTo(h);
    actions.setScale(1);
  }, [state.realScale]); // eslint-disable-line react-hooks/exhaustive-deps

  // the start: where you last were (a reload keeps your place); the first time, roughly where you
  // are (from your network address); else the whole globe. (Location → IP Location looks
  // you up then, if it wasn't done at the start: see goBack.)
  useEffect(() => {
    let gone = false;
    const last = lastView();
    pose.realScale = state.realScale;
    // (at 1:1, as high as you were: the scale that would have shown you from there)
    if (last?.body === 'sky') pose.lookAtSky(last.lat * DEG, last.lon * DEG, last.heading * DEG, last.height);
    if (last?.body === 'sky' && last.away) pose.goOut(last.away, last.focus);
    else if (last) {
      goTo(last.lat, last.lon, state.realScale && last.height > 0 ? pose.head.y / last.height : last.scale, last.heading * DEG, BODIES[last.body] ?? EARTH);
      if (Number.isFinite(last.pitch)) pose.pitch = angleDiff(last.pitch * DEG, 0); // (the window's tilt)
    } else {
      goTo(20, 0, 2e-7); // (the whole globe while you're found)
      actions.setLocating('network');
      approximateLocation().then((found) => {
        if (gone) return;
        actions.setLocating(null);
        if (found) {
          start.current = found;
          setPlace(found.place || null);
          goTo(found.lat, found.lon, START_SCALE);
        } else setError("Couldn't find your location: showing the whole globe. Location → My Location asks the device instead.");
      });
    }
    // where you are, kept for next time (and if no location's found then)
    const keep = () => keepView(pose.toJSON());
    const timer = setInterval(keep, 5000);
    window.addEventListener('pagehide', keep);
    return () => {
      gone = true;
      clearInterval(timer);
      window.removeEventListener('pagehide', keep);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const findMe = () => {
    actions.setLocating('device');
    preciseLocation().then((found) => {
      actions.setLocating(null);
      if (found) {
        setError(null);
        // (at least as near as the start; at 1:1, the scale your height would seem to be)
        flyTo(found.lat, found.lon, Math.max(pose.realScale ? Math.max(0.1, pose.head.y) / Math.max(1, pose.clearance) : pose.scale, START_SCALE));
      } else setError("Couldn't get this device's location (permission refused, or none to be had).");
    });
  };
  const goBack = () => {
    if (start.current) flyTo(start.current.lat, start.current.lon, START_SCALE);
    else {
      actions.setLocating('network');
      approximateLocation().then((found) => {
        actions.setLocating(null);
        if (!found) return setError("Couldn't find your location from the network.");
        start.current = found;
        setPlace(found.place || null);
        flyTo(found.lat, found.lon, START_SCALE);
      });
    }
  };
  // Location → Search: places found by name (see geocode.js), and flying to one (see flight.js)
  const [search, setSearch] = useState({ text: '', status: null, results: [] });
  const searchField = useRef(null); // (the hidden field the headset's keyboard types into, in XR)
  const stopTyping = useRef(null);
  const searching = useRef(null);
  const runSearch = (text) => {
    const query = text.trim();
    if (!query) return;
    searching.current?.abort();
    const abort = (searching.current = new AbortController());
    setSearch((s) => ({ ...s, status: SEARCH_FINDING, results: [] }));
    // the Earth's places (Nominatim) and the other worlds' (the IAU's names): the body you're at first, a few of the others' after
    const home = pose.body.id;
    const atEarth = home === 'earth';
    Promise.allSettled([searchPlaces(query, abort.signal), searchWorlds(query, atEarth ? 3 : 6, home, pose.out)]).then(([earth, worlds]) => {
      if (abort.signal.aborted) return;
      const earthFound = earth.status === 'fulfilled' ? earth.value.slice(0, atEarth ? 6 : 3).map((r) => ({ ...r, body: 'earth' })) : [];
      const worldsFound = worlds.status === 'fulfilled' ? worlds.value : [];
      const results = atEarth ? [...worldsFound.filter((r) => r.first), ...earthFound, ...worldsFound.filter((r) => !r.first)] : [...worldsFound, ...earthFound];
      setSearch((s) => ({ ...s, status: results.length ? null : SEARCH_NONE, results }));
      if (!results.length && earth.status === 'rejected') setError(`Couldn't search for places: ${describe(earth.reason)}`);
    });
  };
  // Location → Search by voice: the browser's speech recognition (Chrome, Edge, Safari; the audio may be sent to the browser maker's servers), the place said searched for
  const listener = useRef(null);
  const listen = () => {
    if (listener.current) return listener.current.stop(); // (pressed again: what's been heard so far is searched for)
    const rec = new SpeechRecognizer();
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = true; // (the words shown in the field as they're heard)
    rec.maxAlternatives = 1;
    let heard = '';
    rec.onresult = (e) => {
      heard = [...e.results].map((r) => r[0].transcript).join('').trim();
      setSearch((s) => ({ ...s, text: heard }));
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setError("Couldn't use the microphone: it isn't allowed for this page");
      else if (e.error !== 'no-speech' && e.error !== 'aborted') setError(`Couldn't recognize speech: ${e.error}`);
    };
    rec.onend = () => {
      listener.current = null;
      if (heard) runSearchRef.current(heard);
      else setSearch((s) => ({ ...s, status: s.status === SEARCH_LISTENING ? SEARCH_UNHEARD : s.status }));
    };
    searching.current?.abort();
    setSearch((s) => ({ ...s, status: SEARCH_LISTENING, results: [] }));
    listener.current = rec;
    try {
      rec.start();
    } catch (e) {
      listener.current = null;
      setSearch((s) => ({ ...s, status: null }));
      setError(`Couldn't start listening: ${describe(e)}`);
    }
  };
  const runSearchRef = useRef(runSearch);
  runSearchRef.current = runSearch;
  /** The headset's keyboard, typing a place to search for: searched for once it closes (xrTyping.js: it has no Enter to hear). */
  const typeSearch = () => {
    stopTyping.current?.();
    stopTyping.current = typeInXR(searchField.current, store.getState().session, {
      onText: (text) => setSearch((s) => ({ ...s, text, status: null })),
      onDone: (text) => runSearchRef.current(text),
    });
  };
  useEffect(() => () => stopTyping.current?.(), []);
  useEffect(() => () => listener.current?.abort(), []);
  /** Flies to a place found ({ lat, lon (degrees), km across }): high enough to see it whole; a red pin stood there (pin.js). */
  const flyToFound = (found) => {
    if (!found) return;
    setSearch((s) => ({ ...s, results: [] }));
    stopTyping.current?.();
    searchField.current?.blur();
    if (found.whole) return void goToWorld(BODIES[found.body]); // (a world's own name: to it)
    if (found.star) {
      actions.setMap({ stars3d: true, galaxies: true, ...(found.star.quasar && { quasars: true }) }); // (a galaxy, or the cosmic web's: there to see only with these)
      return void (pose.flight = flightTo(pose, SKY, 0, 0, inXR, START_PITCH, undefined, found.star));
    }
    if (found.body === 'sky') return void (pose.flight = flightTo(pose, SKY, found.lat * DEG, found.lon * DEG, inXR, START_PITCH, found.distance)); // (named there: no pin)
    pose.pin = { body: found.body ?? 'earth', lat: found.lat * DEG, lon: found.lon * DEG };
    if ((found.body ?? 'earth') !== pose.body.id) {
      // (on another body, or from Space: flown there, and down as near as from anywhere on it)
      pose.flight = flightTo(pose, BODIES[found.body ?? 'earth'], found.lat * DEG, found.lon * DEG, inXR, START_PITCH, undefined, undefined, { height: heightFor(found.km) });
      return;
    }
    flyToHeight(found.lat, found.lon, heightFor(found.km));
  };
  /** Location → World: flies to world `body`, over the middle of the side facing you (bodies.js WORLDS); the Sky, looking the way you are. */
  const goToWorld = (body) => {
    if (!body || body === pose.body) return;
    pose.flight = flightTo(pose, body, null, null, inXR, START_PITCH);
  };
  // Location → Saved Locations: views kept in this browser (savedLocations.js), and Save / Forget Location; an X beside each in the list deletes it
  const [saved, setSaved] = useState(readSavedLocations);
  const keepSaved = (list) => {
    writeSavedLocations(list);
    setSaved(list);
  };
  const saveHere = () => {
    const view = pose.toJSON();
    const at = pose.out ? inVoid(pose.sunDistance) ? NOWHERE : fromTheSun(pose.sunDistance) : pose.body === SKY ? formatRaDec(pose.beneath.lon, pose.beneath.lat) : pose.body.id === 'sun' ? formatSolar(pose.beneath.lat, pose.beneath.lon) : formatLatLon(pose.beneath.lat, pose.beneath.lon, 2);
    // (named by the address's first parts, the house number left out; off the Earth, or with none, by where it is)
    const parts = pose.body.id === 'earth' && typeof address === 'string' ? address.split(',').map((p) => p.trim()).filter((p) => p && !/^\d/.test(p)) : [];
    const name = parts.length ? parts.slice(0, 2).join(', ') : pose.body.id !== 'earth' ? `${pose.body.name}, ${at}` : at;
    keepSaved([{ ...view, name: uniqueName(name, saved) }, ...saved]);
  };
  const forgetSaved = (i) => {
    if (saved.length === 1) actions.closeDropdown('savedLocations'); // (none left to list)
    keepSaved(saved.filter((_, k) => k !== i));
  };
  /** Flies back to saved view `s`: there, as high, facing and tilted as it was (from another world too). */
  const flyToSaved = (s) => {
    if (!s) return;
    const body = BODIES[s.body] ?? EARTH;
    if (body === SKY) return void (pose.flight = skyFlight(pose, { lat: s.lat * DEG, lon: s.lon * DEG, distance: s.height, roll: (s.heading ?? 0) * DEG, away: s.away, focus: s.focus }, inXR));
    const pitch = Number.isFinite(s.pitch) ? angleDiff(s.pitch * DEG, 0) : null;
    if (body !== pose.body) {
      pose.flight = flightTo(pose, body, s.lat * DEG, s.lon * DEG, inXR, START_PITCH, undefined, undefined, { height: s.height, at: true, heading: Number.isFinite(s.heading) ? s.heading * DEG : null, pitch });
      return;
    }
    pose.flight = new Flight(pose.beneath, pose.clearance / pose.scale, { lat: s.lat * DEG, lon: s.lon * DEG }, s.height, pose.heading, Math.max(0.3, pose.head.y), {
      radius: body.radius,
      pitch: inXR ? null : pitch,
      heading1: Number.isFinite(s.heading) ? s.heading * DEG : null,
    });
  };
  /** Flies to (lat, lon) (degrees), `h1` m above the ground (see flight.js). */
  const flyToHeight = (lat, lon, h1) => {
    pose.flight = flightOver(pose, lat * DEG, lon * DEG, h1, inXR, globeRef.current?.ground(pose).heightAt(lat * DEG, lon * DEG));
  };
  /** Flies to (lat, lon) (degrees), ending at the height `scale` shows you from (as goTo's): My Location, IP Location. */
  const flyTo = (lat, lon, scale) => flyToHeight(lat, lon, Math.max(0.3, pose.head.y) / scale);
  // the address beneath you (Location's well), asked again when you've moved far enough for it to change
  const [address, setAddress] = useState(undefined); // (undefined: not known yet; null: none here)
  useEffect(() => {
    let asked = '';
    let abort = null;
    const look = () => {
      if (pose.flight || pose.body.id !== 'earth') return; // (no addresses off the Earth)
      const h = pose.clearance / pose.scale;
      const zoom = addressZoom(h);
      const step = Math.max(0.0005, h / 111000 / 3); // (degrees: a third of the height, along the ground)
      const lat = pose.beneath.lat / DEG;
      const lon = pose.beneath.lon / DEG;
      const key = `${zoom}/${Math.round(lat / step)}/${Math.round(lon / step)}`;
      if (key === asked || !Number.isFinite(h)) return;
      asked = key;
      abort?.abort();
      abort = new AbortController();
      const signal = abort.signal;
      addressAt(lat, lon, zoom, signal).then(
        (found) => !signal.aborted && setAddress(found),
        () => !signal.aborted && setAddress(null),
      );
    };
    const timer = setInterval(look, 2500);
    return () => {
      clearInterval(timer);
      abort?.abort();
    };
  }, [pose]);

  /** 1:1 scale, standing on the ground beneath you (not the anchor: that may be elsewhere), facing as you were. */
  const realSize = () => pose.body === SKY ? void (pose.flight = skyFlight(pose, pose.out ? null : { ...pose.beneath, distance: 1, roll: pose.heading }, inXR)) : goTo(pose.beneath.lat / DEG, pose.beneath.lon / DEG, 1, pose.heading);

  // into an XR view, straight from the tap, at XR Resolution; whether it started
  const enterXR = async (stereo) => {
    setError(null);
    let label = 'AR';
    xrOptions.frameBufferScaling = state.xrResolution;
    try {
      if (phone && support.ar) await enterPhoneAR();
      else if (phone) {
        enterCardboard({ landscape: stereo }).then((sensors) => {
          if (!sensors) console.warn('[earth] motion sensor access denied; the view will not follow the phone');
        });
        actions.setHandheld(true);
      } else if (support.ar) await store.enterAR();
      else {
        label = 'VR';
        await store.enterVR();
      }
    } catch (e) {
      console.error(`[earth] could not start ${label}`, e);
      setError(`Couldn't start ${label}: ${describe(e)}`);
      return false;
    }
    if (store.getState().session) actions.setXRResolutionActive(state.xrResolution);
    return true;
  };
  useEffect(() => {
    if (!sessionActive) actions.setXRResolutionActive(null);
  }, [sessionActive, actions]);
  // in XR the controllers' presses wake the sound (the page gets no clicks there)
  useEffect(() => {
    const session = sessionActive && store.getState().session;
    return session ? wakeSoundInXR(session) : undefined;
  }, [sessionActive]);
  // ...and count as the input last touched (see controlsGuide.js)
  useEffect(() => {
    const session = sessionActive && store.getState().session;
    return session ? watchXRInput(session) : undefined;
  }, [sessionActive]);

  // XR Resolution let go at a new value during a session: the session starts again at it
  const restartingXR = useRef(false);
  const [restartWanted, setRestartWanted] = useState(false);
  useEffect(() => {
    if (!restartWanted) return;
    setRestartWanted(false);
    restartXR();
  });
  const restartXR = async () => {
    const session = store.getState().session;
    if (!session || state.handheld || restartingXR.current || state.xrResolution === state.xrResolutionActive) return;
    restartingXR.current = true;
    actions.setKeepXRPose(true);
    try {
      const ended = new Promise((resolve) => session.addEventListener('end', resolve, { once: true }));
      session.end();
      await ended;
      if (await enterXR(state.stereo)) return;
      setError('XR Resolution changed: tap anywhere to go back into XR');
      const back = (e) => {
        window.removeEventListener('pointerup', back, true);
        window.removeEventListener('keydown', back, true);
        if (store.getState().session) return;
        e.preventDefault();
        e.stopPropagation();
        enterXR(state.stereo).finally(() => actions.setKeepXRPose(false));
      };
      window.addEventListener('pointerup', back, true);
      window.addEventListener('keydown', back, true);
    } finally {
      restartingXR.current = false;
      if (store.getState().session) actions.setKeepXRPose(false);
    }
  };
  const exitXR = () => {
    if (state.handheld) {
      exitCardboard();
      actions.setHandheld(false);
    }
    store.getState().session?.end();
  };

  useEffect(() => {
    if (!state.handheld) return;
    if (state.stereo) screen.orientation?.lock?.('landscape').catch(() => {});
    else screen.orientation?.unlock?.();
  }, [state.handheld, state.stereo]);
  useEffect(() => {
    if (!state.handheld) return;
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) actions.setHandheld(false);
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [state.handheld, actions]);

  // who to credit for what's showing: in a well at the very foot of Options
  const atMoon = Boolean(where?.body) && where.body !== 'earth'; // (at the Moon, or another world)
  const worldHere = BODIES[where?.body] ?? EARTH;
  const inSky = worldHere === SKY;
  pose.galaxy = state.stars3d;
  pose.reach = state.stars3d && state.galaxies ? (state.quasars ? REACH_LY.quasars : REACH_LY.galaxies) : REACH_LY.stars;
  pose.skyNearest = nearestFor(SKY_MAPS[state.skyMap]);
  const groundCredits = inSky ? (state.locationMarkers ? [creditRow('Names in the sky: d3-celestial (Olaf Frohn), OpenNGC (Mattia Verga, CC BY-SA 4.0)')] : []) : atMoon ? worldCredits(worldHere.id, worldHere.name, state.terrain, state.locationMarkers, state.worldImagery) : credits(state.imagery, state.terrain, state.clouds !== 'off', state.nightLights, state.buildings, state.locationMarkers, state.wind !== 'off', state.borders, state.rain, [state.auroras && AURORA.credit, state.magneticField && MAGNETIC.credit, GEOCODE_CREDIT]);
  if (inSky && state.stars3d) groundCredits.push(creditRow('Milky Way Stars: ESA/Gaia/DPAC (CC BY-SA 3.0 IGO), distances C. Bailer-Jones et al. 2021; AT-HYG (D. Nash, CC BY-SA 4.0); H. Baumgardt’s globular clusters'));
  if (inSky && state.stars3d && state.galaxyModel) groundCredits.push(creditRow('Milky Way Model: after Reid et al. 2019 (its arms) and Bland-Hawthorn & Gerhard 2016 (its disc and bar)'));
  if (inSky && state.stars3d && state.galaxies) groundCredits.push(creditRow('Galaxies: the Local Volume Database (A. Pace, CC0); further out, the NASA/IPAC Extragalactic Database’s Local Volume Sample (Cook et al. 2023), clusters pulled back to round, brighter where they’re crowded'));
  if (inSky && state.stars3d && state.galaxies && state.quasars) groundCredits.push(creditRow('Quasars: Quaia (Storey-Fisher et al. 2023, CC BY 4.0), from ESA/Gaia/DPAC and NASA’s WISE; their axes: Plavin et al. 2022 and MOJAVE (Homan et al. 2021)'));
  if (inSky && state.stars3d && state.galaxies && state.cosmicFlows) groundCredits.push(creditRow('Cosmic Flows: Carrick, Turnbull, Lavaux & Hudson 2015, from the 2M++ survey'));
  if (inSky && state.cmb > 0 && state.skyMap !== 'cmb') groundCredits.push(creditRow(SKY_MAPS.cmb.credit.replace('Sky', 'CMB')));
  if (state.minimap && !atMoon && state.imagery !== 'bluemarble') groundCredits.push(creditRow('Globe: NASA Blue Marble, via NASA GIBS'));
  if (state.minimap && inSky && state.skyMap !== 'milkyWay') groundCredits.push(creditRow(SKY_MAPS.milkyWay.credit));
  const minimapOf = state.minimap && !inSky && atMoon && worldHere.id !== 'sun' ? worldMap(worldHere.id)?.credit : null; // (its usual map, whichever's chosen for its ground)
  if (minimapOf && minimapOf !== worldMap(worldHere.id, state.worldImagery).credit) groundCredits.push(creditRow(minimapOf));
  const creditsWell = state.background === 'solid' && !inSky && !skyMapOn(state.skyMap) ? groundCredits : [...groundCredits, creditRow(SKY_MAPS[state.skyMap].credit)]; // (the stars' too)
  // the status lines: where you're being found; which XR
  const xrStatus = !inXR ? null : state.handheld ? `XR: motion sensors only, ${state.stereo ? 'stereo' : 'mono'}` : phone ? `XR: phone AR, ${state.stereo ? 'stereo' : 'mono'}` : `XR: headset ${sessionMode === 'immersive-ar' ? 'AR' : 'VR'}`;
  // (where you are: in Location's well)
  const status = [
    !where && state.locating ? 'Finding where you are…' : null,
    xrStatus,
  ];
  // the Performance panel's own row: of the tiles this view has needed, how many are loaded; from nothing again as you move, turn or zoom (viewLoad.js)
  const loadBar = useRef({});
  const tiles = where?.stats.tiles ?? [];
  const { share: loadShare, view: loadView } = where?.stats.load ?? { share: 1 };
  // (reddish when it's stayed low in the one view: every view starts at 0, so not at once)
  if (loadShare >= LOAD_LOW || loadBar.current.view !== loadView) loadBar.current.lowSince = null;
  if (loadShare < LOAD_LOW) loadBar.current.lowSince ??= performance.now();
  loadBar.current.view = loadView;
  const loadSlow = loadBar.current.lowSince != null && performance.now() - loadBar.current.lowSince > LOAD_LOW_MS;
  // (pointed at: a line per kind of tile, and how the live layers are doing)
  const loadTitle = [
    ...tiles.map((t) => `${t.name}: ${[t.drawn != null && `${t.drawn} drawn`, `${t.ready} loaded`, `${t.loading} loading`, t.deepest != null && `finest zoom ${t.deepest}`, t.extra].filter(Boolean).join(', ')}`),
    where?.stats.wind && `Wind: ${where.stats.wind}`,
    where?.stats.rain && `Precipitation: ${where.stats.rain}`,
    where?.stats.auroras && `Auroras: ${where.stats.auroras}`,
    where?.stats.magneticField && `Magnetic Field: ${where.stats.magneticField}`,
  ].filter(Boolean).join('\n');
  const performanceRows = [['Tile Loading', where ? `${Math.floor(loadShare * 100)}%` : '–', { ...(where && { meter: loadShare }), warn: loadSlow, title: loadTitle }]];
  // Location's well: where you are, how high, the address there, the imagery's date
  const nearer = where ? 1 / (where.clearance / where.scale) : 1; // (in Space: how many times nearer the stars than from its middle)
  const among = inSky ? where?.away : null; // (out among the 3D stars)
  const outside = Boolean(among) && inVoid(among.sun); // (theVoid.js)
  const worldName = outside ? 'The Void' : worldHere.name;
  const coordinate = outside ? NOWHERE : among ? fromTheSun(among.sun) : where && inSky ? formatRaDec(where.lon, where.lat, nearer > 20) : where?.body === 'sun' ? formatSolar(where.lat, where.lon) : where ? formatLatLon(where.lat, where.lon, where.scale < 1e-5 ? 2 : 3) : '–'; // (also the Header Label)
  const locationInfo = among ? [
    ['Distance', coordinate],
    ['Looking', outside ? NOWHERE : formatRaDec(where.lon, where.lat)],
    ['Imagery', SKY_MAPS[state.skyMap].label],
  ] : inSky ? [
    ['Coordinate', coordinate],
    ['Magnification', magnification(nearer)],
    ['Imagery', SKY_MAPS[state.skyMap].label],
  ] : [
    ['Coordinate', coordinate],
    ['Altitude', where ? heightLabel(where.clearance, where.scale) : '–'],
    // (two lines in XR: addresses are long)
    ...(worldHere.id === 'sun' ? solarRows() : [['Address', atMoon ? `On ${worldHere === BODIES.moon ? 'the Moon' : worldHere.name}` : address === undefined ? 'Looking up…' : address ?? (place && where && start.current && Math.hypot(where.lat / DEG - start.current.lat, where.lon / DEG - start.current.lon) < 0.1 ? place : 'None here'), 2]]),
    ['Imagery', atMoon ? WORLD_TILES[worldHere.id].plain ? 'None: its plain colour' : worldMap(worldHere.id, state.worldImagery).label : dataDate ?? IMAGERY[state.imagery].label],
  ];

  const here = savedHere(saved, where && { body: where.body, lat: where.lat, lon: where.lon, height: where.clearance / where.scale, away: where.away?.at.map((v) => v * SKY_LY) }, worldHere.radius);
  const menuState = { ...state, body: where?.body ?? 'earth', saved: saved.map((s) => s.name), savedHere: here, search, locationInfo, creditsWell, ...(state.textSizeDragged != null ? { textSize: state.textSizeDragged } : {}) };
  // Controls → Camera Tracking: the camera, its panel, home (eye/useCameraTracking.js; the view's: headView.js)
  const tracking = useCameraTracking({ app: 'earth', settings: state, inXR });
  const gamepads = useGamepads(); // Controls → Gamepad's list
  cameraPanel.open = tracking.open && !inXR;
  const openCameraPanel = () => {
    if (state.menuOpen) actions.toggleMenu();
    tracking.setOpen(true);
  };
  useCameraKey(inXR || !state.camera || tracking.open ? null : openCameraPanel);
  useHeadView(tracking, state, !inXR);

  const cameraTrouble = tracking.open ? null : tracking.error || tracking.cameraError; // (its panel, open, says it itself)
  // what's gone wrong, at the foot of the Performance panel (threejs-ui README, Errors): the app's own, then the camera's, one a line
  const menuError = [error, cameraTrouble && `Camera: ${cameraTrouble}`].filter(Boolean).join('\n') || null;
  const items = menuItems(menuState, { inXR, passthroughAvailable, views, phone, input, checking: !support.checked && !phone, gyro: { supported: gyroSupported(), name: gyro, status: gyroStatus }, gamepads, cameras: tracking.cameras, cameraError: tracking.cameraError, voice: Boolean(SpeechRecognizer) });
  const onSelect = (id) => {
    const slide = parseSlide(id);
    const typed = parseSearchText(id);
    // (the menu tick, as in grid-game-threejs: every press, but not every step of a slider's drag, nor a key typed)
    if (!slide && !parseSlideEnd(id) && typed == null) playTick();
    if (typed != null) setSearch((s) => ({ ...s, text: typed, status: null }));
    else if (id === SEARCH_SUBMIT) runSearch(search.text);
    else if (id === SEARCH_VOICE) listen();
    else if (id === 'search') typeSearch(); // (in XR: the headset's keyboard types into the hidden field)
    else if (slide) slideTo(slide.id, slide.value);
    else if (parseSlideEnd(id) === 'textSize') actions.commitTextSize();
    else if (parseSlideEnd(id) === 'xrResolution') setRestartWanted(true);
    else if (id.startsWith(UNSAVE_PREFIX)) forgetSaved(Number(id.slice(UNSAVE_PREFIX.length)));
    else if (id.startsWith(PICK_PREFIX)) {
      const choice = pickedChoice(items, id);
      if (!choice) return;
      if (choice.value === ALLOW_CAMERAS) return tracking.allow(); // (the browser's prompt; the list stays open, to choose from once they're named)
      actions.closeDropdown(choice.id);
      choose(choice.id, choice.value);
    } else if (id === MENU_TOGGLE) actions.toggleMenu();
    else if (id === PERFORMANCE_TOGGLE) actions.togglePerformance();
    else if (id === VIEW_TOGGLE) {
      if (inXR) exitXR();
      else selectView('hmd');
    } else if (items.find((item) => item.id === id)?.group) actions.toggleGroup(id, items);
    else if (settingItems(items).find((item) => item.id === id)?.dropdown) actions.toggleDropdown(id, items);
    else if (id.startsWith(LINK_PREFIX)) openLink(id);
    else if (id === 'saveLocation') here >= 0 ? forgetSaved(here) : saveHere();
    else if (id === 'myLocation') findMe();
    else if (id === 'approximate') goBack();
    else if (id === SCALE_RESET) realSize();
    else if (id === 'scaleMode') actions.toggleRealScale();
    else if (id === 'terrain') actions.setMap({ terrain: !state.terrain });
    else if (id === 'buildings') actions.setMap({ buildings: !state.buildings });
    else if (id === 'locationMarkers') actions.toggleLocationMarkers();
    else if (id === 'borders') actions.setMap({ borders: !state.borders });
    else if (id === 'rain') actions.setMap({ rain: !state.rain });
    else if (id === 'auroras') actions.setMap({ auroras: !state.auroras });
    else if (id === 'magneticField') actions.setMap({ magneticField: !state.magneticField });
    else if (id === 'lighting') actions.setMap({ lighting: state.lighting === 'overhead' ? 'sun' : 'overhead' });
    else if (id === 'nightLights') actions.setMap({ nightLights: !state.nightLights });
    else if (id === 'constellations') actions.setMap({ constellations: !state.constellations });
    else if (id === 'minimap') actions.toggleMinimap();
    else if (id === 'solarFeatures') actions.setMap({ solarFeatures: !state.solarFeatures });
    else if (id === 'galaxyModel') actions.setMap({ galaxyModel: !state.galaxyModel });
    else if (id === 'cosmicFlows') actions.setMap({ cosmicFlows: !state.cosmicFlows });
    else if (id === 'galaxies' || id === 'quasars') {
      const back = (id === 'quasars' ? 0.9 * REACH_LY.galaxies : REACH_LY.stars) / (pose.sunDistance || 1);
      if (state[id] && pose.out && back < 1) pose.flight = skyFlight(pose, { away: pose.eye.toArray().map((v) => v * SKY_LY * back), focus: [0, 0, 0], lat: pose.beneath.lat, lon: pose.beneath.lon, roll: pose.skyRoll }, inXR); // (back to the Milky Way, or the cosmic web, first)
      actions.setMap({ [id]: !state[id] });
    }
    else if (id === 'stars3d') {
      if (state.stars3d && pose.out) pose.flight = skyFlight(pose, null, inXR); // (back to the Sun first)
      actions.setMap({ stars3d: !state.stars3d });
    }
    else if (id === 'clearCache')
      Promise.all([clearTileCache(), clearPictures()]).then(
        () => actions.setCacheCleared(true),
        (e) => setError(`Couldn't clear the tile cache: ${describe(e)}`),
      );
    else if (id === 'tileStatus') actions.toggleTileStatus();
    else if (id === 'controllerGuide') actions.toggleControllerGuide();
    else if (id === 'vsync') actions.toggleVSync();
    else if (id === 'orbit') actions.toggleOrbit();
    else if (id === 'gyroTurning') actions.toggleGyroTurning();
    else if (CAMERA_TOGGLES.includes(id)) actions.setCamera({ [id]: !state[id] });
    else if (id === 'calibrate') openCameraPanel();
    else if (id === 'findGyro') {
      // (the browser's device picker: needs a click or a key, not a gamepad's press)
      setGyroStatus(null);
      requestGyro()
        .then((found) => setGyroStatus(found === '' ? 'No Gyro in It' : null))
        .catch(() => setGyroStatus('Not Found'));
    }
  };
  selectRef.current = onSelect;
  menuNav.open = state.menuOpen && !inXR; // (the gamepad steps through Options while it's open: see gamepad.js)
  orbitMode.on = state.orbit === 'object'; // Controls → Orbit (DesktopControls reads it: the right stick and right-drag)
  orbitMode.toggle = () => {
    orbitMode.on = !orbitMode.on; // (at once, for the frames before the menu's redrawn)
    actions.toggleOrbit();
  };
  choosePad(state.gamepad);
  gyroUse.on = state.gyroTurning && Boolean(gyro) && !inXR; // (DesktopControls reads it each frame)
  gyroUse.sensitivity = state.gyroSensitivity;
  const slideTo = (id, value) => {
    if (id === 'textSize') actions.dragTextSize(value);
    else if (id === 'vibration') actions.setVibration(value);
    else if (id === 'gyroSensitivity') actions.setGyroSensitivity(value);
    else if (id === 'volume') actions.setVolume(value);
    else if (id === 'temperatureSaturation') actions.setMap({ temperatureSaturation: snapToSlider(TEMPERATURE_SATURATION, value) });
    else if (id === 'cmb') actions.setMap({ cmb: snapToSlider(CMB, value) });
    else if (id === 'redshift') actions.setMap({ redshift: snapToSlider(REDSHIFT, value) });
    else if (id === 'detail') actions.setMap({ detail: snapToSlider(DETAIL, value) });
    else if (id === 'tileMemory') actions.setMap({ tileMemory: snapToSlider(TILE_MEMORY, value) });
    else if (id === 'xrResolution') actions.setXRResolution(value);
    else if (id === 'stereoDepth') actions.setStereoDepth(value);
    else if (id === 'fov') actions.setFov(value);
    else if (id === 'stereoConvergence') actions.setStereoConvergence(value);
  };
  const choose = (id, value) => {
    if (id === 'search') flyToFound(search.results[value]);
    else if (id === 'world') goToWorld(BODIES[value]);
    else if (id === 'savedLocations') flyToSaved(saved[value]);
    else if (id === 'imagery') actions.setMap({ imagery: value });
    else if (id === 'worldImagery') actions.setMap({ worldImagery: { ...state.worldImagery, [worldHere.id]: value } });
    else if (id === 'skyMap') actions.setMap({ skyMap: value });
    else if (id === 'wind') actions.setMap({ wind: value });
    else if (id === 'solarMotion') actions.setMap({ solarMotion: value });
    else if (id === 'cloudMotion') actions.setMap({ cloudMotion: value });
    else if (id === 'clouds') actions.setMap({ clouds: value });
    else if (id === 'theme') setTheme(value);
    else if (id === 'gamepad') actions.setGamepad(value);
    else if (id === 'camera') actions.setCamera({ camera: value });
    else if (id === 'background') actions.setBackground(value);
    else if (id === 'view') selectView(value);
  };
  const selectView = (next) => {
    if (next === view) return;
    const toXR = XR_VIEWS.includes(next);
    if (toXR) actions.setPhoneStereo(next === 'phoneViewer');
    if (toXR && !inXR) {
      actions.setScreenView('normal');
      enterXR(next === 'phoneViewer');
    } else if (!toXR) {
      if (inXR) exitXR();
      actions.setScreenView(next);
    }
  };
  // Alt + 2: Normal; Alt + 3: 3D: SBS (Half); Alt + P: Performance
  useViewKeys({
    view,
    views: cameraPanel.open ? [] : views,
    pick: (next) => {
      playTick();
      selectView(next);
    },
    performance: () => {
      playTick();
      actions.togglePerformance();
    },
  });
  const labels = useMemo(() => possibleLabels({ passthroughAvailable, views }), [passthroughAvailable, views]);
  const sliderNames = useMemo(() => possibleSliderNames({ passthroughAvailable, views }), [passthroughAvailable, views]);
  const halves = useMemo(() => possibleHalves({ passthroughAvailable, views }), [passthroughAvailable, views]);
  const scale = headerScale({ scale: state.scale, realScale: state.realScale, magnified: inSky ? magnification(nearer) : null, among: outside ? NOWHERE : among ? starScaleLabel(among.round) : null });
  const headerText = outside ? '' : coordinate; // (in the void one ??? stands for the scale and the distance both: no number)
  const panels = {
    options: optionsPanel({ open: state.menuOpen, status, items, labels, sliderNames, halves }),
    view: views.includes('hmd') ? viewPanel(inXR) : null,
    performance: performancePanel({ open: state.performanceOpen, perf, rows: performanceRows }),
  };
  const leftPanels = [panels.options, panels.performance, ...(panels.view ? [panels.view] : [])];
  // the frames measured (perf.js) while the Performance panel's open
  useEffect(() => {
    const undo = [addEffect(perfFrameStart), addAfterEffect(perfFrameEnd)];
    return () => undo.forEach((f) => f());
  }, []);
  useEffect(() => setPerf({ vsync: state.vsync }), [state.vsync]);
  useEffect(() => watchPerf(state.performanceOpen), [state.performanceOpen]);
  useEffect(() => setRedshift(state.redshift), [state.redshift]);
  useEffect(() => setTemperatureSaturation(state.temperatureSaturation), [state.temperatureSaturation]);
  useEffect(() => setLighting(state.lighting), [state.lighting]);
  const globeOptions = useMemo(
    () => ({ imagery: state.imagery, worldImagery: state.worldImagery, solarMotion: state.solarMotion, solarFeatures: state.solarFeatures, terrain: state.terrain, buildings: state.buildings, locationMarkers: state.locationMarkers, borders: state.borders, clouds: state.clouds, cloudMotion: state.cloudMotion, rain: state.rain, auroras: state.auroras, magneticField: state.magneticField, wind: state.wind, nightLights: state.nightLights, tileStatus: state.tileStatus, detail: state.detail, maxTiles: state.tileMemory }),
    [state.imagery, state.worldImagery, state.solarMotion, state.solarFeatures, state.terrain, state.buildings, state.locationMarkers, state.borders, state.clouds, state.cloudMotion, state.rain, state.auroras, state.magneticField, state.wind, state.nightLights, state.tileStatus, state.detail, state.tileMemory],
  );
  const onStatus = (s) => {
    setWhere(s);
    if (pose.out && !pose.flight && !state.stars3d) actions.setMap({ stars3d: true }); // (flown out among them)
    if (pose.out && !pose.flight && pose.sunDistance > 1.05 * REACH_LY.galaxies && !(state.galaxies && state.quasars)) actions.setMap({ galaxies: true, quasars: true });
    if (Math.abs(s.scale - state.scale) > state.scale * 0.01) actions.setScale(s.scale);
  };

  return (
    <>
      {contextLost && <Stopped message="The graphics stopped (the browser dropped the 3D view's context)." />}
      <Canvas
        flat
        dpr={[1, 2]}
        camera={{ position: [0, 1.6, 0], fov: FOV.default, near: 0.05, far: 1e4 }}
        onCreated={({ gl }) => {
          setPerf({ renderer: gl });
          gl.domElement.addEventListener('webglcontextlost', () => {
            console.error('[earth] WebGL context lost');
            rememberError('the graphics context was lost');
            setContextLost(true);
          });
        }}
      >
        <XR store={store}>
          <Suspense fallback={null}>
            <Scene
              state={state}
              panels={panels}
              onSelect={onSelect}
              menuOverlay={menuOverlay}
              phone={phone}
              pose={pose}
              globeRef={globeRef}
              globeOptions={globeOptions}
              onStatus={onStatus}
              onScale={actions.setScale}
              header={headerText}
              world={worldName}
              worldScale={scale}
              inSky={inSky}
            />
          </Suspense>
        </XR>
      </Canvas>
      {/* in XR, Location → Search's text: the headset's keyboard types here (pressing the search row focuses it; its text is the keyboard's alone: xrTyping.js) */}
      <input
        ref={searchField}
        className="xr-keyboard-field"
        type="text"
        tabIndex={-1}
        aria-label="Search Location"
        enterKeyHint="search"
      />
      {state.handheld ? (
        <>
          <CardboardOverlay split={state.stereo} onExit={exitXR} />
          {menuOverlay && <Hud panels={[panels.options, panels.performance]} onSelect={onSelect} error={menuError} />}
        </>
      ) : sessionActive ? (
        menuOverlay && (
          <XROverlay>
            <Hud panels={[panels.options, panels.performance]} onSelect={onSelect} error={menuError} />
          </XROverlay>
        )
      ) : (
        <>
          <Hud panels={leftPanels} onSelect={onSelect} error={menuError} sbs={SCREEN_STEREO_VIEWS.includes(state.view) ? (state.view === 'sbsFull' ? 'full' : 'half') : null} resizable />
          <HeaderLabel world={worldName} scale={scale} onSelect={onSelect} text={headerText} view={state.view} orbit={state.orbit === 'object'} input={input} gyro={gyroUse.on} headTurning={tracking.headTurning} headTracking={tracking.headTracking} ape={apeMode.on && worldHere.id === 'earth'} sbs={SCREEN_STEREO_VIEWS.includes(state.view) ? (state.view === 'sbsFull' ? 'full' : 'half') : null} />
          {/* Options open: all but the panels dims, whatever the input, till it's closed (a click outside does too); after the Header Label, to cover it (threejs-ui) */}
          {state.menuOpen && <div className="menu-dim" aria-hidden="true" />}
          <HeadGuide guide={tracking.guide} sbs={SCREEN_STEREO_VIEWS.includes(state.view) ? (state.view === 'sbsFull' ? 'full' : 'half') : null} />
          {tracking.open && (
            <CameraPanel key={state.camera} tracker={tracking.tracker} settings={state} onSetting={actions.setCamera} onClose={() => tracking.setOpen(false)} />
          )}
        </>
      )}
    </>
  );
}
