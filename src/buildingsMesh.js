// Map → Buildings, off the page's thread (in the tile worker): a vector tile
// of OpenFreeMap's (OpenMapTiles' schema: Mapbox Vector Tile protobuf) read
// for its `building` layer, and each building's footprint stood up as a
// block: walls from a little below the ground to its height
// (`render_height`, from OpenStreetMap's height or levels), a flat roof on
// top (triangulated by earcut). Parts lifted off the ground
// (`render_min_height`: an overhang, a bridge's deck) start that high.
//
// Footprints are clipped to the tile, and no walls are stood up along the
// cut, so a building across two tiles meets itself without a seam. Each one
// stands on the lowest ground under its outline (the elevation tile at the
// same zoom, as the terrain is drawn from), its walls carried SINK_M lower
// so slopes, and coarser ground drawn further off, don't show a gap beneath.
//
// Vertices are relative to the tile's centre (ECEF), with flat normals, and
// a uv: where in the tile (Web Mercator, 0-1 from the north-west corner) the
// footprint point under it lies, so the ground's own image can be looked up
// there (the roof shows the photo from above; each wall, its footprint edge's
// colours run up it, in stripes: see buildings.js).

import { Earcut } from 'three/src/extras/Earcut.js';
import { geodeticToEcef, surfaceNormal, tileLat, tileLon } from './geo.js';

const SINK_M = 20; // walls carried this far below the ground under the building
const DEFAULT_HEIGHT_M = 5; // (OpenMapTiles' own default, for a building with neither height nor levels)

// --- Mapbox Vector Tile (protobuf): just what's needed for the building layer

class Reader {
  constructor(bytes) {
    this.b = bytes;
    this.p = 0;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  varint() {
    let v = 0;
    let shift = 0;
    for (;;) {
      const byte = this.b[this.p++];
      // (past 2^31: multiply, since JavaScript's bit operations are 32-bit)
      v += shift < 28 ? (byte & 0x7f) << shift : (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return v;
      shift += 7;
    }
  }
  skip(type) {
    if (type === 0) this.varint();
    else if (type === 1) this.p += 8;
    else if (type === 2) {
      const n = this.varint(); // (read first: `this.p += this.varint()` would add to the p before it)
      this.p += n;
    }
    else if (type === 5) this.p += 4;
    else throw new Error(`protobuf: wire type ${type}`);
  }
  bytes() {
    const n = this.varint();
    const out = this.b.subarray(this.p, this.p + n);
    this.p += n;
    return out;
  }
  /** Each field of the message ending at `end`: f(field, wireType). */
  fields(end, f) {
    while (this.p < end) {
      const key = this.varint();
      const before = this.p;
      f(key >> 3, key & 7);
      if (this.p === before) this.skip(key & 7); // (not read: skipped)
    }
  }
}

const decoder = new TextDecoder();
const zigzag = (n) => (n >>> 1) ^ -(n & 1);

function readValue(r, end) {
  let value = null;
  r.fields(end, (field, type) => {
    if (field === 1) value = decoder.decode(r.bytes());
    else if (field === 2) (value = r.view.getFloat32(r.p, true)), (r.p += 4);
    else if (field === 3) (value = r.view.getFloat64(r.p, true)), (r.p += 8);
    else if (field === 4 || field === 5) value = r.varint();
    else if (field === 6) value = zigzag(r.varint());
    else if (field === 7) value = r.varint() !== 0;
    else r.skip(type);
  });
  return value;
}

/** The tile's `building` layer: { extent, features: [{ props, geometry (command integers) }] }, or null. */
function buildingLayer(bytes) {
  const r = new Reader(bytes);
  let found = null;
  r.fields(bytes.length, (field, type) => {
    if (field !== 3 || type !== 2 || found) return;
    const end = r.varint() + r.p; // (the length read first: then where it starts)
    const start = r.p;
    // the name first (it's usually first, but not necessarily)
    let name = null;
    r.fields(end, (f) => (f === 1 ? (name = decoder.decode(r.bytes())) : undefined));
    if (name !== 'building') return void (r.p = end);
    r.p = start;
    const keys = [];
    const values = [];
    const raw = [];
    let extent = 4096;
    r.fields(end, (f, t) => {
      if (f === 3) keys.push(decoder.decode(r.bytes()));
      else if (f === 4) {
        const e = r.varint() + r.p; // (the length read first: then where it starts)
        values.push(readValue(r, e));
        r.p = e;
      } else if (f === 5) extent = r.varint();
      else if (f === 2) {
        const e = r.varint() + r.p; // (the length read first: then where it starts)
        const feature = { tags: [], geometry: [], type: 0 };
        r.fields(e, (ff, tt) => {
          if (ff === 2 || ff === 4) {
            const into = ff === 2 ? feature.tags : feature.geometry;
            if (tt === 2) {
              const pe = r.varint() + r.p; // (the length read first: then where it starts)
              while (r.p < pe) into.push(r.varint());
            } else into.push(r.varint());
          } else if (ff === 3) feature.type = r.varint();
          else r.skip(tt);
        });
        r.p = e;
        raw.push(feature);
      } else r.skip(t);
    });
    const features = [];
    for (const f of raw) {
      if (f.type !== 3) continue; // (polygons only)
      const props = {};
      for (let i = 0; i + 1 < f.tags.length; i += 2) props[keys[f.tags[i]]] = values[f.tags[i + 1]];
      features.push({ props, geometry: f.geometry });
    }
    found = { extent, features };
  });
  return found;
}

/** A polygon feature's geometry as polygons: [[outer ring, ...holes]], each ring [x0, y0, x1, y1, ...] (tile units). */
function polygons(geometry) {
  const rings = [];
  let x = 0;
  let y = 0;
  let ring = null;
  for (let i = 0; i < geometry.length; ) {
    const command = geometry[i] & 7;
    const count = geometry[i++] >> 3;
    if (command === 7) {
      if (ring && ring.length >= 6) rings.push(ring);
      ring = null;
      continue;
    }
    for (let k = 0; k < count; k++) {
      x += zigzag(geometry[i++]);
      y += zigzag(geometry[i++]);
      if (command === 1) ring = [x, y];
      else ring?.push(x, y);
    }
  }
  // an outer ring (positive area, y down) starts a polygon; holes (negative) join the last
  const out = [];
  for (const r of rings) {
    let area = 0;
    for (let i = 0, n = r.length; i < n; i += 2) {
      const j = (i + 2) % n;
      area += r[i] * r[j + 1] - r[j] * r[i + 1];
    }
    if (area > 0) out.push([r]);
    else if (area < 0 && out.length) out[out.length - 1].push(r);
  }
  return out;
}

/** Ring `ring` (flat x, y) clipped to the square 0..e (Sutherland–Hodgman). */
function clipRing(ring, e) {
  let pts = ring;
  const edges = [
    (x) => x >= 0, (x, y) => y >= 0, (x) => x <= e, (x, y) => y <= e,
  ];
  const cut = [
    (ax, ay, bx, by) => [0, ay + ((by - ay) * (0 - ax)) / (bx - ax)],
    (ax, ay, bx, by) => [ax + ((bx - ax) * (0 - ay)) / (by - ay), 0],
    (ax, ay, bx, by) => [e, ay + ((by - ay) * (e - ax)) / (bx - ax)],
    (ax, ay, bx, by) => [ax + ((bx - ax) * (e - ay)) / (by - ay), e],
  ];
  for (let s = 0; s < 4; s++) {
    const inside = edges[s];
    const out = [];
    const n = pts.length;
    if (!n) return out;
    for (let i = 0; i < n; i += 2) {
      const ax = pts[(i - 2 + n) % n];
      const ay = pts[(i - 1 + n) % n];
      const bx = pts[i];
      const by = pts[i + 1];
      const aIn = inside(ax, ay);
      const bIn = inside(bx, by);
      if (bIn) {
        if (!aIn) out.push(...cut[s](ax, ay, bx, by));
        out.push(bx, by);
      } else if (aIn) out.push(...cut[s](ax, ay, bx, by));
    }
    pts = out;
  }
  return pts.length >= 6 ? pts : [];
}

/**
 * The buildings of vector tile `bytes` (Uint8Array) at tile (z, x, y), stood
 * on `groundAt(u, v)` (the ground's height, m, at tile fraction u, v; 0 with
 * Terrain off): { positions, normals (Int8, ×127), uvs, index, center,
 * radius, minH, maxH, count } or null if none.
 */
export function buildBuildings(bytes, z, x, y, groundAt) {
  const layer = buildingLayer(bytes);
  if (!layer || !layer.features.length) return null;
  const e = layer.extent;
  const pos = [];
  const nor = [];
  const index = [];
  const uv = [];
  const p = [0, 0, 0];
  let minH = Infinity;
  let maxH = -Infinity;
  let count = 0;
  const lonAt = (tx) => tileLon(x + tx / e, z);
  const latAt = (ty) => tileLat(y + ty / e, z);
  const centerLat = tileLat(y + 0.5, z);
  const centerLon = tileLon(x + 0.5, z);
  const vertex = (lat, lon, h, n, tx, ty) => {
    geodeticToEcef(lat, lon, h, p);
    pos.push(p[0], p[1], p[2]);
    uv.push(tx / e, ty / e);
    nor.push(Math.round(n[0] * 127), Math.round(n[1] * 127), Math.round(n[2] * 127), 0);
    return pos.length / 3 - 1;
  };
  const onEdge = (ax, ay, bx, by) => (ax === bx && (ax <= 0 || ax >= e)) || (ay === by && (ay <= 0 || ay >= e));

  for (const { props, geometry } of layer.features) {
    if (props.hide_3d === true) continue;
    const height = Number(props.render_height ?? DEFAULT_HEIGHT_M);
    const minHeight = Number(props.render_min_height ?? 0);
    if (!(height > minHeight)) continue;
    for (const poly of polygons(geometry)) {
      // the lowest ground under the whole outline (as both tiles of one across their edge see it)
      let ground = Infinity;
      const outer = poly[0];
      for (let i = 0; i < outer.length; i += 2) ground = Math.min(ground, groundAt(outer[i] / e, outer[i + 1] / e));
      if (!Number.isFinite(ground)) ground = 0;
      const clipped = clipRing(outer, e);
      if (!clipped.length) continue; // (only in the tile's buffer: the neighbour's to draw)
      const rings = [clipped, ...poly.slice(1).map((r) => clipRing(r, e)).filter((r) => r.length)];
      const top = ground + height;
      const bottom = minHeight > 0 ? ground + minHeight : ground - SINK_M;
      minH = Math.min(minH, bottom);
      maxH = Math.max(maxH, top);
      count++;
      // the roof: one triangulation over the rings (holes after the outer)
      const flat = [];
      const holes = [];
      for (const r of rings) {
        if (flat.length) holes.push(flat.length / 2);
        for (let i = 0; i < r.length; i++) flat.push(r[i]);
      }
      const tris = Earcut.triangulate(flat, holes, 2);
      if (tris.length) {
        const first = pos.length / 3;
        for (let i = 0; i < flat.length; i += 2) {
          const lat = latAt(flat[i + 1]);
          const lon = lonAt(flat[i]);
          vertex(lat, lon, top, surfaceNormal(lat, lon), flat[i], flat[i + 1]);
        }
        for (const t of tris) index.push(first + t);
      }
      // the walls: a quad an edge, its own four vertices (flat shaded)
      const a = [0, 0, 0];
      const b = [0, 0, 0];
      for (const r of rings) {
        const n = r.length;
        for (let i = 0; i < n; i += 2) {
          const ax = r[i];
          const ay = r[i + 1];
          const bx = r[(i + 2) % n];
          const by = r[(i + 3) % n];
          if (onEdge(ax, ay, bx, by)) continue; // (the tile's edge cuts the building: no wall there)
          const latA = latAt(ay);
          const lonA = lonAt(ax);
          const latB = latAt(by);
          const lonB = lonAt(bx);
          geodeticToEcef(latA, lonA, bottom, a);
          geodeticToEcef(latB, lonB, bottom, b);
          const up = surfaceNormal(latA, lonA);
          // across the wall: along it × up (which way out doesn't matter: the shader turns it to the eye)
          const dx = b[0] - a[0];
          const dy = b[1] - a[1];
          const dz = b[2] - a[2];
          let nx = dy * up[2] - dz * up[1];
          let ny = dz * up[0] - dx * up[2];
          let nz = dx * up[1] - dy * up[0];
          const len = Math.hypot(nx, ny, nz);
          if (len < 1e-9) continue;
          nx /= len;
          ny /= len;
          nz /= len;
          const wn = [nx, ny, nz];
          const i0 = vertex(latA, lonA, bottom, wn, ax, ay);
          vertex(latB, lonB, bottom, wn, bx, by);
          vertex(latB, lonB, top, wn, bx, by);
          vertex(latA, lonA, top, wn, ax, ay);
          index.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
        }
      }
    }
  }
  if (!index.length) return null;
  // relative to the tile's centre, halfway up the buildings
  const center = geodeticToEcef(centerLat, centerLon, (minH + maxH) / 2);
  const positions = new Float32Array(pos.length);
  let radius = 0;
  for (let i = 0; i < pos.length; i += 3) {
    const dx = pos[i] - center[0];
    const dy = pos[i + 1] - center[1];
    const dz = pos[i + 2] - center[2];
    positions[i] = dx;
    positions[i + 1] = dy;
    positions[i + 2] = dz;
    radius = Math.max(radius, dx * dx + dy * dy + dz * dz);
  }
  const vertices = pos.length / 3;
  return {
    positions,
    normals: new Int8Array(nor),
    uvs: new Float32Array(uv),
    index: vertices > 65535 ? new Uint32Array(index) : new Uint16Array(index),
    center,
    radius: Math.sqrt(radius),
    minH,
    maxH,
    count,
  };
}
