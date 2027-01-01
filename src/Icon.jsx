import themeSvg from 'lineicons/assets/svgs/regular/colour-palette-3.svg?raw';
import themeLightSvg from 'lineicons/assets/svgs/regular/sun-1.svg?raw';
import themeDarkSvg from 'lineicons/assets/svgs/regular/moon-half-right-5.svg?raw';
import themeGreenSvg from 'lineicons/assets/svgs/regular/leaf-1.svg?raw';
import themePinkSvg from 'lineicons/assets/svgs/regular/heart.svg?raw';
import globe from 'lineicons/assets/svgs/regular/globe-1.svg?raw';
import picture from 'lineicons/assets/svgs/regular/gallery.svg?raw';
import gear from 'lineicons/assets/svgs/regular/gear-1.svg?raw';
import chevronDown from 'lineicons/assets/svgs/regular/chevron-down.svg?raw';
import chevronUp from 'lineicons/assets/svgs/regular/chevron-up.svg?raw';
import check from 'lineicons/assets/svgs/regular/check.svg?raw';
import gamepad from 'lineicons/assets/svgs/regular/game-pad-modern-1.svg?raw';
import volume from 'lineicons/assets/svgs/regular/volume-high.svg?raw';
import volumeMute from 'lineicons/assets/svgs/regular/volume-mute.svg?raw';
import xmark from 'lineicons/assets/svgs/regular/xmark.svg?raw';
import trash from 'lineicons/assets/svgs/regular/trash-3.svg?raw';
import layers from 'lineicons/assets/svgs/regular/layers-1.svg?raw';
import cloud from 'lineicons/assets/svgs/regular/cloud-2.svg?raw';
import bulb from 'lineicons/assets/svgs/regular/bulb-2.svg?raw';
import mapMarker from 'lineicons/assets/svgs/regular/map-marker-1.svg?raw';
import bookmark from 'lineicons/assets/svgs/regular/bookmark-1.svg?raw';
import mapPin from 'lineicons/assets/svgs/regular/map-pin-5.svg?raw';
import locationArrow from 'lineicons/assets/svgs/regular/location-arrow-right.svg?raw';
import searchPlus from 'lineicons/assets/svgs/regular/search-plus.svg?raw';
import search from 'lineicons/assets/svgs/regular/search-1.svg?raw';
import microphone from 'lineicons/assets/svgs/regular/microphone-1.svg?raw';
import mountains from 'lineicons/assets/svgs/regular/mountains-2.svg?raw';
import buildings from 'lineicons/assets/svgs/regular/buildings-1.svg?raw';
import ruler from 'lineicons/assets/svgs/regular/ruler-1.svg?raw';
import database from 'lineicons/assets/svgs/regular/database-2.svg?raw';
import gauge from 'lineicons/assets/svgs/regular/gauge-1.svg?raw';

// Lineicons ship with a fixed fill; recolour to follow the surrounding text.
// (Sized by the CSS: --ui-icon, threejs-ui.)
const recolour = (svg) =>
  svg
    .replace(/fill="#323544"/g, 'fill="currentColor"')
    .replace(/\swidth="\d+"\sheight="\d+"/, ' width="1.25em" height="1.25em" aria-hidden="true"');

import mouse from 'lineicons/assets/svgs/regular/mouse-2.svg?raw';
import { orbitObject, orbitUser } from './orbitIcons.js';
import { cameraIcons } from './eye/icons.js';

// The free Lineicons set has no VR headset (its "oculus" icon is the brand
// wordmark), so it's drawn to match: 24px grid, 1.5px
// rounded strokes.
const headset = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M5.5 7h13A2.5 2.5 0 0 1 21 9.5v5a2.5 2.5 0 0 1-2.5 2.5h-3.13a1.5 1.5 0 0 1-1.3-.76l-.77-1.35a1.5 1.5 0 0 0-2.6 0l-.77 1.35a1.5 1.5 0 0 1-1.3.76H5.5A2.5 2.5 0 0 1 3 14.5v-5A2.5 2.5 0 0 1 5.5 7Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
<path d="M3 11.5H1.75M21 11.5h1.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;

// Solid background: a filled rectangle, as in grid-game-threejs
const solid = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<rect x="2.75" y="5" width="18.5" height="14" rx="1.5" fill="currentColor" fill-opacity="0.35" stroke="currentColor" stroke-width="1.5"/>
</svg>`;

// View Mode icons, drawn to match: a screen, the screen split in two,
// the screen in rows, a phone, and a phone turned sideways in a viewer (two lenses)
const monitor = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<rect x="2.75" y="4.25" width="18.5" height="12" rx="1.75" stroke="currentColor" stroke-width="1.5"/>
<path d="M12 16.25v3.5M8.5 19.75h7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;

// Display: the screen, as Normal view's
const display = monitor;

const monitorSbs = monitor.replace(
  '</svg>',
  `<path d="M12 6v8.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
<circle cx="7.4" cy="10.25" r="1.4" fill="currentColor"/>
<circle cx="16.6" cy="10.25" r="1.4" fill="currentColor"/>
</svg>`,
);

// 3D: SBS (Full): the split screen with a whole, unsqueezed eye in each half
const monitorSbsFull = monitor.replace(
  '</svg>',
  `<path d="M12 6v8.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
<circle cx="7.4" cy="10.25" r="2.4" stroke="currentColor" stroke-width="1.5"/>
<circle cx="16.6" cy="10.25" r="2.4" stroke="currentColor" stroke-width="1.5"/>
</svg>`,
);

// 3D Depth: two frames offset, one before the other (the two eyes' views), as grid-game-threejs draws it
const stereoDepth = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M4.57 7.87H14.48V17.78H4.57Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
<path d="M9.52 7.87V5.4H19.43V15.3H14.48" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" stroke-opacity="0.55"/>
</svg>`;

// 3D Convergence: two eyes' lines of sight meeting at a point, as grid-game-threejs draws it
const stereoConvergence = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<circle cx="6.63" cy="18.19" r="1.44" stroke="currentColor" stroke-width="1.5"/>
<circle cx="17.37" cy="18.19" r="1.44" stroke="currentColor" stroke-width="1.5"/>
<path d="M7.25 16.54 12 5.81l4.75 10.73" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="12" cy="5.81" r="1.03" fill="currentColor"/>
</svg>`;

const phone = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<rect x="6.75" y="2.75" width="10.5" height="18.5" rx="2" stroke="currentColor" stroke-width="1.5"/>
<path d="M10.75 18.25h2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;

const phoneViewer = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<rect x="2.75" y="6.75" width="18.5" height="10.5" rx="2" stroke="currentColor" stroke-width="1.5"/>
<path d="M12 6.75v10.5" stroke="currentColor" stroke-width="1.5"/>
<circle cx="7.4" cy="12" r="2.1" stroke="currentColor" stroke-width="1.5"/>
<circle cx="16.6" cy="12" r="2.1" stroke="currentColor" stroke-width="1.5"/>
</svg>`;

// Controls: a gamepad, as grid-game-threejs's (its outline, D-pad and two buttons)
const controls = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M7.2 7.2h9.6l3.84 1.44 1.92 7.2-2.4 2.88-4.32-3.36H8.16l-4.32 3.36-2.4-2.88 1.92-7.2Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
<path d="M7.2 9.6v3.36M5.52 11.28h3.36" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
<circle cx="15.84" cy="10.32" r="1" fill="currentColor"/>
<circle cx="17.76" cy="12.48" r="1" fill="currentColor"/>
</svg>`;

// Accessibility: a figure with open arms, in a circle (grid-game-threejs's, drawn on this grid; the same in every project)
const accessibility = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<circle cx="12" cy="12" r="9.6" stroke="currentColor" stroke-width="1.5"/>
<circle cx="12" cy="6.5" r="1.5" fill="currentColor"/>
<path d="M6.25 9.6h11.5M12 9.6v4.3M9.1 18.7l2.9-4.8 2.9 4.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

// About: an i in a circle (the circle as Accessibility's; the same in every project)
const about = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<circle cx="12" cy="12" r="9.6" stroke="currentColor" stroke-width="1.5"/>
<circle cx="12" cy="7.5" r="1" fill="currentColor"/>
<path d="M12 11.1v5.9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;

// Text Size: a big A beside a small one (the same in every project)
const textSize = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M2.75 19.25 8 4.75l5.25 14.5M4.6 14.25h6.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M14.25 19.25 17.75 10l3.5 9.25M15.5 16.25h4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

// VSync, as in grid-game-threejs: a display with a frame edge running
// straight down it, or, off, torn: the edge jumping sideways halfway down
const vsyncOn = monitor.replace(
  '</svg>',
  `<path d="M10.5 6.75v7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`,
);
const vsyncOff = monitor.replace(
  '</svg>',
  `<path d="M9.5 6.75v3.5M13.5 10.25v3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
<path d="M6 10.25h12" stroke="currentColor" stroke-width="1" stroke-opacity="0.45" stroke-linecap="round"/>
</svg>`,
);

// XR Resolution: a pixel grid, its cells finer toward one corner (as in grid-game-threejs)
const xrResolution = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<rect x="3.75" y="3.75" width="16.5" height="16.5" rx="1.5" stroke="currentColor" stroke-width="1.5"/>
<path d="M12 3.75v16.5M3.75 12h16.5" stroke="currentColor" stroke-width="1.5"/>
<path d="M7.9 3.75V12M3.75 7.9H12" stroke="currentColor" stroke-width="1" stroke-opacity="0.6"/>
</svg>`;

// XR Control Guides: a gamepad, struck through when off
const controllerGuideOn = recolour(gamepad);
const controllerGuideOff = recolour(gamepad).replace(
  '</svg>',
  `<path d="M3.5 3.5 20.5 20.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`,
);

// Gyro Turning: a gamepad's outline with a turning arrow over it (archery-threejs's); struck through when off
const gyro = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M7.2 11.2h9.6l3.84 1.44 1.92 5.2-2.4 2.4-4.32-2.6H8.16l-4.32 2.6-2.4-2.4 1.92-5.2ZM6 6.5a8.5 5 0 0 1 12 0M18 6.5l.4-2.6M18 6.5l-2.6-.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** `svg` struck through, for an effect turned off. */
// Constellations: four stars joined by a figure's lines
const constellation = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M4.75 18 9.75 8.5l7 4.25 3-7.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" opacity="0.65"/>
<circle cx="4.75" cy="18" r="1.75" fill="currentColor"/><circle cx="9.75" cy="8.5" r="1.75" fill="currentColor"/><circle cx="16.75" cy="12.75" r="1.5" fill="currentColor"/><circle cx="19.75" cy="5.25" r="1.25" fill="currentColor"/>
</svg>`;

// Milky Way Stars: stars in a box seen in perspective
const stars3d = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M12 2.75 20 7.25v9.5l-8 4.5-8-4.5v-9.5z" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/>
<path d="M4 7.25l8 4.5 8-4.5M12 11.75v9.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" opacity="0.45"/>
<circle cx="12" cy="7" r="1.25" fill="currentColor"/><circle cx="7.5" cy="13.5" r="1.5" fill="currentColor"/><circle cx="9.5" cy="16.75" r="0.9" fill="currentColor"/><circle cx="16.5" cy="12.25" r="0.9" fill="currentColor"/><circle cx="15" cy="16" r="1.5" fill="currentColor"/>
</svg>`;

// Milky Way Model: two arms winding out of a bright middle
const galaxy = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M9.25 11.5C9.5 7.5 14.5 6 17.75 8.75c3.25 2.75 2.75 7.5-.5 10.25M14.75 12.5c-.25 4-5.25 5.5-8.5 2.75C3 12.5 3.500 7.750 6.750 5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="12" cy="12" r="2" fill="currentColor"/>
</svg>`;

// Galaxies: three of them, seen at different tilts
const galaxies = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<ellipse cx="9" cy="15" rx="6.5" ry="2.75" transform="rotate(-28 9 15)" stroke="currentColor" stroke-width="1.5"/><circle cx="9" cy="15" r="1.25" fill="currentColor"/>
<ellipse cx="17.25" cy="6.5" rx="3.75" ry="1.75" transform="rotate(35 17.25 6.5)" stroke="currentColor" stroke-width="1.25"/><circle cx="17.25" cy="6.5" r="0.75" fill="currentColor"/>
<circle cx="6" cy="5.5" r="1.25" fill="currentColor"/><circle cx="19" cy="17" r="1.25" fill="currentColor"/>
</svg>`;

// Redshift: something going away, its light's waves drawn out
const redshift = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<circle cx="6" cy="6.5" r="2.5" fill="currentColor"/><path d="M11.5 6.5h8.750M17 3.250l3.250 3.250L17 9.750M2.5 17c.7-4 1.8-4 2.5 0s1.8 4 2.5 0c.9-4 2.4-4 3.5 0s2.9 4 4.250 0c1.600-4 4.4-4 6.250 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

// Quasars: a glowing disc round a black hole, a jet out of each side
const quasars = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<ellipse cx="12" cy="12" rx="8.5" ry="3" transform="rotate(-25 12 12)" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="12" r="2" fill="currentColor"/>
<path d="M10.5 8.75 7.75 2.75M13.5 15.25l2.75 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;

// Cosmic Flows: lines running together into a mass
const cosmicFlows = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<circle cx="18.5" cy="12" r="2.5" fill="currentColor"/>
<path d="M2.75 4.5c6 0 7.5 5 11.5 6M2.75 12h9.5M2.75 19.5c6 0 7.5-5 11.5-6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

// CMB Brightness: the whole sky's map, patches on it
const cmb = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<ellipse cx="12" cy="12" rx="9.5" ry="6.5" stroke="currentColor" stroke-width="1.5"/>
<circle cx="8" cy="10.25" r="1.5" fill="currentColor"/><circle cx="13" cy="8.75" r="1" fill="currentColor"/><circle cx="16.5" cy="11.5" r="1.75" fill="currentColor"/><circle cx="11.5" cy="13.25" r="1.25" fill="currentColor"/><circle cx="7.25" cy="14" r="0.75" fill="currentColor"/><circle cx="14.75" cy="15.5" r="0.75" fill="currentColor"/>
</svg>`;

// The Sun: a disc and its rays
const rays = (n, from, to) => Array.from({ length: n }, (_, i) => [Math.cos((2 * Math.PI * i) / n), Math.sin((2 * Math.PI * i) / n)]).map(([x, y]) => `M${(12 + x * from).toFixed(2)} ${(12 + y * from).toFixed(2)}L${(12 + x * to).toFixed(2)} ${(12 + y * to).toFixed(2)}`).join('');
const sunDisc = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<circle cx="12" cy="12" r="4.5" stroke="currentColor" stroke-width="1.5"/><path d="${rays(8, 7.25, 9.75)}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;

// Solar Features: the Sun's edge, a prominence arched over it, and two spots
const solarFeatures = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M2.75 17.5C5 13.500 8.250 11.500 12 11.500s7 2 9.250 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
<path d="M8.500 12C7.500 7.500 9.250 4 12 4s4.500 3.500 3.500 8" stroke="currentColor" stroke-width="1.500" stroke-linecap="round"/>
<circle cx="10" cy="16.25" r="1.25" fill="currentColor"/><circle cx="14.500" cy="17.500" r="1" fill="currentColor"/>
</svg>`;

// Time-Lapse: a clock face, an arrow running round it
// Temperature Saturation: a thermometer
const temperature = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M9.5 13.9V5.25a2.5 2.5 0 0 1 5 0v8.65a4.5 4.5 0 1 1-5 0z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="12" cy="17.5" r="1.75" fill="currentColor"/><path d="M12 16V9M18 6h2.5M18 9.5h2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;
// Lighting: Overhead: light falling on a world's top from straight above
const lightingOverhead = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M3 20.5a11.5 11.5 0 0 1 18 0M12 3v8.5M9.5 9.25l2.5 2.5 2.5-2.5M5 5.5l2.9 6.4M19 5.5l-2.9 6.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
const timeLapse = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M5.250 7.250A8.250 8.250 0 1 1 3.750 12M4.750 3.500l.25 4 4-.25M12 7.500V12l3 2" stroke="currentColor" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

// Minimap: a globe in a window's bottom-left corner
const minimap = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
<path d="M3.75 8.5V6.25a2 2 0 0 1 2-2h12.5a2 2 0 0 1 2 2v11.5a2 2 0 0 1-2 2H15.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="8" cy="16" r="4.75" stroke="currentColor" stroke-width="1.5"/>
<path d="M3.25 16h9.5M8 11.25c-2.5 2.75-2.5 6.75 0 9.5M8 11.25c2.5 2.75 2.5 6.75 0 9.5" stroke="currentColor" stroke-width="1" opacity="0.7"/>
</svg>`;

// a bookmark with a plus or a minus inside it (Save Location, Forget Location)
const marked = (svg, d) => svg.replace('</svg>', `<path d="${d}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`);
const struck = (svg) => svg.replace('</svg>', '<path d="M3.5 3.5 20.5 20.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>');
const drawn = (d) =>
  `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="${d}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// Satellite: a body with two solar panels; Map: a sheet folded in three
const satellite = drawn('M9.5 9.5l5 5M12 7l5 5-2.5 2.5-5-5ZM4.25 9.25 7.75 5.75l2.5 2.5-3.5 3.5ZM13.75 18.75l3.5-3.5 2.5 2.5-3.5 3.5ZM17 4.75a2.25 2.25 0 0 1 2.25 2.25');
const map = drawn('M3.75 6.25 9 4.25l6 2 5.25-2v13.5L15 19.75l-6-2-5.25 2ZM9 4.25v13.5M15 6.25v13.5');
// World: a planet in its tilted ring, one without, and a moon's crescent (Lineicons has none)
const world = drawn('M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM7.9 14.1c-2.7 1.9-4.2 3.7-3.6 4.6.9 1.5 5.9-.3 10.6-3.6s7.7-7.4 6.8-8.8c-.6-.9-2.6-.6-5.1.6');
const planet = drawn('M18.75 12a6.75 6.75 0 1 1-13.5 0 6.75 6.75 0 1 1 13.5 0Z');
const moon = drawn('M19.5 14.2A8 8 0 1 1 9.8 4.5a6.4 6.4 0 0 0 9.7 9.7Z');

// Wind: three gusts, two curling at their ends (Lineicons has none)
const rain = drawn('M7 14.5a4 4 0 0 1 .4-7.98A5.5 5.5 0 0 1 17.9 8.6 3.5 3.5 0 0 1 17 14.5H7M8.5 17.5l-1 2.5M12.5 17.5l-1 2.5M16.5 17.5l-1 2.5');
// Auroras: two curtains, rays up the further. Magnetic Field: an arrow up the middle, a field line's loop either side
const auroras = drawn('M4 13.5c2.2-3.2 4.4-3.2 6.4-1.4s4.6 1.6 9.6-3.1M4 13.5V7.75M7.25 11.25V5M10.4 12.1V6.75M13.6 13V4.5M16.9 11.6V4.75M20 9V3.75M4 18.25c2.2-2.4 4.4-2.4 6.4-1s4.6 1.2 9.6-2');
const magneticField = drawn('M12 5.25v13.5M12 5.25 10 7.5M12 5.25l2 2.25M10.25 18.75C2 21 2 3 10.25 5.25M13.75 18.75C22 21 22 3 13.75 5.25M4.06 12.9 2.6 11.1M4.06 12.9l1.6-1.7M19.94 12.9l-1.6-1.7M19.94 12.9l1.46-1.8');
const wind = drawn('M3 9.25h11a2.75 2.75 0 1 0-2.75-2.75M3 13h15.25a2.75 2.75 0 1 1-2.75 2.75M3 17h6.5');

// Country Borders: a land's outline, a dashed border winding across it
const borders = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect x="3.25" y="4" width="17.5" height="16" rx="2.5" stroke="currentColor" stroke-width="1.5"/><path d="M11.5 4c-1.75 2.75 1.75 5.25 0 8s1.75 5.25 0 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="2 2.5"/></svg>`;

// Tile Status: four tiles outlined, one with a loading stretch (thicker) running round its corner
const tileStatus = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><rect x="3.75" y="3.75" width="16.5" height="16.5" rx="1" stroke="currentColor" stroke-width="1.5"/><path d="M12 3.75v16.5M3.75 12h16.5" stroke="currentColor" stroke-width="1.5"/><path d="M15.5 3.75h4.75v4.75" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// Vibration (xr-music-threejs's; the same in every project): a controller between buzz marks; off, the marks gone and a slash through it
const vibrationBody = `<rect x="8" y="4" width="8" height="16" rx="2.5" stroke="currentColor" stroke-width="1.5"/>`;
const vibrationOn = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
${vibrationBody}
<path d="M4.75 8.5 3 10.25l1.75 1.75L3 13.75l1.75 1.75M19.25 8.5 21 10.25l-1.75 1.75L21 13.75l-1.75 1.75" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
const vibrationOff = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
${vibrationBody}
<path d="M3.5 3.5l17 17" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;

// (in the Header Label alone: see theVoid.js) an octopus: its head, two eyes, its arms curling out
const octopus = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M7.5 13.25C6.4 11.9 5.75 10.5 5.75 8.9 5.75 5.5 8.5 2.75 12 2.75s6.25 2.75 6.25 6.15c0 1.6-.65 3-1.75 4.35M7.5 13.25c0 2.1-.85 3.25-2.5 3.25-1.35 0-2.25-.85-2.25-2.1M16.5 13.25c0 2.1.85 3.25 2.5 3.25 1.35 0 2.25-.85 2.25-2.1M10.4 14.25c0 4.4-.95 6.75-3 6.75-1.2 0-1.95-.75-1.95-1.85M13.6 14.25c0 4.4.95 6.75 3 6.75 1.2 0 1.95-.75 1.95-1.85" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="9.75" cy="9.6" r="1.1" fill="currentColor"/><circle cx="14.25" cy="9.6" r="1.1" fill="currentColor"/></svg>`;
// (in the Header Label alone: see apeMode.js) an ape's face: its ears, the brow over its eyes, its muzzle
const ape = `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M5.75 9.5C5.75 5.75 8.25 3.25 12 3.25s6.25 2.5 6.25 6.25M5.75 9.5a2.4 2.4 0 1 0 .35 4.75M18.25 9.5a2.4 2.4 0 1 1-.35 4.75" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M12 9c-1-1.6-4.25-1.35-4.25 1.25 0 1.3.55 1.95.55 2.6-1.5 1-2.2 2.2-2.2 3.55 0 2.6 2.4 4.35 5.9 4.35s5.9-1.75 5.9-4.35c0-1.35-.7-2.55-2.2-3.55 0-.65.55-1.3.55-2.6C16.25 7.65 13 7.4 12 9Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M9 16.9c1.6 1.35 4.4 1.35 6 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="10" cy="10.9" r="1" fill="currentColor"/><circle cx="14" cy="10.9" r="1" fill="currentColor"/></svg>`;

// the input last touched, in the Header Label (threejs-ui ICONS.md): a tapping finger, a pair of controllers
const inputIcon = (d) => `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="${d}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const inputTouch = inputIcon('M9.5 14.75V8.5a1.5 1.5 0 0 1 3 0v4.75l4.4.9a2 2 0 0 1 1.6 2.3l-.5 2.9a3 3 0 0 1-3 2.4h-2.6a3 3 0 0 1-2.4-1.2l-3.3-4.3a1.4 1.4 0 0 1 2.1-1.85ZM6.75 9.9a4.5 4.5 0 1 1 8.5 0');
const inputXR = inputIcon('M10 7.25a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM6.25 7.25h.01M4.5 10.6l1.15 8.2a1.8 1.8 0 0 0 3.55-.5l-1-7.85M21.5 7.25a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM17.75 7.25h.01M19.5 10.6l-1.15 8.2a1.8 1.8 0 0 1-3.55-.5l1-7.85');

const ICONS = {
  ...cameraIcons, // (Camera Tracking's: eye/icons.js)
  theme: recolour(themeSvg),
  themeLight: recolour(themeLightSvg),
  themeDark: recolour(themeDarkSvg),
  themeGreen: recolour(themeGreenSvg),
  themePink: recolour(themePinkSvg),
  inputMouse: recolour(mouse),
  inputTouch,
  inputPad: controls,
  inputXR,
  ape,
  octopus,
  location: recolour(mapMarker),
  myLocation: recolour(locationArrow),
  bookmark: recolour(bookmark),
  bookmarkAdd: marked(recolour(bookmark), 'M12.5 6.75v5.5M9.75 9.5h5.5'),
  bookmarkRemove: marked(recolour(bookmark), 'M9.75 9.5h5.5'),
  search: recolour(search),
  microphone: recolour(microphone),
  layers: recolour(layers),
  satellite,
  map,
  world,
  planet,
  moon,
  terrainOn: recolour(mountains),
  terrainOff: struck(recolour(mountains)),
  buildingsOn: recolour(buildings),
  markersOn: recolour(mapPin),
  markersOff: struck(recolour(mapPin)),
  buildingsOff: struck(recolour(buildings)),
  cloudsOn: recolour(cloud),
  nightLightsOn: recolour(bulb),
  nightLightsOff: struck(recolour(bulb)),
  cloudsOff: struck(recolour(cloud)),
  windOn: wind,
  windOff: struck(wind),
  rainOn: rain,
  rainOff: struck(rain),
  aurorasOn: auroras,
  aurorasOff: struck(auroras),
  magneticFieldOn: magneticField,
  magneticFieldOff: struck(magneticField),
  bordersOn: borders,
  bordersOff: struck(borders),
  constellationsOn: constellation,
  constellationsOff: struck(constellation),
  stars3dOn: stars3d,
  stars3dOff: struck(stars3d),
  sun: sunDisc,
  timeLapse,
  lightingOverhead,
  temperature,
  redshift,
  quasarsOn: quasars,
  quasarsOff: struck(quasars),
  cosmicFlowsOn: cosmicFlows,
  cosmicFlowsOff: struck(cosmicFlows),
  cmb,
  solarFeaturesOn: solarFeatures,
  solarFeaturesOff: struck(solarFeatures),
  galaxyOn: galaxy,
  galaxyOff: struck(galaxy),
  galaxiesOn: galaxies,
  galaxiesOff: struck(galaxies),
  minimapOn: minimap,
  minimapOff: struck(minimap),
  realSize: recolour(ruler),
  detail: recolour(searchPlus),
  memory: recolour(database),
  load: recolour(gauge), // the Performance panel (LI gauge-1)
  tileStatusOn: tileStatus,
  tileStatusOff: struck(tileStatus),
  delete: recolour(trash),
  remove: recolour(xmark),
  vr: headset,
  solid,
  // (smaller, as grid-game-threejs's: about 65% of its box, not the 81% Lineicons' fills; threejs-ui)
  gear: recolour(gear),
  skybox: recolour(globe),
  passthrough: recolour(picture),
  soundOn: recolour(volume),
  soundOff: recolour(volumeMute),
  vibrationOn,
  vibrationOff,
  monitor,
  display,
  monitorSbs,
  monitorSbsFull,
  stereoDepth,
  stereoConvergence,
  phone,
  phoneViewer,
  // a dropdown, closed and open, and the chosen option in its list
  dropdown: recolour(chevronDown),
  dropdownOpen: recolour(chevronUp),
  check: recolour(check),
  accessibility,
  about,
  controls,
  textSize,
  xrResolution,
  vsyncOn,
  vsyncOff,
  controllerGuideOn,
  controllerGuideOff,
  orbitUser, // Controls → Orbit: User
  orbitObject, // Controls → Orbit: Object
  gyroOn: gyro,
  gyroOff: gyro.replace('</svg>', '<path d="M3.5 3.5 20.5 20.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'),
};

/** An icon as a standalone SVG in a fixed colour, for drawing onto a canvas. */
export function iconSvg(name, color = '#ffffff') {
  return (ICONS[name] ?? '')
    .replace(/currentColor/g, color)
    .replace(/width="1\.25em" height="1\.25em"/, 'width="96" height="96"');
}

export default function Icon({ name }) {
  return <span className="icon" dangerouslySetInnerHTML={{ __html: ICONS[name] }} />;
}
