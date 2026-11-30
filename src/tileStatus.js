import * as THREE from 'three';
import { geodeticToEcef, surfaceNormal, tileLat, tileLon } from './geo.js';

// Display → Show Tile Status: a thin outline round each tile drawn, just
// inside its edges (so neighbours' sit side by side), lying on the ground
// (following the terrain along each edge), coloured by its zoom: red at the
// coarsest to green at the finest (the imagery's, or the ground's shape's if
// that goes further). While finer tiles are loading to replace it, a stretch
// of the outline in the next zoom's colour (wider and lighter, to stand out) runs round it, as a loading ring
// does (clockwise, seen from above); while a new imagery source's image loads
// for it, the stretch is its own colour, lightened. Settled: the outline alone.
// Drawn over the Earth (no depth test), so ground in front never hides it.
//
// Its vertices are kept relative to the viewer (ECEF), so near ones are
// precise in 32-bit floats; the mesh is a child of the Globe's root.

const WIDTH = 0.008; // the outline's width, as a share of its tile's (tiles are drawn about the same size on screen, so it is too)
const INSET = 0.002; // ...and in from the tile's edge
const LIFT = 0.002; // above the ground, as a share of its tile's width (just clear of it)
const SIDE_STEPS = 8; // the outline's steps along each side (following the ground)
const RING_SHARE = 0.25; // the loading stretch: this share of the way round...
const RING_S = 1.2; // ...going round once in this many seconds
const RING_WIDTH = 2.5; // ...this many times the outline's width (inward), and lighter: a zoom's colour is close to the next's
const PER_TILE = (4 * SIDE_STEPS + Math.ceil(4 * SIDE_STEPS * RING_SHARE) + 3) * 6; // vertices, at most: the outline and its loading stretch, 6 a step

const _c = new THREE.Color();
const _ring = new THREE.Color();
const _white = new THREE.Color(1, 1, 1);
const _p = [0, 0, 0];
const _q = [0, 0, 0];

/** Tile fraction (u east, v south) at `s` round the perimeter (0 to 4: north side west to east, east, south, west), on the square `k` in from the edge. */
function perimeter(s, k, out) {
  const side = Math.floor(s) % 4;
  const f = s - Math.floor(s);
  let u;
  let v;
  if (side === 0) (u = f), (v = 0);
  else if (side === 1) (u = 1), (v = f);
  else if (side === 2) (u = 1 - f), (v = 1);
  else (u = 0), (v = 1 - f);
  out[0] = k + u * (1 - 2 * k);
  out[1] = k + v * (1 - 2 * k);
  return out;
}

export class TileStatus {
  constructor() {
    this.capacity = 0;
    this.geometry = new THREE.BufferGeometry();
    this.material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, depthTest: false, depthWrite: false, toneMapped: false });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -45; // (after the Earth and its depth clear, before the hands and panels)
    this.mesh.raycast = () => {};
    this.grow(256);
  }

  grow(n) {
    this.capacity = n;
    this.positions = new Float32Array(n * PER_TILE * 3);
    this.colors = new Float32Array(n * PER_TILE * 3);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
  }

  /**
   * The outlines for `drawn` (the tiles drawn this `frame`: { z, x, y, refining (the frame it
   * last was), swap }), zooms `minZoom` (red) to `maxZoom` (green); `groundAt(node, u, v)`:
   * the ground's height (m) at tile fraction (u east, v south); `viewer`: ECEF (THREE.Vector3).
   */
  update(drawn, frame, minZoom, maxZoom, groundAt, viewer) {
    if (drawn.length > this.capacity) this.grow(2 ** Math.ceil(Math.log2(drawn.length)));
    this.mesh.position.copy(viewer);
    this.mesh.updateMatrix();
    const pos = this.positions;
    const col = this.colors;
    const phase = (performance.now() / 1000 / RING_S) % 1;
    const zoomColour = (z, out) => out.setHSL((maxZoom > minZoom ? THREE.MathUtils.clamp((z - minZoom) / (maxZoom - minZoom), 0, 1) : 1) / 3, 1, 0.5); // (red 0°, yellow, green 120°)
    let k = 0; // vertices written
    const put = (p, c) => {
      pos.set(p, k * 3);
      col[k * 3] = c.r;
      col[k * 3 + 1] = c.g;
      col[k * 3 + 2] = c.b;
      k++;
    };
    for (const node of drawn) {
      const lat = tileLat(node.y + 0.5, node.z);
      const lon = tileLon(node.x + 0.5, node.z);
      const width = (2 * Math.PI * 6378137 * Math.cos(lat)) / 2 ** node.z; // m, west to east
      // (over the horizon: the level at its middle faces away from the viewer)
      geodeticToEcef(lat, lon, groundAt(node, 0.5, 0.5), _p);
      const n = surfaceNormal(lat, lon);
      if ((_p[0] - viewer.x) * n[0] + (_p[1] - viewer.y) * n[1] + (_p[2] - viewer.z) * n[2] > 0) continue;
      const lift = width * LIFT;
      /** The point at `s` round the perimeter, `inset` in from the edge, on the ground: relative to the viewer. */
      const at = (s, inset) => {
        const [u, v] = perimeter(s, inset, _q);
        geodeticToEcef(tileLat(node.y + v, node.z), tileLon(node.x + u, node.z), groundAt(node, u, v) + lift, _p);
        return [_p[0] - viewer.x, _p[1] - viewer.y, _p[2] - viewer.z];
      };
      // a ribbon from s0 to s1 round the perimeter, a quad a step (at the side steps between, so it bends round corners)
      const ribbon = (s0, s1, c, w = WIDTH) => {
        const stops = [s0];
        for (let t = Math.floor(s0 * SIDE_STEPS) + 1; t / SIDE_STEPS < s1; t++) stops.push(t / SIDE_STEPS);
        stops.push(s1);
        let outer = at(s0, INSET);
        let inner = at(s0, INSET + w);
        for (let i = 1; i < stops.length; i++) {
          const o = at(stops[i], INSET);
          const n2 = at(stops[i], INSET + w);
          put(outer, c), put(o, c), put(n2, c);
          put(outer, c), put(n2, c), put(inner, c);
          outer = o;
          inner = n2;
        }
      };
      zoomColour(node.z, _c);
      ribbon(0, 4, _c);
      const loading = node.refining === frame || node.swap;
      if (loading) {
        if (node.refining === frame) zoomColour(node.z + 1, _ring).offsetHSL(0, 0, 0.15);
        else _ring.copy(_c).lerp(_white, 0.6);
        // (drawn after the outline: over it)
        const start = phase * 4;
        const end = start + 4 * RING_SHARE;
        const w = WIDTH * RING_WIDTH;
        if (end <= 4) ribbon(start, end, _ring, w);
        else (ribbon(start, 4, _ring, w), ribbon(0, end - 4, _ring, w));
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
    this.geometry.setDrawRange(0, k);
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
