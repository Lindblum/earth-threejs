// Options menu model shared by the windowed panel (DOM) and the XR panel
// (drawn on a canvas): six groups, Location, Layers, Controls, Display, Accessibility and About, each
// opening a list of setting buttons beneath it, each "Name: Value". A
// dropdown opens a list of choices beneath it (a chevron on its right); a
// slider sets a value along its track; the rest toggle when pressed.

import { ABOUT_LINKS, LINK_PREFIX, aboutRows } from './about.js';
import { XR_RESOLUTION } from './xrResolution.js';
import { CLOUD_MOTIONS } from './clouds.js';
import { SOLAR_MOTIONS } from './solar.js';
import { IMAGERY, IMAGERY_IDS, MAGNETIC, SKY_MAPS, WORLD_MAPS, skyMapOn, worldMap } from './sources.js';
import { BODIES, SKY, WORLDS, planetOf } from './bodies.js';
import { CAMERA_ITEMS, cameraItems } from './eye/options.js';
import { gamepadItem } from './gamepads.js';
import { controlsGuide } from './controlsGuide.js';
import { controlsFor } from './controls.js';
import { FLAT_MAX } from './wideView.js';
import { THEMES, themeLabel, themeOptions } from './theme.js';

export const MENU_TITLE = 'Earth';

/** The panels' toggle buttons: Options' gear (opens and closes it), the View panel's (into XR or back). */
export const MENU_TOGGLE = 'menu:toggle';
export const VIEW_TOGGLE = 'view:toggle';
/** The Header Label's scale: pressed, back to real size. */
export const SCALE_RESET = 'scale:reset';

const raised = (power) => String(power).replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d]);

/** The scale among the 3D stars, `ly` light years being drawn 3 m long: "1:4.7 × 10²⁰". */
export function starScaleLabel(ly) {
  const n = (ly * 9.4607e15) / 3;
  const power = Math.floor(Math.log10(n));
  return `1:${(Math.floor((n / 10 ** power) * 10) / 10).toFixed(1)} × 10${raised(power)}`;
}

/** The world's scale as shown: "1:1" is real size, "1:1,000" a thousandth of it, "10:1" ten times; from a billionth "1:4.7 × 10⁹". */
export function scaleLabel(scale) {
  if (scale >= 1) return `${scale >= 9.95 ? Math.round(scale) : +scale.toFixed(1)}:1`;
  const n = 1 / scale;
  if (n >= 9.95e8) {
    // (among the planets)
    const [by, power] = n.toExponential(1).split('e+');
    return `1:${by} × 10${raised(power)}`;
  }
  const digits = Math.max(0, Math.floor(Math.log10(n)) - 1);
  const rounded = Math.round(n / 10 ** digits) * 10 ** digits;
  return `1:${rounded.toLocaleString('en-US')}`;
}

/** The Header Label's scale, { id, label, title }: the world's, or in Space `magnified` (how many times nearer the stars) or `among` (the 3D stars' scale). */
export function headerScale({ scale, realScale, magnified, among }) {
  return {
    id: SCALE_RESET,
    label: among ?? magnified ?? scaleLabel(scale),
    title: among
      ? "The Galaxy's scale, what you're going round being 3 m off. Press to go back to the Sun, in the sky's middle"
      : magnified
        ? "How many times nearer the stars you are than from the sky's middle. Press to go back there"
        : realScale
          ? "The world's scale: kept at real size (Display → Scale: 1:1). Press to stand on the ground, where you are"
          : Math.abs(scale - 1) < 1e-3
            ? "The world's scale: real size. Scroll, or in XR hold both grips and move your hands apart or together, to scale it"
            : "The world's scale. Press for real size, where you are",
  };
}

/**
 * The panels, one template for both renderers (the windowed one in App.jsx,
 * the XR one in XRMenuPanel.jsx), stacked top to bottom: each { id, toggle:
 * { id, icon, label }, title, status?, open, items, labels? } (items and
 * labels: see menuItems, possibleLabels). Closed, a panel shows only its
 * toggle button, top left; open, the title beside it, and its items beneath.
 *
 * Options: the gear, the title, the status lines (where
 * you are; in XR, which XR), the menu. `menu`: { open, status, items, labels }.
 */
export function optionsPanel(menu) {
  return {
    id: 'options',
    toggle: { id: MENU_TOGGLE, icon: 'gear', label: menu.open ? 'Hide options' : 'Show options' },
    title: MENU_TITLE,
    ...menu,
  };
}

/**
 * The View panel, as in grid-game-threejs: one button, never opened, that
 * switches between the Normal view and XR: HMD Stereo, showing the one it
 * switches to (outside XR the headset, in XR the monitor).
 */
export function viewPanel(inXR) {
  const label = inXR ? 'Normal view' : 'XR: HMD Stereo';
  return { id: 'view', toggle: { id: VIEW_TOGGLE, icon: inXR ? 'monitor' : 'vr', label }, title: label, open: false, items: [] };
}

/** The time-lapse playing at the Sun: a map with no archive plays its last day for the last 30. */
const solarMotion = ({ solarMotion: id = 'off', worldImagery }) => (SOLAR_MOTIONS[id].days && !worldMap('sun', worldImagery).archive ? 'day' : id);

/** Options → Background, in list order (passthrough last). */
export const BACKGROUNDS = ['solid', 'skybox', 'passthrough'];
const BACKGROUND_LABELS = { solid: 'Solid', skybox: 'Skybox', passthrough: 'Passthrough (XR Only)' };
/** Layers → Wind: none, the wind near the ground, or the wind from the ground to about 12 km (see wind.js). */
export const CLOUD_MODES = ['off', 'layered', 'surface'];
const CLOUD_LABELS = { off: 'Off', layered: 'Layered', surface: 'Surface' };
export const WIND_MODES = ['off', 'surface', 'all'];
const WIND_LABELS = { off: 'Off', surface: 'Surface', all: 'All Heights' };

/** The Vite + React starter's page colour, used for the Solid background. */
export const SOLID_BACKGROUND = '#242424';

/**
 * Options → View, in list order. Normal and the 3D views are windowed; the
 * rest are XR sessions. Phones get the phone views, headsets the HMD one.
 */
export const VIEWS = ['normal', 'sbs', 'sbsFull', 'hmd', 'phoneAR', 'phoneViewer'];
export const XR_VIEWS = ['hmd', 'phoneAR', 'phoneViewer'];
/** The windowed stereo views (see SideBySide.jsx): 3D Depth and 3D Convergence set their eyes. */
export const SCREEN_STEREO_VIEWS = ['sbs', 'sbsFull'];
const VIEW_LABELS = {
  normal: 'Normal',
  sbs: '3D: SBS (Half)',
  sbsFull: '3D: SBS (Full)',
  hmd: 'XR: HMD Stereo',
  phoneAR: 'XR: Phone AR',
  phoneViewer: 'XR: Phone Viewer',
};
export const VIEW_ICONS = { normal: 'monitor', sbs: 'monitorSbs', sbsFull: 'monitorSbsFull', hmd: 'vr', phoneAR: 'phone', phoneViewer: 'phoneViewer' };

/**
 * The views this device can show. `env`: { phone, headset, xrSupported }.
 * A headset browser's own window can't show 3D: SBS usefully, so not there.
 */
export function availableViews(env) {
  return VIEWS.filter((view) => {
    if (SCREEN_STEREO_VIEWS.includes(view)) return !env.headset;
    if (view === 'hmd') return !env.phone && env.xrSupported;
    if (view === 'phoneAR' || view === 'phoneViewer') return env.phone;
    return true;
  });
}

/**
 * A label's setting name and its value, split at the first ": ". The panels
 * draw the name on the left and the value against the right edge.
 */
export function splitLabel(label) {
  const at = label.indexOf(': ');
  return at < 0 ? { name: label, value: '' } : { name: label.slice(0, at), value: label.slice(at + 2) };
}

export const PICK_PREFIX = 'pick:';
/** A saved location's X: `unsave:<index>` takes it out of the list. */
export const UNSAVE_PREFIX = 'unsave:';
export const SEARCH_FINDING = 'Finding…';
export const SEARCH_NONE = 'Nothing Found';
export const SEARCH_LISTENING = 'Listening…'; // (the microphone's on: a place said is searched for)
export const SEARCH_UNHEARD = 'Nothing Heard';
export const SEARCH_STATUSES = [SEARCH_FINDING, SEARCH_NONE, SEARCH_LISTENING, SEARCH_UNHEARD];
export const SEARCH_VOICE = 'search:voice'; // the microphone button, beside the search field (windowed, where the browser recognizes speech)
// the search field: its text as typed ("searchText:<text>"), and Enter
const SEARCH_TEXT_PREFIX = 'searchText:';
export const searchTextId = (text) => `${SEARCH_TEXT_PREFIX}${text}`;
export const parseSearchText = (id) => (id?.startsWith(SEARCH_TEXT_PREFIX) ? id.slice(SEARCH_TEXT_PREFIX.length) : null);
export const SEARCH_SUBMIT = 'search:submit';

/** Layers → Detail: how fine the tiles are drawn (a texel at most 1.5 px at 100%); less is faster. */
export const DETAIL = Object.freeze({ min: 0.25, max: 2, step: 0.25, default: 1 });
/** Layers → Temperature Saturation: how much of the temperature's colour the wind and the clouds show, none (grey wind, white clouds) to all. */
/** Layers → Redshift: none of it to begin with, the stars' and galaxies' own colours. */
export const REDSHIFT = Object.freeze({ min: 0, max: 1, step: 0.05, default: 0 });
/** Layers → CMB Brightness: the microwave background behind all that's in Space, none to begin with. */
export const CMB = Object.freeze({ min: 0, max: 1, step: 0.05, default: 0 });
export const TEMPERATURE_SATURATION = Object.freeze({ min: 0, max: 1, step: 0.05, default: 0.45 });
/** Layers → Tile Memory: how many tiles are kept loaded at most. */
export const TILE_MEMORY = Object.freeze({ min: 150, max: 1200, step: 50, default: 450 });

/** Accessibility → Volume: the interface's sounds (the menu tick), 0 (off) to 100%. */
export const VOLUME = Object.freeze({ min: 0, max: 1, step: 0.1, default: 1 });
/** Accessibility → Vibration: every buzz's strength, 0 (off) to 200% (above 100%: stronger, up to the controller's most; as in grid-game-threejs). */
export const VIBRATION = Object.freeze({ min: 0, max: 2, step: 0.1, default: 1 });

/** Accessibility → Text Size: a multiplier on the panels' text and icons and the labels of places, stars…, 75% to 200% (as in grid-game-threejs). */
export const TEXT_SIZE = Object.freeze({ min: 0.75, max: 2, step: 0.25, default: 1 });

/** Controls → Gyro Sensitivity: how far the view turns for a turn of the controller (as archery-threejs's). */
export const GYRO_SENSITIVITY = Object.freeze({ min: 0.25, max: 3, step: 0.25, default: 1 });

/** `value` within `spec` ({ min, max, step, default }), snapped to its steps. */
export function snapToSlider(spec, value) {
  const n = value == null || value === '' ? NaN : Number(value); // (nothing saved: the default, not 0)
  const v = Math.min(spec.max, Math.max(spec.min, Number.isFinite(n) ? n : spec.default));
  return +(Math.round(v / spec.step) * spec.step).toFixed(4);
}

const SLIDE_PREFIX = 'slide:';
const SLIDE_END_PREFIX = 'slideEnd:';
/** The id a slider sends to set `value`: "slide:<id>=<value>" (a pointer's press or drag, the gaze's stare). */
export const slideId = (id, value) => `${SLIDE_PREFIX}${id}=${value}`;
/** A "slide:<id>=<value>" id's { id, value }, or null for any other id. */
export function parseSlide(slide) {
  if (!slide?.startsWith(SLIDE_PREFIX)) return null;
  const [id, value] = slide.slice(SLIDE_PREFIX.length).split('=');
  return { id, value: Number(value) };
}
/** The id a slider sends when it's let go ("slideEnd:<id>"), and back: the slider's id, or null. */
export const slideEndId = (id) => `${SLIDE_END_PREFIX}${id}`;
export const parseSlideEnd = (id) => (id?.startsWith(SLIDE_END_PREFIX) ? id.slice(SLIDE_END_PREFIX.length) : null);

/** Display → 3D Depth: the eyes' separation, a share of the usual 64 mm, 0 (flat) to 200%. */
export const STEREO_DEPTH = Object.freeze({ min: 0, max: 2, step: 0.1, default: 1 });

/**
 * Display → 3D Convergence: how far away, in metres, things sit at the
 * screen's depth; nearer ones come out of it, farther ones go behind.
 */
export const STEREO_CONVERGENCE = Object.freeze({ min: 0.5, max: 20, step: 0.5, default: 10 });

const percent = (v) => `${Math.round(v * 100)}%`;
/** Display → Field of View (degrees, top to bottom): the window's camera's. Past FLAT_MAX the view's bent (wideView.js), which the 3D views don't do. */
export const FOV = Object.freeze({ min: 20, max: 360, step: 5, default: 60 });
const metres = (v) => `${v.toFixed(1)} m`;

/**
 * A dropdown: the button shows the current choice, and when it is open
 * (in `state.dropdowns`), lists every choice beneath it. `choices`:
 * [{ value, label, icon?, disabled?, title?, remove? }]. Choosing one sends "pick:<id>:<index>".
 * `remove`: { id, title }, an X at its right end, pressed by itself (as physics-sandbox-threejs's imported models).
 */
/** "the Moon", or another world's name (bodies.js), for a sentence. */
const RINGED = new Set(['jupiter', 'saturn', 'uranus', 'neptune']);
/** World `w`'s icon: the Sun, a planet in its ring, or without one, a moon's crescent; Space's stars. */
const worldIcon = (w) => (w === SKY ? 'skybox' : w.id === 'sun' ? 'sun' : planetOf(w) ? 'moon' : RINGED.has(w.id) ? 'world' : 'planet');
const worldName = (id) => (id === 'moon' || !BODIES[id] ? 'the Moon' : BODIES[id].name);

function dropdown(state, id, choices, current) {
  return {
    open: state.dropdowns.includes(id),
    options: choices.map((choice, i) => ({ ...choice, id: `${PICK_PREFIX}${id}:${i}`, selected: choice.value === current })),
  };
}

/** Whether the mouse is over a windowed panel: the keys that move you work the panel instead (see useMenuKeys in App.jsx, DesktopControls). */
export const menuPointer = { over: false };
/**
 * The windowed panel, for the gamepad (gamepad.js): `open` (Options is), `act(action, { repeat,
 * release })` steps through it as the keys do ('up' | 'down' | 'left' | 'right' | 'press' |
 * 'back'), `select(id)` presses a control by id (MENU_TOGGLE: Start). Set by App.jsx.
 */
export const menuNav = { open: false, act: null, select: null };

/**
 * What can be focused in `panel` (for the thumbsticks: see Grab.jsx), top to
 * bottom as drawn: its toggle button, and open, its items, the settings of
 * its open groups and the choices of its open dropdowns, each { id, parent
 * (the open group or dropdown it's in, or null), row, x (where it's drawn: see
 * stepCell), slider? }. Disabled ones are skipped.
 */
export function focusables(panel) {
  const out = [{ id: panel.toggle.id, parent: null, row: 0, x: 0 }];
  let row = 0;
  if (!panel.open) return out;
  const walk = (items, parent) => {
    for (const item of items) {
      if (item.row) {
        row++; // (side by side: left, then right)
        item.row.forEach((half, x) => !half.disabled && out.push({ id: half.id, parent, row, x }));
        continue;
      }
      if (item.well) for (const href of Object.values(item.links ?? {})) out.push({ id: `${LINK_PREFIX}${href}`, parent, row: ++row, x: 0 });
      if (item.disabled || item.well) continue; // (a well's for reading, not pressing, but for its links)
      out.push({ id: item.id, parent, row: ++row, x: 0, slider: item.slider });
      if (item.dropdown?.open) {
        const cols = item.dropdown.wide ? 1 : 2; // (as XRMenuPanel.jsx lays them out)
        item.dropdown.options.forEach((option, i) => {
          if (option.disabled) return;
          const at = { parent: item.id, row: row + 1 + Math.floor(i / cols), x: i % cols };
          out.push({ id: option.id, ...at });
          if (option.remove) out.push({ id: option.remove.id, ...at, x: at.x + 0.5 }); // (its X, to its right)
        });
        row += Math.ceil(item.dropdown.options.length / cols);
      }
      if (item.group?.open) walk(item.group.items, item.id);
    }
  };
  walk(panel.items, null);
  return out;
}

/** The innermost level open in `panel` (an open dropdown, else the open group it would be in): its button's id; null if there's none. */
export function openLevel(panel) {
  const within = (items) => {
    for (const item of items) {
      if (item.group?.open) return within(item.group.items) ?? item.id;
      if (item.dropdown?.open) return item.id;
    }
    return null;
  };
  return within(panel.items);
}

export { stepCell } from './stepCell.js'; // (threejs-ui's)

/** Every setting in `items`, the ones inside groups (and side by side in a row) included. */
export function settingItems(items) {
  return items.flatMap((item) => (item.group ? settingItems(item.group.items) : item.row ?? [item]));
}

/** The dropdown choice a "pick:<id>:<index>" id names, from `items`: { id, value } or null. */
export function pickedChoice(items, pickId) {
  const [id, index] = pickId.slice(PICK_PREFIX.length).split(':');
  const option = settingItems(items).find((item) => item.id === id)?.dropdown?.options[Number(index)];
  return option && !option.disabled ? { id, value: option.value } : null;
}

/**
 * Items: the groups Location, Layers, Controls, Display, Accessibility and About, { id, label, icon, group: { open, items } },
 * which, when open (in `state.groups`), list their settings beneath, indented like
 * a dropdown's choices. Settings: { id, label ("Name: Value", see splitLabel),
 * icon, disabled?, title?, dropdown?, slider? }. `slider`: { min, max, step, value }. `dropdown`: { open, options: [{ id,
 * label, value, selected, icon?, disabled?, title? }] }, drawn with a chevron at the
 * far right and, when open, its options beneath. `env`: { passthroughAvailable,
 * views (available), phone, checking, gyro: { supported, name, status } }.
 */
export function menuItems(state, env) {
  const settings = settingsById(state, env);
  // (an array among `ids`: those settings side by side, in a row)
  const group = (id, label, icon, ids) => ({
    id,
    label,
    icon,
    group: { open: state.groups.includes(id), items: ids.map((setting) => (Array.isArray(setting) ? { id: setting.join('+'), row: setting.map((s) => settings[s]) } : settings[setting])) },
  });
  // Controls: the gyro's settings, then a drawing of what the input last touched does (controlsGuide.js)
  const input = env.input ?? 'mk';
  const controlsOpen = state.groups.includes('controls');
  const controls = group('controls', 'Controls', 'controls', ['orbit', 'gamepad', 'gyroTurning', 'findGyro', 'gyroSensitivity', ...CAMERA_ITEMS]);
  controls.group.guide = controlsOpen ? controlsGuide(input, controlsFor(state.realScale, state.orbit === 'object')) : null;
  return [
    // (at the Moon or another world, only what's there: its own maps, none of the Earth's layers; Search finds every world's names, and the Earth's places)
    // (in Space, its maps are its Imagery)
    ...(state.body === 'sky'
      ? [
          group('location', 'Location', 'location', ['locationInfo', 'world', 'search', 'savedLocations', 'saveLocation']),
          group('map', 'Layers', 'layers', ['skyMap', 'stars3d', 'galaxyModel', 'galaxies', 'quasars', 'cosmicFlows', 'redshift', 'cmb', 'locationMarkers', 'constellations', 'minimap', 'tileStatus', 'detail', 'clearCache']),
        ]
      : state.body === 'sun'
      ? [
          group('location', 'Location', 'location', ['locationInfo', 'world', 'search', 'savedLocations', 'saveLocation']),
          group('map', 'Layers', 'layers', ['worldImagery', 'solarMotion', 'solarFeatures', 'skyMap', 'locationMarkers', 'constellations', 'minimap', 'tileStatus', 'clearCache']),
        ]
      : state.body && state.body !== 'earth'
      ? [
          group('location', 'Location', 'location', ['locationInfo', 'world', 'search', 'savedLocations', 'saveLocation']),
          group('map', 'Layers', 'layers', ['worldImagery', 'skyMap', 'terrain', 'lighting', 'locationMarkers', 'constellations', 'minimap', 'tileStatus', 'detail', 'tileMemory', 'clearCache']),
        ]
      : [
          group('location', 'Location', 'location', ['locationInfo', 'world', 'search', 'savedLocations', 'saveLocation', ['myLocation', 'approximate']]),
          group('map', 'Layers', 'layers', ['imagery', 'skyMap', 'terrain', 'buildings', 'locationMarkers', 'borders', 'clouds', 'cloudMotion', 'rain', 'wind', 'temperatureSaturation', 'auroras', ...(MAGNETIC.offered ? ['magneticField'] : []), 'lighting', 'nightLights', 'constellations', 'minimap', 'tileStatus', 'detail', 'tileMemory', 'clearCache']),
        ]),
    controls,
    group('display', 'Display', 'display', ['theme', 'view', 'stereoDepth', 'stereoConvergence', 'background', 'vsync', 'xrResolution', 'fov', 'scaleMode']),
    group('accessibility', 'Accessibility', 'accessibility', ['volume', 'vibration', 'textSize', 'controllerGuide']),
    {
      // (read-only; its text can be selected, to copy the version)
      id: 'about',
      label: 'About',
      icon: 'about',
      group: { open: state.groups.includes('about'), items: [{ id: 'about:well', well: aboutRows(MENU_TITLE), links: env.inXR ? undefined : ABOUT_LINKS, selectable: true }] },
    },
    // at the foot, who to credit for what's showing (sources.js credits), read-only, in a well
    ...(state.creditsWell?.length ? [{ id: 'creditsWell', well: state.creditsWell }] : []),
  ];
}


/** Another world's Layers → Imagery: its own maps (sources.js WORLD_MAPS), the choice kept for each world. */
function worldImagery(state) {
  const id = WORLD_MAPS[state.body] ? state.body : 'moon';
  const maps = WORLD_MAPS[id];
  const map = worldMap(id, state.worldImagery);
  const only = Object.keys(maps).length < 2;
  return {
    id: 'worldImagery',
    label: `Imagery: ${map.label}`,
    icon: 'satellite',
    ...(only
      ? { disabled: true }
      : { dropdown: dropdown(state, 'worldImagery', Object.entries(maps).map(([value, m]) => ({ value, label: m.label, icon: 'satellite', title: m.about })), Object.keys(maps).find((k) => maps[k] === map)) }),
    title: `At ${worldName(id)}: ${map.about}${only ? ', the one there' : ''}`,
  };
}

const imageryIcon = (id) => (IMAGERY[id].group === 'photo' ? 'satellite' : 'map');

function settingsById(state, env) {
  const xrMissing = !env.views.some((view) => XR_VIEWS.includes(view));
  const screenStereo = SCREEN_STEREO_VIEWS.includes(state.view);
  const inXRView = XR_VIEWS.includes(state.view);
  const search = state.search ?? { text: '', status: null, results: [] };
  const saved = state.saved ?? []; // (the saved locations' names)
  const gyro = env.gyro ?? {}; // { supported (WebHID), name (the connected pad, or null), status }
  const noWebHID = "This browser can't read a gamepad's gyro (it needs WebHID: Chrome or Edge on a computer)";
  const items = [
    // --- Controls: what the right stick and right-drag turn the view round (gamepad.js's orbitMode), then a gamepad's gyro beside the right stick (gyro.js) ---
    {
      id: 'orbit',
      label: `Orbit: ${state.orbit === 'object' ? 'Object' : 'User'}`,
      icon: state.orbit === 'object' ? 'orbitObject' : 'orbitUser',
      disabled: inXRView,
      title: inXRView
        ? 'Not in XR'
        : state.orbit === 'object'
          ? 'The right stick and right-drag spin the world round its centre. Shift + right-drag: look round, on the spot. R3 or Select switches it'
          : 'The right stick and right-drag look round, where you stand. Shift + right-drag: spin the world round its centre. R3 or Select switches it'
    },
    gamepadItem(state.gamepad, env.gamepads, (choices, current) => dropdown(state, 'gamepad', choices, current), inXRView), // (gamepads.js)
    {
      id: 'gyroTurning',
      label: `Gyro Turning: ${state.gyroTurning ? 'On' : 'Off'}`,
      icon: state.gyroTurning ? 'gyroOn' : 'gyroOff',
      disabled: !gyro.supported || inXRView, // (on first, then Gyro Controller and Gyro Sensitivity)
      title: inXRView
        ? 'Not in XR: the headset turns you there'
        : gyro.name
          ? 'Turning the controller turns the view (left / right) and tilts it (up / down), as well as the right stick'
          : gyro.supported
            ? state.gyroTurning ? 'No gyro found yet: Gyro Controller picks one (a PlayStation, PS4-style or Switch Pro controller; not one in Xbox mode)' : 'Turn on, then Gyro Controller picks the gamepad (a PlayStation, PS4-style or Switch Pro controller; not one in Xbox mode)'
            : noWebHID,
    },
    {
      id: 'findGyro',
      label: gyro.name ? `Gyro Controller: ${gyro.name}` : gyro.status ? `Gyro Controller: ${gyro.status}` : 'Gyro Controller',
      icon: 'gyroOn',
      disabled: !gyro.supported || !state.gyroTurning || inXRView,
      title: !state.gyroTurning && gyro.supported
        ? 'Turn Gyro Turning on first'
        : gyro.supported
          ? "Browsers don't pass a gamepad's gyro on: click here and pick the controller (PlayStation 4 or 5, Switch Pro) to read it directly. Once picked, it's found again by itself"
          : noWebHID,
    },
    {
      id: 'gyroSensitivity',
      label: `Gyro Sensitivity: ${percent(state.gyroSensitivity)}`,
      icon: 'gyroOn',
      slider: { ...GYRO_SENSITIVITY, value: state.gyroSensitivity },
      disabled: !gyro.name || !state.gyroTurning || inXRView,
      title: !state.gyroTurning ? 'Turn Gyro Turning on first' : gyro.name ? 'How far the view turns for a turn of the controller (100%: as far)' : 'No gyro found in a gamepad',
    },
    // Camera, Camera Tracking (its panel), Head Tracking and Head Turning (eye/options.js; headView.js)
    ...cameraItems(state, env, (choices, current) => dropdown(state, 'camera', choices, current), {
      recentre: 'Set Home Position, in Camera Tracking',
    }).map((item) => (inXRView ? { ...item, disabled: true, dropdown: undefined, title: 'Not in XR: the headset follows your head there' } : item)),
    {
      id: 'stereoDepth',
      label: `3D Depth: ${percent(state.stereoDepth)}`,
      icon: 'stereoDepth',
      slider: { ...STEREO_DEPTH, value: state.stereoDepth },
      disabled: !screenStereo,
      title: screenStereo ? 'How far apart the eyes are: more for stronger 3D, 0% for flat' : 'Needs a 3D View Mode',
    },
    {
      id: 'stereoConvergence',
      label: `3D Convergence: ${metres(state.stereoConvergence)}`,
      icon: 'stereoConvergence',
      slider: { ...STEREO_CONVERGENCE, value: state.stereoConvergence },
      disabled: !screenStereo,
      title: screenStereo
        ? "The distance that sits at the screen's depth: nearer comes out of the screen, farther goes behind it"
        : 'Needs a 3D View Mode',
    },
    {
      id: 'fov',
      label: `Field of View: ${screenStereo ? Math.min(state.fov, FLAT_MAX) : state.fov}°`,
      icon: 'display',
      slider: screenStereo ? { ...FOV, max: FLAT_MAX, value: Math.min(state.fov, FLAT_MAX) } : { ...FOV, value: state.fov },
      disabled: inXRView,
      title: inXRView ? "XR views use the headset's or the viewer's own" : 'How much you see, measured top to bottom (side to side follows from the window’s shape): less magnifies; past 100° the view bends, till at 360° everything round you is in one disc',
    },
    // where you are: read-only, in a well (as grid-game-threejs's Debug → Performance)
    { id: 'locationInfo', well: state.locationInfo ?? [] },
    {
      id: 'search',
      label: search.status ? `Search: ${search.status}` : search.text ? `Search: ${search.text}` : 'Search Location',
      icon: 'search',
      search: { text: search.text, placeholder: 'Search Location', voice: env.voice ? { listening: search.status === SEARCH_LISTENING } : null },
      // the places found: one to a row (their names are long); choosing one flies there
      dropdown: search.results.length
        ? { open: true, wide: true, options: search.results.map((r, i) => ({ id: `${PICK_PREFIX}search:${i}`, value: i, label: r.name, icon: 'location' })) }
        : undefined,
      title: (env.voice ? 'Type a place and press Enter, or press the microphone and say it; ' : 'Type a place and press Enter; ') + 'choose one found to fly there, a red pin marking it. Finds the Earth’s places (OpenStreetMap), the other worlds by name, and the names on them (the IAU’s: seas, craters, mountains, valleys, landing sites…), and the sky’s stars, constellations, nebulae, galaxies and superclusters, flying to another world if need be',
    },
    // views kept in this browser (savedLocations.js): choosing one flies there
    {
      id: 'savedLocations',
      label: `Saved Locations: ${saved.length || 'None'}`,
      icon: 'bookmark',
      dropdown: saved.length ? { ...dropdown(state, 'savedLocations', saved.map((name, i) => ({ value: i, label: name, title: name, icon: 'location', remove: { id: `${UNSAVE_PREFIX}${i}`, title: `Delete ${name}` } })), state.savedHere ?? -1), wide: true } : undefined,
      disabled: !saved.length,
      title: saved.length ? 'Views you saved here: choose one to fly back to it (on whichever world)' : 'None yet: Save Location keeps the view you have',
    },
    {
      id: 'saveLocation',
      label: state.savedHere >= 0 ? 'Forget Location' : 'Save Location',
      icon: state.savedHere >= 0 ? 'bookmarkRemove' : 'bookmarkAdd',
      title: state.savedHere >= 0 ? 'Take the view you’re at out of Saved Locations' : 'Keep the view you have (where, how high, which way, the tilt) in Saved Locations, in this browser',
    },
    {
      id: 'myLocation',
      label: state.locating === 'device' ? 'Finding…' : 'My Location', // (half a row: no room for both)
      icon: 'myLocation',
      half: true, // (beside IP Location)
      title: 'Go to where this device is (it asks for permission to use its location)',
    },
    {
      id: 'approximate',
      label: state.locating === 'network' ? 'Finding…' : 'IP Location',
      icon: 'myLocation', // (the same arrow as My Location's)
      half: true,
      title: 'Go back to where you started: roughly where you are, from your IP address',
    },
    {
      id: 'scaleMode',
      label: `Scale: ${state.realScale ? '1:1' : 'Variable'}`,
      icon: 'realSize',
      title: state.realScale
        ? "1:1: the world kept at real size. The wheel (or in XR, the right stick) takes you toward or away from the ground you're looking at"
        : "Variable: scale the world with the wheel, or in XR both grips (the scale at the top, pressed: back to real size)",
    },
    {
      id: 'imagery',
      label: `Imagery: ${IMAGERY[state.imagery].label}`,
      icon: imageryIcon(state.imagery),
      dropdown: dropdown(
        state,
        'imagery',
        IMAGERY_IDS.map((id) => ({ value: id, label: IMAGERY[id].label, icon: imageryIcon(id) })),
        state.imagery,
      ),
      title: 'What covers the ground: satellite and aerial photos (Esri, USGS, Sentinel-2, NASA) or maps (street, topographic, ocean...)',
    },
    worldImagery(state),
    // where you are, among the worlds: choosing another flies there (flight.js BodyFlight), over the side facing you
    {
      id: 'world',
      label: `World: ${BODIES[state.body ?? 'earth']?.name ?? 'Earth'}`,
      icon: worldIcon(BODIES[state.body] ?? BODIES.earth),
      dropdown: dropdown(state, 'world', [...WORLDS, SKY].map((w) => ({ value: w.id, label: w.name, icon: worldIcon(w) })), state.body ?? 'earth'),
      title: 'Fly to another world, over the side of it facing you: the Sun, as it is now, the Moon, the planets (the giants over their clouds, with their rings) and some of their moons, and two asteroids; or Space, to go in among the stars, and the Sun in its middle. A click on a world in the sky flies there too, or on a constellation’s name, to it',
    },
    {
      id: 'terrain',
      label: `Terrain: ${state.terrain ? 'On' : 'Off'}`,
      icon: state.terrain ? 'terrainOn' : 'terrainOff',
      title: 'On: hills and mountains in relief, from elevation tiles. Off: the ground flat (fewer downloads)',
    },
    {
      id: 'buildings',
      label: `Buildings: ${state.buildings ? 'On' : 'Off'}`,
      icon: state.buildings ? 'buildingsOn' : 'buildingsOff',
      title: "OpenStreetMap's buildings as blocks, to their height (OpenFreeMap), within a few kilometres while you're low over the ground. Off: none (fewer downloads)",
    },
    {
      id: 'locationMarkers',
      label: `Location Markers: ${state.locationMarkers ? 'On' : 'Off'}`,
      icon: state.locationMarkers ? 'markersOn' : 'markersOff',
      title: "The names of places on the ground: countries and cities from high up, down to villages, peaks (with their heights) and waters near the ground (OpenStreetMap's, from OpenFreeMap); at the Moon or another world, the IAU's names of its seas, craters, mountains, valleys and landing sites, smaller ones as you go lower; at the Sun, the numbered sunspot regions; in Space, its bright stars, nebulae, clusters and galaxies, fainter ones as you go nearer; and the worlds and the Sun in the sky once they're small. Off: none",
    },
    {
      id: 'borders',
      label: `Country Borders: ${state.borders ? 'On' : 'Off'}`,
      icon: state.borders ? 'bordersOn' : 'bordersOff',
      title: "The lines between countries, on the ground (Natural Earth's, 1:10m)",
    },
    {
      id: 'clouds',
      label: `Clouds: ${CLOUD_LABELS[state.clouds ?? 'off']}`,
      icon: state.clouds && state.clouds !== 'off' ? 'cloudsOn' : 'cloudsOff',
      dropdown: dropdown(
        state,
        'clouds',
        CLOUD_MODES.map((mode) => ({ value: mode, label: CLOUD_LABELS[mode], icon: mode === 'off' ? 'cloudsOff' : 'cloudsOn' })),
        state.clouds ?? 'off',
      ),
      title:
        "The world's clouds as they are now, each at its height: NOAA's hourly mosaic of the geostationary satellites' infrared, and round you, finer (1 to 2 km, every 10 minutes), the satellite nearest overhead's own (GOES, Himawari or Meteosat). Layered: stacked layers you can fly under and through; Surface: one sheet over their tops (as osirisai.live draws them)",
    },
    {
      id: 'cloudMotion',
      label: `Cloud Time-Lapse: ${CLOUD_MOTIONS[state.cloudMotion ?? 'off'].label}`,
      icon: 'timeLapse',
      disabled: (state.clouds ?? 'off') === 'off',
      dropdown: dropdown(state, 'cloudMotion', Object.entries(CLOUD_MOTIONS).map(([value, m]) => ({ value, label: m.label, icon: 'timeLapse' })), state.cloudMotion ?? 'off'),
      title: (state.clouds ?? 'off') === 'off' ? 'Needs Clouds' : "The clouds of the last full hour there's data for, played over and over, each image fading into the next: the world's hourly, two of them; round you every 10 minutes, seven, joining in as they load",
    },
    {
      id: 'rain',
      label: `Precipitation: ${state.rain ? 'On' : 'Off'}`,
      icon: state.rain ? 'rainOn' : 'rainOff',
      title: "Rain and snow falling now (NOAA's GFS forecast for this hour), as a haze from the ground up toward the clouds: grey rain, darker as it's heavier, white snow; looking across it, thicker, as rain far off is",
    },
    {
      id: 'wind',
      label: `Wind: ${WIND_LABELS[state.wind ?? 'off']}`,
      icon: state.wind && state.wind !== 'off' ? 'windOn' : 'windOff',
      dropdown: dropdown(
        state,
        'wind',
        WIND_MODES.map((mode) => ({ value: mode, label: WIND_LABELS[mode], icon: mode === 'off' ? 'windOff' : 'windOn' })),
        state.wind ?? 'off',
      ),
      title:
        "The wind as it blows now (NOAA's GFS forecast for this hour), as see-through air with waves flowing through it with the wind, more opaque as it's stronger, coloured by its temperature (light blue cold, grey mild, orange warm): Surface, the wind 10 m up, on the ground; All Heights, that and a layer of air at each height up to about 12 km (the pressure levels to 200 hPa, the jet streams), each with its own wind",
    },
    {
      id: 'temperatureSaturation',
      label: `Temperature Saturation: ${percent(state.temperatureSaturation)}`,
      icon: 'temperature',
      slider: { ...TEMPERATURE_SATURATION, value: state.temperatureSaturation },
      disabled: state.clouds === 'off' && state.wind === 'off',
      title: state.clouds === 'off' && state.wind === 'off' ? 'Needs Clouds or Wind' : "How strongly the wind and the clouds are coloured by temperature (light blue cold, grey or white mild, orange warm): the wind's by the air's, the clouds' by their tops', as the satellites measure them",
    },
    {
      id: 'auroras',
      label: `Auroras: ${state.auroras ? 'On' : 'Off'}`,
      icon: state.auroras ? 'aurorasOn' : 'aurorasOff',
      title: "The northern and southern lights, as NOAA forecasts them for the next hour, glowing 100 to 300 km up: brighter where they're likelier to be seen (their curtains are made up). By day fainter, and from the ground not seen",
    },
    {
      id: 'magneticField',
      label: `Magnetic Field: ${state.magneticField ? 'On' : 'Off'}`,
      icon: state.magneticField ? 'magneticFieldOn' : 'magneticFieldOff',
      title: "The Earth's magnetic field as dashed lines, each dash lying as a compass free to tilt would, yellow where it's strongest, then red, violet and blue: along its field lines from far out, all round you nearer the ground (the measured IGRF-14 model; without the solar wind's pull on it)",
    },
    {
      id: 'lighting',
      label: `Lighting: ${state.lighting === 'overhead' ? 'Overhead' : 'Sun'}`,
      icon: state.lighting === 'overhead' ? 'lightingOverhead' : 'sun',
      title: 'Sun: day and night as they are now. Overhead: every place lit from straight above, so all of the world is in daylight',
    },
    {
      id: 'nightLights',
      label: `Night Lights: ${state.nightLights ? 'On' : 'Off'}`,
      icon: state.nightLights ? 'nightLightsOn' : 'nightLightsOff',
      disabled: state.lighting === 'overhead',
      title: state.lighting === 'overhead' ? 'Needs Lighting: Sun (Overhead has no night)' : "Cities' lights glowing on the night side, over any imagery (NASA's Black Marble 2016)",
    },
    {
      id: 'skyMap',
      // (ESO Panorama is the Skybox's picture: but in Space, there only as Display → Background says)
      label: `${state.body === 'sky' ? 'Imagery' : 'Sky Map'}: ${(SKY_MAPS[state.skyMap] ?? SKY_MAPS.milkyWay).label}`,
      icon: 'skybox',
      dropdown: dropdown(
        state,
        'skyMap',
        Object.entries(SKY_MAPS).map(([value, m]) => ({ value, label: m.label, icon: 'skybox', title: skyMapOn(value) || state.body === 'sky' ? m.about : `${m.about}, while Display → Background is Skybox` })),
        state.skyMap ?? 'milkyWay',
      ),
      title: state.body === 'sky' || skyMapOn(state.skyMap) ? `The stars behind everything: ${(SKY_MAPS[state.skyMap] ?? SKY_MAPS.milkyWay).about}` : `The stars behind everything: ${SKY_MAPS.milkyWay.about}, while Display → Background is Skybox. The others show in place of any but Passthrough`,
    },
    {
      id: 'stars3d',
      label: `Milky Way Stars: ${state.stars3d ? 'On' : 'Off'}`,
      icon: state.stars3d ? 'stars3dOn' : 'stars3dOff',
      title: "The Milky Way's stars where they really are: from the middle, zoom out to leave the Sun behind and go among them, the sky fading as you do. Drag to go round the Sun, or click a star's name to fly to it",
    },
    // --- the Sun's (solar.js) ---
    {
      id: 'solarMotion',
      label: `Time-Lapse: ${SOLAR_MOTIONS[solarMotion(state)].label}`,
      icon: 'timeLapse',
      dropdown: dropdown(state, 'solarMotion', Object.entries(SOLAR_MOTIONS).map(([value, m]) => ({ value, label: m.label, icon: 'timeLapse', ...(m.days && !worldMap('sun', state.worldImagery).archive && { disabled: true, title: 'Only the past day of Sunspots pictures is kept where a page may read it' }) })), solarMotion(state)),
      title: "The Sun's pictures of the last hours or days played over and over: what's loaded so far, finer the longer you watch. The corona and prominences are drawn all round, from every picture there is, each at the angle it was seen from. The lengths share their pictures, kept on this device (3 Hours about 20 MB to fetch, 30 Days about 300 MB)",
    },
    {
      id: 'solarFeatures',
      label: `Solar Features: ${state.solarFeatures ? 'On' : 'Off'}`,
      icon: state.solarFeatures ? 'solarFeaturesOn' : 'solarFeaturesOff',
      title: "What's what, as NOAA's computers tell it, each kind drawn from the light that shows it best: active regions as golden loops, prominences and filaments as cool red gas, coronal holes dark, flares bright; the biggest prominences named. With a Time-Lapse of hours they change with it (up to about 40 MB more); of days, for which there are no maps, the latest stay on and turn with the Sun",
    },
    {
      id: 'galaxyModel',
      label: `Milky Way Model: ${state.galaxyModel ? 'On' : 'Off'}`,
      icon: state.galaxyModel ? 'galaxyOn' : 'galaxyOff',
      disabled: !state.stars3d,
      title: state.stars3d ? 'The whole Milky Way as a soft glow, coming in as the Sky Map fades on leaving the Sun: a model, from the measured arms, bar and disc, for what no survey has star by star (its far side is a guess)' : 'Needs Milky Way Stars',
    },
    {
      id: 'galaxies',
      label: `Galaxies: ${state.galaxies ? 'On' : 'Off'}`,
      icon: state.galaxies ? 'galaxiesOn' : 'galaxiesOff',
      disabled: !state.stars3d,
      title: state.stars3d ? 'The galaxies round the Milky Way where they really are: zoom out past its edge to go among them, or click a name to fly there; further out, the cosmic web: up to 1.5 million of them in threads and clusters round great voids, drawn brighter where they are crowded, its superclusters, voids and clusters named' : 'Needs Milky Way Stars',
    },
    {
      id: 'quasars',
      label: `Quasars: ${state.quasars ? 'On' : 'Off'}`,
      icon: state.quasars ? 'quasarsOn' : 'quasarsOff',
      disabled: !(state.stars3d && state.galaxies),
      title: state.stars3d && state.galaxies ? "Past the cosmic web, galaxies whose central black holes blaze: zoom on out, to nearly 30 billion light years, or click a name to fly there. 300,000 of them, where they'd be today, their distances rough; a line through some shows the way their jets point, where that's measured (its tilt an estimate, its length not to scale): mostly at us, as those look the brightest" : 'Needs Milky Way Stars and Galaxies',
    },
    {
      id: 'cosmicFlows',
      label: `Cosmic Flows: ${state.cosmicFlows ? 'On' : 'Off'}`,
      icon: state.cosmicFlows ? 'cosmicFlowsOn' : 'cosmicFlowsOff',
      disabled: !(state.stars3d && state.galaxies),
      title: state.stars3d && state.galaxies ? "The way galaxies stream, beyond being carried apart as space grows: out of the voids and toward the great crowds of them, whose pull it is. Zoom out past 50 million light years; the lines go on to about 900 million. Glints run the way they go, much sped up; blue slow (100 km/s), green, gold fast (700 km/s). Worked out from where the galaxies are" : 'Needs Milky Way Stars and Galaxies',
    },
    {
      id: 'redshift',
      label: `Redshift: ${state.redshift ? percent(state.redshift) : 'Off'}`,
      icon: 'redshift',
      slider: { ...REDSHIFT, value: state.redshift },
      disabled: !state.stars3d,
      title: state.stars3d ? "How strongly the stars and galaxies are coloured by the measured shift of their light: red going away from us, deeper the faster (the far galaxies, as space grows), blue coming toward us, white neither, dim grey not measured. As seen from the Sun, on a scale made to be seen: a star's real shift is too small for an eye" : 'Needs Milky Way Stars',
    },
    {
      id: 'cmb',
      label: `CMB Brightness: ${state.cmb ? percent(state.cmb) : 'Off'}`,
      icon: 'cmb',
      slider: { ...CMB, value: state.cmb },
      disabled: state.skyMap === 'cmb',
      title: state.skyMap === 'cmb' ? 'Imagery shows it already' : "The cosmic microwave background, the oldest light there is, behind everything in Space however far out you are, as ESA's Planck mapped it: a hair cooler (blue) or warmer (red) from place to place",
    },
    {
      id: 'constellations',
      label: `Constellations: ${state.constellations ? 'On' : 'Off'}`,
      icon: state.constellations ? 'constellationsOn' : 'constellationsOff',
      title: "The constellations' figures and names, over the stars where they are now (with the Skybox background); out among the Milky Way Stars, their lines go from star to star where they really are",
    },
    {
      id: 'minimap',
      label: `Minimap: ${state.minimap ? 'On' : 'Off'}`,
      icon: state.minimap ? 'minimapOn' : 'minimapOff',
      title: "A small globe of the world you're at, in the window's bottom-left corner: turned as the world is, a dot where you are and an arrow the way you face (in Space, the stars round you, a ring round what's ahead). Drag it to go round the world. In XR it's docked on the left controller: a grip takes it, as it does the panels",
    },
    {
      id: 'detail',
      label: `Detail: ${percent(state.detail)}`,
      icon: 'detail',
      slider: { ...DETAIL, value: state.detail },
      title: 'How sharp the ground is drawn: more loads finer tiles further off; less is faster',
    },
    {
      id: 'tileMemory',
      label: `Tile Memory: ${state.tileMemory} tiles`,
      icon: 'memory',
      slider: { ...TILE_MEMORY, value: state.tileMemory },
      title: 'How many tiles are kept loaded (about 0.4 MB of graphics memory each): more means fewer reloads looking back',
    },
    { id: 'clearCache', label: state.cacheCleared ? 'Clear Tile Cache: Cleared' : 'Clear Tile Cache', icon: 'delete', title: 'Forget the tiles kept on this device (they download again as needed)' },
    {
      id: 'background',
      label: `Background: ${BACKGROUND_LABELS[state.background]}`,
      icon: state.background,
      disabled: state.body === 'sky',
      title: state.body === 'sky' ? 'Space has its own: Layers → Imagery, and CMB Brightness' : state.background !== 'passthrough' && skyMapOn(state.skyMap) ? `Layers → Sky Map (${SKY_MAPS[state.skyMap].label}) shows in its place` : undefined,
      dropdown: dropdown(
        state,
        'background',
        BACKGROUNDS.map((b) => {
          const unavailable = b === 'passthrough' && !env.passthroughAvailable;
          return {
            value: b,
            label: BACKGROUND_LABELS[b],
            icon: b, // (as the field shows it)
            disabled: unavailable,
            title: unavailable ? 'Passthrough needs an XR headset or a phone camera' : undefined,
          };
        }),
        state.background,
      ),
    },
    {
      id: 'theme', // (state.theme: the one shown, the system's light or dark until one's chosen)
      label: `Theme: ${themeLabel(state.theme)}`,
      icon: 'theme',
      title: "The menus' colours (until you choose, your system's light or dark)",
      dropdown: dropdown(state, 'theme', themeOptions(), state.theme),
    },
    {
      id: 'view',
      label: `View Mode: ${VIEW_LABELS[state.view]}`,
      icon: VIEW_ICONS[state.view],
      dropdown: dropdown(
        state,
        'view',
        VIEWS.map((view) => {
          const unavailable = !env.views.includes(view);
          return {
            value: view,
            label: VIEW_LABELS[view],
            icon: VIEW_ICONS[view],
            disabled: unavailable,
            title: unavailable ? viewUnavailableReason(view, env) : undefined,
          };
        }),
        state.view,
      ),
      title: xrMissing && !env.checking ? "WebXR isn't available here. Open the page in a headset browser over HTTPS for XR." : undefined,
    },
    {
      id: 'tileStatus',
      label: `Tile Status: ${state.tileStatus ? 'On' : 'Off'}`,
      icon: state.tileStatus ? 'tileStatusOn' : 'tileStatusOff',
      title: "An outline round each tile, on the ground and in the sky. The ground's tiles, and the Sky Map's: red for the coarsest zoom to green for the finest; while finer tiles load, a stretch in the next zoom's colour runs round it. Building tiles sky blue, marker tiles magenta, further in; a stretch runs round while one loads, dim while it's empty. What's loaded as several frames in time (Cloud Time-Lapse's images, the Sun's pictures) white, a square for each frame, the latest outermost and each further in the one before it. Click an Earth tile to ask for its finer tiles again (a load stalled)",
    },
    {
      id: 'vsync',
      label: `VSync: ${state.vsync ? 'On' : 'Off'}`,
      icon: state.vsync ? 'vsyncOn' : 'vsyncOff',
      title: 'On: a frame per display refresh. Off: frames as fast as they can be drawn (not in XR)',
    },
    {
      id: 'xrResolution',
      label: `XR Resolution: ${percent(state.xrResolution)}${state.xrResolutionActive != null && state.xrResolution !== state.xrResolutionActive ? ' (on release)' : ''}`,
      icon: 'xrResolution',
      slider: { ...XR_RESOLUTION, value: state.xrResolution },
      disabled: !inXRView,
      title: inXRView ? "The headset's resolution: lower draws faster" : 'Needs an XR View Mode',
    },
    {
      id: 'volume',
      label: `Volume: ${state.volume > 0 ? percent(state.volume) : 'Off'}`,
      icon: state.volume > 0 ? 'soundOn' : 'soundOff',
      slider: { ...VOLUME, value: state.volume },
      title: "The interface's sounds: a tick as a menu is pressed or stepped through",
    },
    {
      id: 'vibration',
      label: `Vibration: ${state.vibration > 0 ? percent(state.vibration) : 'Off'}`,
      icon: state.vibration > 0 ? 'vibrationOn' : 'vibrationOff',
      slider: { ...VIBRATION, value: state.vibration },
      title: "The controllers' buzz: taking hold of the world and the panels (above 100%: stronger)",
    },
    {
      id: 'textSize',
      label: `Text Size: ${percent(state.textSize)}`,
      icon: 'textSize',
      slider: { ...TEXT_SIZE, value: state.textSize },
    },
    {
      id: 'controllerGuide',
      label: `XR Control Guides: ${state.controllerGuide ? 'On' : 'Off'}`,
      icon: state.controllerGuide ? 'controllerGuideOn' : 'controllerGuideOff',
      title: "In XR, labels beside the controllers' buttons saying what they do",
    },
  ];
  return Object.fromEntries(items.map((item) => [item.id, item]));
}

/** Why this device can't show `view` (see availableViews). */
function viewUnavailableReason(view, env) {
  if (SCREEN_STEREO_VIEWS.includes(view)) return `A headset's browser can't show ${VIEW_LABELS[view]}`;
  if (view === 'phoneAR' || view === 'phoneViewer') return 'Needs a phone';
  if (env.phone) return 'Needs a headset';
  return env.checking ? 'Checking for WebXR…' : "WebXR isn't available here. Open the page in a headset browser over HTTPS for XR.";
}

/**
 * Every label the settings can show in this environment, so both panels can
 * size themselves to the widest one and not change width as values change.
 * (The groups' labels are short, so they don't set it; the panels also fit
 * the dropdowns' choices, two to a row.)
 */
function labelSets(env) {
  const labels = new Set();
  const sliderNames = new Set(); // (a slider's row is its label and a track)
  const halves = new Set(); // (a button half a row wide)
  const backgrounds = BACKGROUNDS.filter((b) => b !== 'passthrough' || env.passthroughAvailable);
  for (const flag of [false, true])
    for (const background of backgrounds)
      for (const view of env.views)
        for (const imagery of IMAGERY_IDS) {
          const state = { theme: 'light', realScale: flag, locating: flag ? 'device' : 'network', cacheCleared: flag, imagery, terrain: flag, buildings: flag, locationMarkers: flag, borders: flag, clouds: flag ? 'layered' : 'off', rain: flag, auroras: flag, magneticField: flag, wind: flag ? 'all' : 'off', temperatureSaturation: 1, lighting: flag ? 'overhead' : 'sun', nightLights: flag, constellations: flag, stars3d: flag, galaxyModel: flag, galaxies: flag, quasars: flag, cosmicFlows: flag, redshift: flag ? 1 : 0, cmb: flag ? 1 : 0, solarFeatures: flag, minimap: flag, detail: DETAIL.max, tileMemory: TILE_MEMORY.max, tileStatus: flag, volume: 1, vibration: 1, background, view, dropdowns: [], textSize: 1, controllerGuide: flag, vsync: flag, xrResolution: 1, xrResolutionActive: null, stereoDepth: 1, stereoConvergence: 10, gyroTurning: flag, gyroSensitivity: 1, orbit: flag ? 'object' : 'user' };
          for (const item of Object.values(settingsById(state, env))) {
            if (!item.label) continue; // (the location well: it wraps to the panel's width)
            if (item.half) {
              halves.add(item.label);
              continue;
            }
            labels.add(item.label);
            if (item.slider) sliderNames.add(splitLabel(item.label).name);
          }
        }
  for (const theme of THEMES) labels.add(`Theme: ${themeLabel(theme)}`);
  labels.add('Saved Locations: 100');
  for (const w of [...WORLDS, SKY]) labels.add(`World: ${w.name}`);
  for (const maps of Object.values(WORLD_MAPS)) for (const m of Object.values(maps)) labels.add(`Imagery: ${m.label}`);
  for (const m of Object.values(CLOUD_MOTIONS)) labels.add(`Cloud Time-Lapse: ${m.label}`);
  for (const m of Object.values(SOLAR_MOTIONS)) labels.add(`Time-Lapse: ${m.label}`);
  for (const m of Object.values(SKY_MAPS)) labels.add(`Sky Map: ${m.label}`); // (in Space, "Imagery: …": shorter)
  labels.add('Forget Location');
  labels.add(`Search: ${SEARCH_FINDING}`);
  labels.add(`Search: ${SEARCH_NONE}`);
  labels.add(`Search: ${SEARCH_LISTENING}`);
  labels.add(`Search: ${SEARCH_UNHEARD}`);
  labels.add(`Text Size: ${percent(TEXT_SIZE.max)}`);
  labels.add(`Vibration: ${percent(VIBRATION.max)}`);
  labels.add(`Volume: ${percent(VOLUME.max)}`);
  labels.add(`XR Resolution: ${percent(XR_RESOLUTION.max)} (on release)`);
  labels.add(`3D Depth: ${percent(STEREO_DEPTH.max)}`);
  labels.add(`3D Convergence: ${metres(STEREO_CONVERGENCE.max)}`);
  labels.add(`Field of View: ${FOV.max}°`);
  labels.add('Gyro Turning: Off');
  labels.add(`Gyro Sensitivity: ${percent(GYRO_SENSITIVITY.max)}`);
  labels.add('Camera: Integrated Camera'); // (a longer name's cut short)
  labels.add('Gamepad: Switch Pro Controller');
  labels.add('Gyro Controller: No Gyro in It');
  labels.add('Gyro Controller: PS4-Style Controller');
  for (const mode of WIND_MODES) labels.add(`Wind: ${WIND_LABELS[mode]}`);
  for (const mode of CLOUD_MODES) labels.add(`Clouds: ${CLOUD_LABELS[mode]}`);
  return { labels: [...labels], sliderNames: [...sliderNames], halves: [...halves] };
}

export const possibleLabels = (env) => labelSets(env).labels;
/** The names of the sliders among possibleLabels: the windowed panel sizes their rows with a track. */
export const possibleSliderNames = (env) => labelSets(env).sliderNames;
/** The labels of the buttons two to a row (My Location, IP Location): the panels fit two of the widest side by side. */
export const possibleHalves = (env) => labelSets(env).halves;
