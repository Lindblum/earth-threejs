import * as THREE from 'three';

// The point clouds of Space (starCloud.js, cosmicWeb.js, quasars.js) from further and further out: the same points in less and less of the
// view, their light added up, would glow brighter the further off you were. So fewer are drawn, as the view of them shrinks: the
// glow stays as it was, and none is drawn fainter than the screen can show.

/** What share of a cloud's points to draw from `ly` light years off: all, well within `from`, then by the square of the distance. */
export const shareFrom = (ly, from) => 1 / Math.sqrt(1 + (ly / from) ** 4);

/** A geometry's points given their turns to go, spread evenly whatever their order; the first of all stays. (Not worked out from gl_VertexID in the shader: with points that crashes the graphics driver on Windows.) */
export function takeTurns(geometry) {
  const turns = new Uint16Array(geometry.attributes.position.count);
  for (let i = 0; i < turns.length; i++) turns[i] = Math.imul(i, 0x9e3779b1) >>> 16;
  geometry.setAttribute('turn', new THREE.BufferAttribute(turns, 1, true));
}

/** GLSL: `kept(share)`, 0 to 1: how much of this point there is, each fading as it goes. */
export const CROWDING_GLSL = /* glsl */ `
  attribute float turn;
  float kept(float share) { return clamp((1.25 * share - turn) / (0.25 * share), 0.0, 1.0); }`;
