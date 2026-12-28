// The camera tracking's icons (threejs-ui ICONS.md), as SVG strings in the text's colour, for the app's
// Icon.jsx: `...cameraIcons` among its own.
import camera from 'lineicons/assets/svgs/regular/camera-1.svg?raw';
import expand from 'lineicons/assets/svgs/regular/expand-arrow-1.svg?raw';
import face from 'lineicons/assets/svgs/regular/user-4.svg?raw';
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

// Head Tracking: a head and shoulders seen through a window's frame
const head = drawn('M3.5 4.5h17v15h-17ZM12 12a2.75 2.75 0 1 0 0-5.5 2.75 2.75 0 0 0 0 5.5ZM6.75 19.5c0-2.9 2.35-5 5.25-5s5.25 2.1 5.25 5');

export const cameraIcons = {
  camera: recolour(camera),
  // Camera Tracking: an eye in a frame's four corners
  calibrate: drawn('M3 7.5V4.5a1.5 1.5 0 0 1 1.5-1.5h3M16.5 3h3A1.5 1.5 0 0 1 21 4.5v3M21 16.5v3a1.5 1.5 0 0 1-1.5 1.5h-3M7.5 21h-3A1.5 1.5 0 0 1 3 19.5v-3M6.5 12s2-3.5 5.5-3.5 5.5 3.5 5.5 3.5-2 3.5-5.5 3.5S6.5 12 6.5 12ZM12 12h.01'),
  // an ellipsis at a button's right: it opens a panel of its own
  more: drawn('M5 11.4a.6.6 0 1 0 0 1.2.6.6 0 0 0 0-1.2ZM12 11.4a.6.6 0 1 0 0 1.2.6.6 0 0 0 0-1.2ZM19 11.4a.6.6 0 1 0 0 1.2.6.6 0 0 0 0-1.2Z'),
  headOn: head,
  headOff: struck(head),
  eyeOn: recolour(face), // (Head Turning)
  eyeOff: struck(recolour(face)),
  // the panel's fields
  calSeat: recolour(seat),
  calCamera: recolour(camera),
  calSpeed: recolour(gauge),
  calSmooth: recolour(waterDrop),
  calParallax: recolour(expand),
};
