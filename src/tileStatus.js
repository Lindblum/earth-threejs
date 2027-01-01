import * as THREE from 'three';
import { WGS84_A, geodeticToEcef, surfaceNormal, tileLat, tileLon } from './geo.js';

// Layers → Tile Status: a thin outline round each tile drawn, just
// inside its edges (so neighbours' sit side by side), lying on the ground
// (following the terrain along each edge), coloured by its zoom: red at the
// coarsest to green at the finest (the imagery's, or the ground's shape's if
// that goes further). Each tile loading has its own outline too, dim in its
// zoom's colour with a light stretch running round it, inside the tile drawn
// in its place. While finer tiles are loading to replace it, a stretch
// of the outline in the next zoom's colour (wider and lighter, to stand out) runs round it, as a loading ring
// does (clockwise, seen from above); while a new imagery source's image loads
// for it, the stretch is its own colour, lightened. Settled: the outline alone.
// Drawn over the Earth (no depth test), so ground in front never hides it.
//
// What's loaded as several frames in time (the Cloud Time-Lapse's images, the Sun's pictures) has a square for each,
// one inside another: the latest outermost, each further in the one before it in time (addFrames); red: it couldn't be had.
//
// Every kind of tile gets its outlines: the Earth's and the Moon's ground
// (by zoom, as above), and the building and marker tiles, each in its own
// colour and further in from the edge (they share the ground's grid), with
// the same running stretch while a tile loads.
//
// The Sky Map's tiles have theirs too (skyMap.js), on the sky's ball seen from inside: drawn with the
// sky, at infinity, so the ground goes over them.
//
// Its vertices are kept relative to the viewer (ECEF), so near ones are
// precise in 32-bit floats; the mesh is a child of the Globe's root.

const WIDTH = 0.008; // the outline's width, as a share of its tile's (tiles are drawn about the same size on screen, so it is too)
const INSET = 0.002; // ...and in from the tile's edge
const LIFT = 0.002; // above the ground, as a share of its tile's width (just clear of it)
const SIDE_STEPS = 8; // the outline's steps along each side (following the ground)
const RING_SHARE = 0.25; // the loading stretch: this share of the way round...
const RING_S = 1.2; // ...going round once in this many seconds
const RING_WIDTH = 1; // ...this many times the outline's width (the same: over it), and lighter: a zoom's colour is close to the next's
const PER_TILE = (4 * SIDE_STEPS + Math.ceil(4 * SIDE_STEPS * RING_SHARE) + 3) * 6; // vertices, at most: the outline and its loading stretch, 6 a step

const FRAME_PITCH = 1.6; // frames' squares: this many of their own widths apart
const FRAMES_ROOM = 0.3; // ...together within this share of the tile from its edge (many: the thinner)

const _c = new THREE.Color();
const _ring = new THREE.Color();
const _white = new THREE.Color(1, 1, 1);
const FAILED = new THREE.Color(0.9, 0.04, 0.03);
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

/** A zoom's colour, `minZoom` red to `maxZoom` green (yellow between). */
export function zoomColour(z, minZoom, maxZoom, out) {
  return out.setHSL((maxZoom > minZoom ? THREE.MathUtils.clamp((z - minZoom) / (maxZoom - minZoom), 0, 1) : 1) / 3, 1, 0.5);
}

/**
 * The shape of a Web Mercator tile ({ z, x, y }) on the Earth, `groundAt(node, u, v)` the ground's
 * height there (m). point(): ECEF; width(): m, west to east; normal(): the level at its middle.
 */
export function mercatorShape(groundAt) {
  return {
    point(node, u, v, lift, out) {
      const lat = tileLat(node.y + v, node.z);
      const lon = tileLon(node.x + u, node.z);
      return geodeticToEcef(lat, lon, (groundAt(node, u, v, lat, lon) ?? 0) + lift, out);
    },
    width: (node) => (2 * Math.PI * WGS84_A * Math.cos(tileLat(node.y + 0.5, node.z))) / 2 ** node.z,
    normal: (node) => surfaceNormal(tileLat(node.y + 0.5, node.z), tileLon(node.x + 0.5, node.z)),
  };
}

/** The shape of a Moon tile (moonGlobe.js: { bounds }), `groundAt(node, u, v)` as above; points in the Moon's frame. */
export function moonShape(MOON, groundAt) {
  const latOf = (node, v) => node.bounds.north + (node.bounds.south - node.bounds.north) * v;
  const lonOf = (node, u) => node.bounds.west + (node.bounds.east - node.bounds.west) * u;
  return {
    point(node, u, v, lift, out) {
      const lat = latOf(node, v);
      const lon = lonOf(node, u);
      return MOON.toCartesian(lat, lon, (groundAt(node, u, v, lat, lon) ?? 0) + lift, out);
    },
    width: (node) => (node.bounds.east - node.bounds.west) * MOON.radius * Math.max(Math.cos(latOf(node, 0.5)), 1 / 2 ** node.z),
    normal: (node) => MOON.normal(latOf(node, 0.5), lonOf(node, 0.5)),
  };
}

const CHECKS = [[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]]; // (a tile's middle and corners, u v)

/** How ECEF point `p` (an array) faces the viewer: the cosine between its up (from the body's centre) and the way from the viewer to it; over 0, facing away. */
function facing(p, viewer) {
  const dx = p[0] - viewer.x;
  const dy = p[1] - viewer.y;
  const dz = p[2] - viewer.z;
  return (p[0] * dx + p[1] * dy + p[2] * dz) / (Math.hypot(p[0], p[1], p[2]) * Math.hypot(dx, dy, dz) || 1);
}

export class TileStatus {
  /** `order`: its renderOrder (after its body and the depth clear, before the hands and panels); `sky`: at infinity. */
  constructor(order = -45, sky = false) {
    this.capacity = 0;
    this.geometry = new THREE.BufferGeometry();
    this.material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, depthTest: false, depthWrite: false, toneMapped: false });
    // (seen from the front only: where the ground faces away from the viewer, over the horizon or seen from beneath, none drawn)
    this.material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('void main() {', 'attribute float facing;\nvarying float vFacing;\nvoid main() {\n  vFacing = facing;');
      if (sky) shader.vertexShader = shader.vertexShader.replace('#include <fog_vertex>', 'gl_Position.z = gl_Position.w * 0.999999;');
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'varying float vFacing;\nvoid main() {\n  if (vFacing > 0.0) discard;');
    };
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.raycast = () => {};
    this.count = 0;
    this.grow(256);
  }

  grow(n) {
    const positions = new Float32Array(n * PER_TILE * 3);
    const colors = new Float32Array(n * PER_TILE * 3);
    const facings = new Float32Array(n * PER_TILE);
    if (this.positions) {
      positions.set(this.positions.subarray(0, this.count * PER_TILE * 3));
      colors.set(this.colors.subarray(0, this.count * PER_TILE * 3));
      facings.set(this.facings.subarray(0, this.count * PER_TILE));
    }
    this.capacity = n;
    this.positions = positions;
    this.colors = colors;
    this.facings = facings;
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('facing', new THREE.BufferAttribute(this.facings, 1).setUsage(THREE.DynamicDrawUsage));
  }

  /** Starts a frame's outlines: `viewer` in the parent's frame (THREE.Vector3; vertices are kept relative to it). */
  begin(viewer) {
    this.viewer = viewer;
    this.mesh.position.copy(viewer);
    this.mesh.updateMatrix();
    this.k = 0; // vertices written
    this.count = 0; // outlines (room for)
    this.phase = (performance.now() / 1000 / RING_S) % 1;
  }

  /**
   * An outline round `node` (its `shape`: mercatorShape, moonShape), in colour `colour`; `ring`: the
   * loading stretch's colour, or null; `inset`: further in from the edge, in outline widths; `basis`:
   * the most width (m) the outline's width and inset are shares of (a big tile's would be thick);
   * `thick`: × the outline's width; `steps`: along each side (a tile far round its world: more).
   */
  add(node, shape, colour, ring = null, inset = 0, basis = Infinity, thick = 1, steps = SIDE_STEPS) {
    const room = Math.ceil(steps / SIDE_STEPS);
    while (this.count + room > this.capacity) this.grow(this.capacity * 2);
    const viewer = this.viewer;
    // (all of it facing away from the viewer, its middle and corners: over the horizon, or seen from beneath)
    let away = !shape.inside; // (`inside`: a ball seen from in it, all of it facing you)
    if (away) for (const [u, v] of CHECKS) {
      shape.point(node, u, v, 0, _p);
      if (facing(_p, viewer) <= 0) {
        away = false;
        break;
      }
    }
    if (away) return;
    this.count += room;
    const pos = this.positions;
    const col = this.colors;
    const fac = this.facings;
    const put = (p, c) => {
      const k = this.k++;
      pos[k * 3] = p[0];
      pos[k * 3 + 1] = p[1];
      pos[k * 3 + 2] = p[2];
      fac[k] = p[3];
      col[k * 3] = c.r;
      col[k * 3 + 1] = c.g;
      col[k * 3 + 2] = c.b;
    };
    const width = shape.width(node);
    const lift = Math.min(width, basis) * LIFT;
    const share = Math.min(1, basis / width); // (outline widths: shares of the basis, not the tile)
    const edge = (INSET + inset * WIDTH) * share;
    /** The point at `s` round the perimeter, `k` in from the edge, on the ground: relative to the viewer. */
    const at = (s, k) => {
      const [u, v] = perimeter(s, k, _q);
      shape.point(node, u, v, lift, _p);
      return [_p[0] - viewer.x, _p[1] - viewer.y, _p[2] - viewer.z, shape.inside ? -1 : facing(_p, viewer)];
    };
    // a ribbon from s0 to s1 round the perimeter, a quad a step (at the side steps between, so it bends round corners)
    const ribbon = (s0, s1, c, w = WIDTH) => {
      const stops = [s0];
      for (let t = Math.floor(s0 * steps) + 1; t / steps < s1; t++) stops.push(t / steps);
      stops.push(s1);
      let outer = at(s0, edge);
      let inner = at(s0, edge + w);
      for (let i = 1; i < stops.length; i++) {
        const o = at(stops[i], edge);
        const n2 = at(stops[i], edge + w);
        put(outer, c), put(o, c), put(n2, c);
        put(outer, c), put(n2, c), put(inner, c);
        outer = o;
        inner = n2;
      }
    };
    ribbon(0, 4, colour, WIDTH * thick * share);
    if (ring) {
      // (drawn after the outline: over it)
      const start = this.phase * 4;
      const end = start + 4 * RING_SHARE;
      const w = WIDTH * RING_WIDTH * thick * share;
      if (end <= 4) ribbon(start, end, ring, w);
      else (ribbon(start, 4, ring, w), ribbon(0, end - 4, ring, w));
    }
  }

  /**
   * A tile's frames in time, a square each, one inside another: `states` of them, the latest (outermost) first: 'ready' (in
   * `colour`), 'loading' (dim, a light stretch running round it), 'failed' (red), or else (to come) dim.
   */
  addFrames(node, shape, colour, states, basis = Infinity, steps = SIDE_STEPS) {
    const share = Math.min(1, basis / shape.width(node));
    const pitch = Math.min(FRAME_PITCH, FRAMES_ROOM / (states.length * WIDTH * share)); // (outline widths)
    states.forEach((state, i) => {
      _c.copy(colour);
      if (state === 'failed') _c.copy(FAILED);
      else if (state !== 'ready') _c.multiplyScalar(state === 'loading' ? 0.2 : 0.05); // (those to come hardly there: there may be a great many)
      this.add(node, shape, _c, state === 'loading' ? _ring.copy(colour).lerp(_white, 0.6) : null, i * pitch, basis, pitch / FRAME_PITCH, steps);
    });
  }

  /** The width (m) of the finest of `drawn` (a body's ground tiles), with `shape`: a basis for add. */
  static finest(drawn, shape) {
    let z = -1;
    let finest = null;
    for (const node of drawn) if (node.z > z) (z = node.z), (finest = node);
    return finest ? shape.width(finest) : Infinity;
  }

  /** Ends the frame's outlines: hands them to the GPU. */
  end() {
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
    this.geometry.attributes.facing.needsUpdate = true;
    this.geometry.setDrawRange(0, this.k);
  }

  /**
   * A body's ground tiles: `drawn` (this `frame`'s: { z, refining (the frame it last was), swap }),
   * zooms `minZoom` (red) to `maxZoom` (green), with `shape`; `loading`: the tiles loading; `basis`: add's.
   */
  addGround(drawn, frame, minZoom, maxZoom, shape, loading = [], basis = Infinity) {
    // the tiles loading (not drawn yet: inside the tile drawn in their place), dim in their zoom's colour, a stretch running round each
    for (const node of loading) {
      zoomColour(node.z, minZoom, maxZoom, _c).multiplyScalar(0.45);
      this.add(node, shape, _c, zoomColour(node.z, minZoom, maxZoom, _ring).lerp(_white, 0.5), 0, basis);
    }
    for (const node of drawn) {
      zoomColour(node.z, minZoom, maxZoom, _c);
      let ring = null;
      if (node.refining === frame) ring = zoomColour(node.z + 1, minZoom, maxZoom, _ring).offsetHSL(0, 0, 0.15);
      else if (node.swap) ring = _ring.copy(_c).lerp(_white, 0.6);
      this.add(node, shape, _c, ring, 0, basis);
    }
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
