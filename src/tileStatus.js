import * as THREE from 'three';
import { WGS84_A, geodeticToEcef, tileLat, tileLon } from './geo.js';

// Display → Show Tile Status: a square at the middle of each tile drawn, lying
// flat (level with the Earth's surface there, whatever the terrain's slope),
// on the ground, sized to its tile: red at the coarsest zoom to green at the
// finest (the imagery's, or the ground's shape's if that goes further). It has
// a square hole while finer tiles are loading to replace the tile (or its
// image is being swapped for another imagery's), and is solid once it's settled.
// Drawn over the Earth (no depth test), so ground in front never hides it.
//
// Its vertices are kept relative to the viewer (ECEF), so near ones are
// precise in 32-bit floats; the mesh is a child of the Globe's root.

const SHARE = 0.07; // a square's side, as a share of its tile's width
const HOLE = 0.55; // a hole's side, as a share of its square's
const LIFT = 0.002; // above the ground, as a share of its tile's width (just clear of it)
const PER_SQUARE = 24; // vertices: a solid one uses 6 (two triangles), one with a hole 24 (eight)

const _c = new THREE.Color();
const _p = [0, 0, 0];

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
    this.positions = new Float32Array(n * PER_SQUARE * 3);
    this.colors = new Float32Array(n * PER_SQUARE * 3);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage));
  }

  /**
   * The squares for `drawn` (the tiles drawn this `frame`: { z, x, y, refining (the frame it
   * last was), swap }), zooms `minZoom` (red) to `maxZoom` (green); `groundAt(node)`: the
   * ground's height at its middle (m); `viewer`: ECEF (THREE.Vector3).
   */
  update(drawn, frame, minZoom, maxZoom, groundAt, viewer) {
    if (drawn.length > this.capacity) this.grow(2 ** Math.ceil(Math.log2(drawn.length)));
    this.mesh.position.copy(viewer);
    this.mesh.updateMatrix();
    const pos = this.positions;
    const col = this.colors;
    let k = 0; // vertices written
    const tri = (p, q, r) => {
      for (const v of [p, q, r]) {
        pos.set(v, k * 3);
        col[k * 3] = _c.r;
        col[k * 3 + 1] = _c.g;
        col[k * 3 + 2] = _c.b;
        k++;
      }
    };
    for (const node of drawn) {
      const lat = tileLat(node.y + 0.5, node.z);
      const lon = tileLon(node.x + 0.5, node.z);
      const width = (2 * Math.PI * WGS84_A * Math.cos(lat)) / 2 ** node.z; // m, west to east
      geodeticToEcef(lat, lon, groundAt(node) + width * LIFT, _p);
      const cx = _p[0] - viewer.x;
      const cy = _p[1] - viewer.y;
      const cz = _p[2] - viewer.z;
      const sinLat = Math.sin(lat);
      const cosLat = Math.cos(lat);
      const sinLon = Math.sin(lon);
      const cosLon = Math.cos(lon);
      // (over the horizon: the level there faces away from the viewer)
      if (cosLat * cosLon * cx + cosLat * sinLon * cy + sinLat * cz > 0) continue;
      // east and north, level there
      const e = [-sinLon, cosLon, 0];
      const n = [-sinLat * cosLon, -sinLat * sinLon, cosLat];
      const at = (a, b) => [cx + e[0] * a + n[0] * b, cy + e[1] * a + n[1] * b, cz + e[2] * a + n[2] * b];
      const t = maxZoom > minZoom ? THREE.MathUtils.clamp((node.z - minZoom) / (maxZoom - minZoom), 0, 1) : 1;
      _c.setHSL(t / 3, 1, 0.5); // (red 0°, yellow, green 120°)
      const s = (width * SHARE) / 2;
      const outer = [at(-s, -s), at(s, -s), at(s, s), at(-s, s)];
      if (node.refining === frame || node.swap) {
        // a frame round a square hole: a quad a side
        const h = s * HOLE;
        const inner = [at(-h, -h), at(h, -h), at(h, h), at(-h, h)];
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          tri(outer[i], outer[j], inner[j]);
          tri(outer[i], inner[j], inner[i]);
        }
      } else {
        tri(outer[0], outer[1], outer[2]);
        tri(outer[0], outer[2], outer[3]);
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
