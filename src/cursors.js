// The mouse's cursors over the world (DesktopControls in Earth.jsx), by what a press or a drag does there:
//   over the ground, or the sky:      grab      (a left or middle drag moves over it, or turns the view)
//   over another world, or a place's or a star's name (lit blue): pointer (a click flies there)
//   dragging the ground or the sky:   grabbing
//   looking round, on the spot:       LOOK      (Controls → Orbit: User's icon)
//   spinning the world round its centre: ORBIT (Orbit: Object's icon)
// LOOK and ORBIT are the Orbit icons (orbitIcons.js), white with a black edge so they show on any ground, the
// hotspot in the middle; the keyword after each is the browser's own, should the image fail.
import { orbitObject, orbitUser } from './orbitIcons.js';

const SIZE = 32;

/** An icon's SVG (24 × 25 grid, currentColor) as a cursor: white, outlined in black, `fallback` the keyword behind it. */
function iconCursor(svg, fallback) {
  const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const cursor = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="-2.5 -3 30 30" color="#ffffff">
<filter id="edge" x="-20%" y="-20%" width="140%" height="140%"><feMorphology in="SourceAlpha" operator="dilate" radius="1.1" result="edge"/><feMerge><feMergeNode in="edge"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<g filter="url(#edge)">${inner}</g></svg>`;
  return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(cursor)}") ${SIZE / 2} ${SIZE / 2}, ${fallback}`;
}

export const CURSORS = {
  ground: 'grab',
  body: 'pointer',
  sky: 'grab',
  pan: 'grabbing',
  look: iconCursor(orbitUser, 'move'),
  orbit: iconCursor(orbitObject, 'all-scroll'),
};
