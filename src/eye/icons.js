// The camera tracking's icons (threejs-ui ICONS.md), as SVG strings in the text's colour, for the app's
// Icon.jsx: `...cameraIcons` among its own.
import camera from 'lineicons/assets/svgs/regular/camera-1.svg?raw';
import expand from 'lineicons/assets/svgs/regular/expand-arrow-1.svg?raw';
import gauge from 'lineicons/assets/svgs/regular/gauge-1.svg?raw';
import seat from 'lineicons/assets/svgs/regular/target-user.svg?raw';
import waterDrop from 'lineicons/assets/svgs/regular/water-drop-1.svg?raw';

const recolour = (svg) =>
  svg
    .replace(/fill="#323544"/g, 'fill="currentColor"')
    .replace(/\swidth="\d+"\sheight="\d+"/, ' width="1.25em" height="1.25em" aria-hidden="true"');
const drawn = (d) =>
  `<svg width="1.25em" height="1.25em" viewBox="0 0 24 24" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="${d}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const struck = (svg) => svg.replace('</svg>', '<path d="M3.5 3.5 20.5 20.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>');

// (head-tracking-icon-candidates.html, Person and arrows)
// Head Tracking: a person, an arrow either side
const head = drawn('M12 9.75a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5ZM7.25 19c0-3.4 1.9-5.75 4.75-5.75s4.75 2.35 4.75 5.75ZM4.75 9.5 2.25 12l2.5 2.5M19.25 9.5l2.5 2.5-2.5 2.5');
// Head Turning: a person, an arrow round them
const turn = drawn('M12 7.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM7.75 16c0-3 1.7-5.25 4.25-5.25s4.25 2.25 4.25 5.25M4.5 14.5C3 15.2 2.25 16.1 2.25 17c0 2.2 4.4 4 9.75 4s9.75-1.8 9.75-4c0-.9-.75-1.8-2.25-2.5M21.9 13.9l-2.4.6 1 2.3');

export const cameraIcons = {
  camera: recolour(camera),
  // Camera Tracking: an eye in a frame's four corners
  calibrate: drawn('M3 7.5V4.5a1.5 1.5 0 0 1 1.5-1.5h3M16.5 3h3A1.5 1.5 0 0 1 21 4.5v3M21 16.5v3a1.5 1.5 0 0 1-1.5 1.5h-3M7.5 21h-3A1.5 1.5 0 0 1 3 19.5v-3M6.5 12s2-3.5 5.5-3.5 5.5 3.5 5.5 3.5-2 3.5-5.5 3.5S6.5 12 6.5 12ZM12 12h.01'),
  // an ellipsis at a button's right: it opens a panel of its own
  more: drawn('M5 11.4a.6.6 0 1 0 0 1.2.6.6 0 0 0 0-1.2ZM12 11.4a.6.6 0 1 0 0 1.2.6.6 0 0 0 0-1.2ZM19 11.4a.6.6 0 1 0 0 1.2.6.6 0 0 0 0-1.2Z'),
  headOn: head,
  headOff: struck(head),
  eyeOn: turn, // (Head Turning)
  eyeOff: struck(turn),
  // the panel's fields
  calSeat: recolour(seat),
  calCamera: recolour(camera),
  calSpeed: recolour(gauge),
  calSmooth: recolour(waterDrop),
  calParallax: recolour(expand),
};
