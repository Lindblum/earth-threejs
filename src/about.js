// Options → About (threejs-ui): what this is, which build, what it's made with and from, and what stays on
// the device, as a well's rows: [name, value, 0 (as many lines as it takes)]. The version, commit and
// date come from the build (vite.config.js); three's and React's versions from themselves.

import { REVISION } from 'three';
import { version as REACT } from 'react';

const { version, commit, date } = __BUILD__;

const SOURCE = 'github.com/lindblum/earth-threejs';
/** The rows whose value is a link (windowed; in XR it's text: a page opened would leave the session). */
export const ABOUT_LINKS = { Source: `https://${SOURCE}` };
/** A link's id in the menu, for the keys and gamepad: this, then its address. */
export const LINK_PREFIX = 'link:';
/** Opens link `id`'s page in a new tab. (A gamepad's press may be refused by the browser: it isn't a click.) */
export const openLink = (id) => window.open(id.slice(LINK_PREFIX.length), '_blank', 'noopener');

export const aboutRows = (title) => [
  [title, 'The Earth, the Moon, other worlds and the sky, from satellite imagery and live data', 0],
  ['Version', commit ? `${version} (${commit}), ${date}` : `${version} (development)`, 0],
  ['Built With', `three.js r${REVISION}, React ${REACT}, react-three (fiber, xr), MediaPipe, Lineicons`, 0],
  ['Source', SOURCE, 0],
  ['Assets', 'Sky: ESO/S. Brunier (CC BY 4.0), recoloured. Names in the sky: d3-celestial, OpenNGC (CC BY-SA 4.0). Stars: AT-HYG (CC BY-SA 4.0), ESA/Gaia/DPAC (CC BY-SA 3.0 IGO). Flags: Twemoji (CC BY 4.0). Face model: MediaPipe (Google). Maps and live data: credited at the foot of Options as they show', 0],
  ['Privacy', "Where you start comes from your IP address (GeoJS, ipapi.co); My Location asks this device. The map services are asked for the places you look at, and OpenStreetMap for their addresses and your searches; a spoken search uses the browser's speech service. The camera, if you turn it on, is read on this device and never sent. Settings and saved locations are kept in this browser", 0],
];
