// Off the page's thread: a tile's ground. Fetches (and caches) the elevation
// tile covering it, decodes its heights, and builds the tile's mesh: a grid
// of SEGMENTS × SEGMENTS quads over its patch of the Earth, plus a skirt
// hanging down from its edges (hiding the cracks where a finer tile meets a
// coarser one). Vertices are relative to the tile's centre, so they keep
// their precision in 32-bit floats; the centre goes back in full.
//
// Message in:  { type: 'build', id, z, x, y, ez, ex, ey, terrain, segments, url }
//              { type: 'cancel', id }
// Message out: { id, positions, heights, center, radius, minH, maxH } | { id, error }
//
// Layers → Location Markers: { type: 'labels', id, z, x, y, url } → { id, labels: [...] } (see placeLabels.js)
// Layers → Clouds: { type: 'clouds', id, url, elevationUrl } (the world) and { type: 'cloudPatch', id, parts, width, height,
//   colormap | grey, blockX, blockY } (round the viewer) → { id, clouds (RGBA bytes), width, height, … }
// Layers → Wind: { type: 'wind', id, bucket, res, levels, vertical } → { id, ni, nj, levels, u, v, w, texture, valid, run }
// Layers → Precipitation: { type: 'rain', id, bucket, res } → { id, ni, nj, data, valid, run }
// The Moon's ground, or another world's: { type: 'moonBuild', id, z, x, y, ez, ex, ey, terrain, segments, url, radius, range, dn0, offset, low, step, edges, flattening } → as 'build' (see moonGlobe.js)
// Layers → Buildings: { type: 'buildings', id, z, x, y, url, elevationUrl (null: Terrain off) }
//   → { id, mesh: { positions, normals, uvs, index, center, radius, minH, maxH, count } | null } (see buildingsMesh.js)

import { fetchTile } from './tileCache.js';
import { edgeLoop, geodeticToEcef, shapeOf, tileLat, tileLon } from './geo.js';
import { buildBuildings } from './buildingsMesh.js';
import { placeLabels } from './placeLabels.js';
import { decodeGrib2 } from './grib2.js';
import { paletteReader, parsePalette } from './irPalette.js';

const SIZE = 256; // an elevation tile's pixels a side
const MAX_KEPT = 48; // decoded elevation tiles kept in memory (256 KB each)
const kept = new Map(); // url -> Promise<Float32Array | null>, oldest first
const cancelled = new Set();

let canvas = null;
let ctx = null;

/**
 * Terrarium PNG to heights in metres (row 0 the north edge), the sea floor
 * at sea level and spikes taken out (see despike). `pixelM`: a pixel's width.
 */
async function decode(blob, pixelM) {
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  if (!canvas) {
    canvas = new OffscreenCanvas(SIZE, SIZE);
    ctx = canvas.getContext('2d', { willReadFrequently: true });
  }
  ctx.clearRect(0, 0, SIZE, SIZE);
  ctx.drawImage(bitmap, 0, 0, SIZE, SIZE);
  bitmap.close?.();
  const rgba = ctx.getImageData(0, 0, SIZE, SIZE).data;
  const heights = new Float32Array(SIZE * SIZE);
  // (the sea floor isn't shown: oceans lie at sea level; so do the data's voids, thousands of metres deep)
  for (let i = 0, p = 0; i < heights.length; i++, p += 4) heights[i] = Math.max(0, rgba[p] * 256 + rgba[p + 1] + rgba[p + 2] / 256 - 32768);
  return despike(heights, pixelM);
}

const SPIKE_M = 30; // a pixel this much (plus a 45° slope's rise over a pixel) above or below its neighbours is an error in the data
const _ring = new Float32Array(8);

/**
 * The elevation tiles have errors: single pixels (or pairs) hundreds of
 * metres above or below the ground round them, which would stand out of the
 * ground as needles. A pixel further above its second-highest neighbour (or
 * below its second-lowest) than real ground can rise over a pixel takes the
 * middle of its neighbours' heights instead.
 */
function despike(heights, pixelM) {
  const limit = SPIKE_M + pixelM;
  const source = heights.slice();
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      let k = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const xx = Math.min(SIZE - 1, Math.max(0, x + dx));
          const yy = Math.min(SIZE - 1, Math.max(0, y + dy));
          _ring[k++] = source[yy * SIZE + xx];
        }
      _ring.sort();
      const h = source[y * SIZE + x];
      if (h - _ring[6] > limit || _ring[1] - h > limit) heights[y * SIZE + x] = (_ring[3] + _ring[4]) / 2;
    }
  return heights;
}

/** Elevation tile `url`'s heights (decoded once, kept), whose pixels are `pixelM` wide. */
function elevation(url, pixelM) {
  let entry = kept.get(url);
  if (entry) {
    kept.delete(url); // (most recently used: to the end)
    kept.set(url, entry);
    return entry;
  }
  entry = fetchTile(url).then((blob) => (blob ? decode(blob, pixelM) : null));
  entry.catch(() => kept.delete(url)); // (failed: tried again next time)
  kept.set(url, entry);
  while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value);
  return entry;
}

/** Bilinear height at elevation-image pixel (px, py), clamped to the image. */
function sample(heights, px, py) {
  const x = Math.min(SIZE - 1, Math.max(0, px));
  const y = Math.min(SIZE - 1, Math.max(0, py));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(SIZE - 1, x0 + 1);
  const y1 = Math.min(SIZE - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const a = heights[y0 * SIZE + x0] * (1 - fx) + heights[y0 * SIZE + x1] * fx;
  const b = heights[y1 * SIZE + x0] * (1 - fx) + heights[y1 * SIZE + x1] * fx;
  return a * (1 - fy) + b * fy;
}

async function build({ id, z, x, y, ez, ex, ey, terrain, segments: n, url }) {
  // (a pixel's width in metres, at the elevation tile's middle)
  const pixelM = (2 * Math.PI * 6378137 * Math.cos(tileLat(ey + 0.5, ez))) / 2 ** ez / SIZE;
  const source = terrain && url ? await elevation(url, pixelM) : null;
  if (cancelled.delete(id)) return null;
  const side = n + 1;
  const heights = new Float32Array(side * side);
  // where this tile lies in its elevation tile (an ancestor, or itself)
  const scale = 2 ** (z - ez);
  const ox = x - ex * scale;
  const oy = y - ey * scale;
  let minH = Infinity;
  let maxH = -Infinity;
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const h = source ? Math.max(0, sample(source, ((ox + i / n) / scale) * SIZE - 0.5, ((oy + j / n) / scale) * SIZE - 0.5)) : 0;
      heights[j * side + i] = h;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  // the centre: the middle of the tile in Mercator, halfway up its heights
  const center = geodeticToEcef(tileLat(y + 0.5, z), tileLon(x + 0.5, z), (minH + maxH) / 2);
  // the grid, then the skirt: one vertex below each edge vertex, going round
  // the edge clockwise as seen from above (north edge west to east, east edge
  // north to south, south edge east to west, west edge south to north)
  const ring = n * 4;
  const positions = new Float32Array((side * side + ring) * 3);
  const p = [0, 0, 0];
  let radius = 0;
  const lats = Array.from({ length: side }, (_, j) => tileLat(y + j / n, z));
  const lons = Array.from({ length: side }, (_, i) => tileLon(x + i / n, z));
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      geodeticToEcef(lats[j], lons[i], heights[j * side + i], p);
      const k = (j * side + i) * 3;
      positions[k] = p[0] - center[0];
      positions[k + 1] = p[1] - center[1];
      positions[k + 2] = p[2] - center[2];
      radius = Math.max(radius, Math.hypot(positions[k], positions[k + 1], positions[k + 2]));
    }
  // skirts hang a little more than a cell's width (what a coarser neighbour can be off by)
  const tileMetres = ((lons[n] - lons[0]) * 6378137 * Math.cos((lats[0] + lats[n]) / 2)) / n;
  const depth = Math.max(20, tileMetres * 1.5 + (maxH - minH) * 0.1);
  edgeLoop(n).forEach(([i, j], r) => {
    geodeticToEcef(lats[j], lons[i], heights[j * side + i] - depth, p);
    const k = (side * side + r) * 3;
    positions[k] = p[0] - center[0];
    positions[k + 1] = p[1] - center[1];
    positions[k + 2] = p[2] - center[2];
  });
  return { id, positions, heights, center, radius, minH, maxH };
}

// The Moon, or another world (see moonGlobe.js): its tiles equirectangular
// (2 × 1 at zoom 0), its heights NASA Trek's: 8-bit grey over one stretch for
// the whole world (`range`, m: from DN `dn0` to 255; the Moon's LOLA DEM from
// 1, about 78 m a step), less `offset` (Vesta's are radii), above a sphere of
// `radius`; where the alpha's 0, no height known (the sphere's). The grid's
// normals come back too (lit by them, no air).
const moonKept = new Map(); // url -> Promise<Float32Array | null>

function moonHeights(url, [lo, hi], dn0 = 1, offset = 0, low = null, fine = 1) {
  let entry = moonKept.get(url);
  if (entry) {
    moonKept.delete(url);
    moonKept.set(url, entry);
    return entry;
  }
  entry = fetchTile(url).then(async (blob) => {
    if (!blob) return null;
    const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    if (!canvas) {
      canvas = new OffscreenCanvas(SIZE, SIZE);
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.drawImage(bitmap, 0, 0, SIZE, SIZE);
    bitmap.close?.();
    const rgba = ctx.getImageData(0, 0, SIZE, SIZE).data;
    const heights = new Float32Array(SIZE * SIZE);
    const step = (hi - lo) / (255 - dn0);
    const valid = new Uint8Array(SIZE * SIZE);
    let gaps = 0;
    for (let i = 0, p = 0; i < heights.length; i++, p += 4) {
      valid[i] = rgba[p + 3] >= 128 ? 1 : 0;
      if (low != null) heights[i] = low + (rgba[p] * 256 + rgba[p + 1]) * fine - offset; // (16 bits: sources.js WORLD_TILES)
      else heights[i] = valid[i] ? lo + (Math.max(dn0, rgba[p]) - dn0) * step - offset : 0;
      gaps += 1 - valid[i];
    }
    if (gaps && gaps < heights.length) fillGaps(heights, valid);
    return heights;
  });
  entry.catch(() => moonKept.delete(url));
  moonKept.set(url, entry);
  while (moonKept.size > MAX_KEPT) moonKept.delete(moonKept.keys().next().value);
  return entry;
}

/**
 * No data in a height tile (clear pixels: a map's edge, a gap in its coverage) filled from the nearest heights along
 * its row, then rows with none from the nearest row that has some: not 0, which on a world whose ground is far from its
 * mean radius (Vesta's south, its basin) would stand up as a wall kilometres high.
 */
function fillGaps(heights, valid) {
  const rowHas = new Uint8Array(SIZE);
  for (let y = 0; y < SIZE; y++) {
    const o = y * SIZE;
    let last = -1;
    for (let x = 0; x < SIZE; x++) {
      if (!valid[o + x]) continue;
      if (last < 0) for (let k = 0; k < x; k++) heights[o + k] = heights[o + x]; // (the row's start, before its first)
      else for (let k = last + 1; k < x; k++) heights[o + k] = x - k < k - last ? heights[o + x] : heights[o + last];
      last = x;
    }
    if (last < 0) continue;
    for (let k = last + 1; k < SIZE; k++) heights[o + k] = heights[o + last]; // (its end, after its last)
    rowHas[y] = 1;
  }
  for (let y = 0; y < SIZE; y++) {
    if (rowHas[y]) continue;
    let d = 1;
    while (!(y - d >= 0 && rowHas[y - d]) && !(y + d < SIZE && rowHas[y + d])) d++;
    const from = y - d >= 0 && rowHas[y - d] ? y - d : y + d;
    heights.copyWithin(y * SIZE, from * SIZE, from * SIZE + SIZE);
  }
}

let MOON_R = 1737400; // (the world being built's radius: set by each build)
const moonPoint = (lat, lon, h, out) => {
  const r = MOON_R + h;
  const c = Math.cos(lat);
  out[0] = r * c * Math.cos(lon);
  out[1] = r * c * Math.sin(lon);
  out[2] = r * Math.sin(lat);
  return out;
};

async function moonBuild({ id, z, x, y, ez, ex, ey, terrain, segments: n, url, radius: bodyRadius, range, dn0, offset, low, step, edges, flattening = 0 }) {
  const source = terrain && url ? await moonHeights(url, range, dn0, offset, low, step) : null;
  if (cancelled.delete(id)) return null;
  MOON_R = bodyRadius; // (after the wait: nothing else runs between here and the end)
  const side = n + 1;
  const span = Math.PI / 2 ** z; // (a tile's width and height, rad)
  const west = -Math.PI + x * span;
  const north = Math.PI / 2 - y * span;
  const scale = 2 ** (z - ez);
  const ox = x - ex * scale;
  const oy = y - ey * scale;
  // the heights a cell beyond the edges too (for the normals there)
  const wide = side + 2;
  const all = new Float32Array(wide * wide);
  // (a tile's samples: each its pixel's middle; or, `edges`, from one edge of it to the other, so neighbours meet)
  const at = edges ? (f) => f * (SIZE - 1) : (f) => f * SIZE - 0.5;
  for (let j = -1; j <= n + 1; j++) {
    const shape = shapeOf(bodyRadius, flattening, north - (j / n) * span);
    for (let i = -1; i <= n + 1; i++) all[(j + 1) * wide + i + 1] = (source ? sample(source, at((ox + i / n) / scale), at((oy + j / n) / scale)) : 0) + shape;
  }
  const heights = new Float32Array(side * side);
  let minH = Infinity;
  let maxH = -Infinity;
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const h = all[(j + 1) * wide + i + 1];
      heights[j * side + i] = h;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  const lat = (j) => Math.max(-Math.PI / 2, Math.min(Math.PI / 2, north - (j / n) * span));
  const lon = (i) => west + (i / n) * span;
  const center = moonPoint(north - span / 2, west + span / 2, (minH + maxH) / 2, [0, 0, 0]);
  const ring = n * 4;
  const positions = new Float32Array((side * side + ring) * 3);
  const normals = new Float32Array((side * side + ring) * 3);
  const p = [0, 0, 0];
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  const c = [0, 0, 0];
  const d = [0, 0, 0];
  let radius = 0;
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      moonPoint(lat(j), lon(i), heights[j * side + i], p);
      const k = (j * side + i) * 3;
      positions[k] = p[0] - center[0];
      positions[k + 1] = p[1] - center[1];
      positions[k + 2] = p[2] - center[2];
      radius = Math.max(radius, Math.hypot(positions[k], positions[k + 1], positions[k + 2]));
      // the normal: across the grid (east minus west) × (north minus south); the sphere's up where that's degenerate (a pole)
      moonPoint(lat(j), lon(i + 1), all[(j + 1) * wide + i + 2], a);
      moonPoint(lat(j), lon(i - 1), all[(j + 1) * wide + i], b);
      moonPoint(lat(j - 1), lon(i), all[j * wide + i + 1], c);
      moonPoint(lat(j + 1), lon(i), all[(j + 2) * wide + i + 1], d);
      const ex_ = a[0] - b[0], ey_ = a[1] - b[1], ez_ = a[2] - b[2];
      const nx_ = c[0] - d[0], ny_ = c[1] - d[1], nz_ = c[2] - d[2];
      let nx = ey_ * nz_ - ez_ * ny_;
      let ny = ez_ * nx_ - ex_ * nz_;
      let nz = ex_ * ny_ - ey_ * nx_;
      let len = Math.hypot(nx, ny, nz);
      if (len < 1e-6 || Math.hypot(ex_, ey_, ez_) < 1e-3) {
        len = Math.hypot(p[0], p[1], p[2]);
        nx = p[0];
        ny = p[1];
        nz = p[2];
      }
      normals[k] = nx / len;
      normals[k + 1] = ny / len;
      normals[k + 2] = nz / len;
    }
  const cellM = (span * MOON_R) / n;
  const depth = Math.max(50, cellM * 1.5 + (maxH - minH) * 0.1);
  edgeLoop(n).forEach(([i, j], r) => {
    moonPoint(lat(j), lon(i), heights[j * side + i] - depth, p);
    const k = (side * side + r) * 3;
    const e = (j * side + i) * 3;
    positions[k] = p[0] - center[0];
    positions[k + 1] = p[1] - center[1];
    positions[k + 2] = p[2] - center[2];
    normals[k] = normals[e];
    normals[k + 1] = normals[e + 1];
    normals[k + 2] = normals[e + 2];
  });
  return { id, positions, normals, heights, center, radius, minH, maxH };
}

// Clouds (Layers → Clouds), from images of longwave infrared, as brightness
// temperatures (K): the world from NOAA's geostationary mosaic (its grey
// falls 0.504 K a step, 83 at 20 °C: fitted against GOES-East's calibrated
// palette), and round the viewer one satellite's own, finer (see
// sources.js CLOUD_DETAIL). Clear ground's temperature is estimated
// locally: the warmest few percent (BACKGROUND_PERCENTILE) of the pixels in
// the 3 × 3 blocks (BLOCK_DEG each) round each block: even under a big storm,
// some of that is clear. So cold land in winter isn't taken for cloud, nor
// warm tropics for clear. Colder than that background by CLOUD_K and more is
// cloud; its top is as high as the air is that much colder (LAPSE_K_PER_KM).
// Out: RGBA bytes, R the cloud's cover (0 to 1), G its top's height (0 to
// MAX_TOP_KM), B 255 where there's data (clear or not), A the temperature seen from above (TOP_K).
//
// By day, visible light (the same satellites' red or visible channel, where
// there's one: `vis`, 0 to 1, NaN where none) adds to it: the low, warm cloud
// the infrared barely sees (fog, stratocumulus) is bright, and a little colder
// than clear ground (VIS_COVER). Its brightness is taken as if the Sun were
// high (dim near sunset, it's brightened: see visNormal).
//
// And a second image, the clouds' shading (see clouds.js), every SHADE_STEP
// pixels (`step`): R, G the cloud tops' slope east and north (128 flat, ±127
// SLOPE_ENC: the tops' heights, cover × top, smoothed), B how far a top lies
// in a hollow below the tops round it (0 to 255 for 0 to HOLLOW_KM), A by day
// the visible light's fine detail (its difference from its own blur, × DETAIL_GAIN:
// 128 none, 0 for no visible light at all where `noVis` is 0).
const gmgsiKelvin = (grey) => 293.15 - (grey - 83) * 0.504;
const BLOCK_DEG = 2.8;
const BACKGROUND_PERCENTILE = 0.05;
const CLOUD_K = [8, 24]; // colder than clear ground by this: from no cloud to full cover
const LAPSE_K_PER_KM = 6.5;
export const MAX_TOP_KM = 15;
const TOP_K = [180, 320]; // (as cloudShared.js's)
const VIS_COVER = { bright: [0.38, 0.62], colder: [2, 6], max: 0.85, topKm: 1.5 };
const SLOPE_ENC = 4; // (a slope of 1 / SLOPE_ENC, or steeper, is the most the bytes hold)
const HOLLOW_KM = 1.5;
const DETAIL_GAIN = 3;
const BIN_K0 = 160; // (temperatures binned by half kelvins from this, for the background)
const BINS = 400;

/** An image's pixels (RGBA bytes), fetched: { px, w, h }. */
async function fetchPixels(url) {
  const response = await fetch(url, { credentials: 'omit', cache: 'no-cache' });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${new URL(url).host}`);
  const type = response.headers.get('content-type') ?? '';
  if (!type.startsWith('image/')) throw new Error(`not an image from ${new URL(url).host}: ${(await response.text()).slice(0, 200)}`);
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const { width: w, height: h } = bitmap;
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  return { px: ctx.getImageData(0, 0, w, h).data, w, h };
}

/**
 * Cloud cover and top heights from temperatures `K` (w × h, NaN where no
 * satellite sees), blocks `bx` × `by` pixels; `wrap`: the image goes round
 * the world east to west.
 */
function analyseTemperatures(K, w, h, bx, by, wrap, vis = null, geo = null) {
  const bw = Math.ceil(w / bx);
  const bh = Math.ceil(h / by);
  const histograms = new Uint32Array(bw * bh * BINS);
  const bins = new Int16Array(w * h).fill(-1);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const t = K[y * w + x];
      if (Number.isNaN(t)) continue;
      const b = Math.min(BINS - 1, Math.max(0, Math.round((t - BIN_K0) * 2)));
      bins[y * w + x] = b;
      histograms[(Math.floor(y / by) * bw + Math.floor(x / bx)) * BINS + b]++;
    }
  // each block's clear-ground temperature: the warm percentile of it and its eight neighbours together
  const background = new Float32Array(bw * bh).fill(NaN);
  const sum = new Uint32Array(BINS);
  for (let j = 0; j < bh; j++)
    for (let i = 0; i < bw; i++) {
      sum.fill(0);
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const jj = j + dy;
        if (jj < 0 || jj >= bh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          let ii = i + dx;
          if (wrap) ii = (ii + bw) % bw;
          else if (ii < 0 || ii >= bw) continue;
          const base = (jj * bw + ii) * BINS;
          for (let v = 0; v < BINS; v++) {
            sum[v] += histograms[base + v];
            count += histograms[base + v];
          }
        }
      }
      if (count < Math.min(bx * by, 32)) continue;
      const want = count * BACKGROUND_PERCENTILE;
      let seen = 0;
      for (let v = BINS - 1; v >= 0; v--) {
        seen += sum[v];
        if (seen >= want) {
          background[j * bw + i] = BIN_K0 + v / 2;
          break;
        }
      }
    }
  // (between blocks' middles, bilinearly; blocks with no data: their neighbours')
  const bgAt = (x, y) => {
    const fx = wrap ? x / bx - 0.5 : Math.min(bw - 1, Math.max(0, x / bx - 0.5));
    const fy = Math.min(bh - 1, Math.max(0, y / by - 0.5));
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    let total = 0;
    let weight = 0;
    for (const [xx, yy, wgt] of [
      [x0, y0, (1 - (fx - x0)) * (1 - (fy - y0))],
      [x0 + 1, y0, (fx - x0) * (1 - (fy - y0))],
      [x0, y0 + 1, (1 - (fx - x0)) * (fy - y0)],
      [x0 + 1, y0 + 1, (fx - x0) * (fy - y0)],
    ]) {
      const b = background[Math.min(bh - 1, yy) * bw + (wrap ? (xx + bw) % bw : Math.min(bw - 1, xx))]; // (round the world: the same either side of the date line)
      if (!Number.isNaN(b)) {
        total += b * wgt;
        weight += wgt;
      }
    }
    return weight ? total / weight : 299;
  };
  const out = new Uint8Array(w * h * 4);
  const sun = geo ? sunAt(geo.time) : null;
  for (let y = 0; y < h; y++) {
    const lat = geo ? geo.north - ((y + 0.5) / h) * (geo.north - geo.south) : 0;
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      out[k * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0.004, ((bins[k] < 0 ? 273 : K[k]) - TOP_K[0]) / (TOP_K[1] - TOP_K[0])))); // (clear sky's too: it's blended with its neighbours')
      if (bins[k] < 0) continue; // (no satellite sees there: the poles, or past the disc's edge)
      const i = k * 4;
      out[i + 2] = 255;
      const colder = bgAt(x, y) - K[k]; // K colder than clear ground
      const t = Math.min(1, Math.max(0, (colder - CLOUD_K[0]) / (CLOUD_K[1] - CLOUD_K[0])));
      let cover = t * t * (3 - 2 * t);
      let top = Math.min(MAX_TOP_KM, Math.max(0.5, colder / LAPSE_K_PER_KM));
      // by day, bright and a little colder than clear ground: low cloud the infrared misses
      if (vis && !Number.isNaN(vis[k])) {
        const sinSun = sunHeight(sun, lat, geo.west + ((x + 0.5) / w) * (geo.east - geo.west));
        const low = smooth(0.03, 0.2, sinSun) * smooth(...VIS_COVER.bright, visNormal(vis[k], sinSun)) * smooth(...VIS_COVER.colder, colder) * VIS_COVER.max;
        if (low > cover) {
          cover = low;
          top = Math.max(top, VIS_COVER.topKm);
        }
      }
      if (cover <= 0) continue;
      out[i] = Math.round(cover * 255);
      out[i + 1] = Math.round((top / MAX_TOP_KM) * 255);
    }
  }
  return out;
}

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** The Sun at time `ms`: { sinDec, cosDec, lon (degrees, where it's overhead) }. */
function sunAt(ms) {
  const d = new Date(ms);
  const day = (ms - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
  const dec = (-23.44 * Math.PI / 180) * Math.cos((2 * Math.PI * (day + 10)) / 365);
  return { sinDec: Math.sin(dec), cosDec: Math.cos(dec), lon: (12 - (d.getUTCHours() + d.getUTCMinutes() / 60)) * 15 };
}
/** The sine of the Sun's height over the horizon at (lat, lon) (degrees). */
const sunHeight = (sun, lat, lon) => {
  const p = lat * (Math.PI / 180);
  return Math.sin(p) * sun.sinDec + Math.cos(p) * sun.cosDec * Math.cos((lon - sun.lon) * (Math.PI / 180));
};
/** Visible brightness (0 to 1) as if the Sun were high: dim near sunset, brightened. */
const visNormal = (v, sinSun) => Math.min(1, v / (0.4 + 0.6 * smooth(0, 0.5, sinSun)));

/**
 * `src` (w × h) box-blurred, radius `r`, `passes` times (twice: near a
 * Gaussian), into a new array; NaN left out (where all of a box is NaN, NaN).
 * `wrap`: east and west edges meet.
 */
function blur(src, w, h, r, passes, wrap) {
  let a = src;
  const idx = new Int32Array(Math.max(w, h) + 2 * r + 1); // (a line's indices, r past each end: clamped, or wrapped)
  const sum = new Float64Array(w);
  const count = new Int32Array(w);
  for (let pass = 0; pass < passes; pass++) {
    // across: each row, a running sum along it
    for (let j = -r; j < w + r + 1; j++) idx[j + r] = wrap ? ((j % w) + w) % w : Math.min(w - 1, Math.max(0, j));
    let out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const base = y * w;
      let s = 0;
      let c = 0;
      for (let j = 0; j <= 2 * r; j++) {
        const v = a[base + idx[j]];
        if (v === v) (s += v), c++; // (not NaN)
      }
      for (let x = 0; x < w; x++) {
        out[base + x] = c ? s / c : NaN;
        const gone = a[base + idx[x]];
        const come = a[base + idx[x + 2 * r + 1]];
        if (gone === gone) (s -= gone), c--;
        if (come === come) (s += come), c++;
      }
    }
    a = out;
    // down: every column at once, a row at a time (running sums per column: the memory's read in order)
    for (let j = -r; j < h + r + 1; j++) idx[j + r] = Math.min(h - 1, Math.max(0, j)) * w;
    out = new Float32Array(w * h);
    sum.fill(0);
    count.fill(0);
    for (let j = 0; j <= 2 * r; j++)
      for (let x = 0, row = idx[j]; x < w; x++) {
        const v = a[row + x];
        if (v === v) (sum[x] += v), count[x]++;
      }
    for (let y = 0; y < h; y++) {
      const base = y * w;
      const gone = idx[y];
      const come = idx[y + 2 * r + 1];
      for (let x = 0; x < w; x++) {
        out[base + x] = count[x] ? sum[x] / count[x] : NaN;
        const g = a[gone + x];
        const k = a[come + x];
        if (g === g) (sum[x] -= g), count[x]--;
        if (k === k) (sum[x] += k), count[x]++;
      }
    }
    a = out;
  }
  return a;
}

/**
 * The clouds' shading (see above) from `out` (the clouds, w × h) and `vis`
 * (or null), every `step` pixels: { shade (RGBA bytes), width, height }.
 * `geo`: { north, south, west, east (degrees), time (ms) }; `noVis`: A where there's no visible light.
 */
function cloudShading(out, vis, w, h, step, wrap, geo, noVis) {
  const sw = Math.floor(w / step);
  const sh = Math.floor(h / step);
  const H = new Float32Array(sw * sh);
  const V = new Float32Array(sw * sh).fill(NaN);
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < sw; x++) {
      let height = 0;
      let v = 0;
      let seen = 0;
      for (let dy = 0; dy < step; dy++)
        for (let dx = 0; dx < step; dx++) {
          const k = (y * step + dy) * w + x * step + dx;
          height += (out[k * 4] / 255) * (out[k * 4 + 1] / 255) * MAX_TOP_KM;
          if (vis && !Number.isNaN(vis[k])) (v += vis[k]), seen++;
        }
      H[y * sw + x] = height / (step * step);
      if (seen) V[y * sw + x] = v / seen;
    }
  const narrow = blur(H, sw, sh, 1, 2, wrap);
  const wide = blur(H, sw, sh, 5, 2, wrap);
  const visBlur = vis ? blur(V, sw, sh, 4, 1, wrap) : null;
  const sun = sunAt(geo.time);
  const kmY = ((geo.north - geo.south) / sh) * 111.32;
  const shade = new Uint8Array(sw * sh * 4);
  const enc = (s) => Math.round(128 + 127 * Math.min(1, Math.max(-1, s)));
  for (let y = 0; y < sh; y++) {
    const lat = geo.north - ((y + 0.5) / sh) * (geo.north - geo.south);
    const kmX = Math.max(1, ((geo.east - geo.west) / sw) * 111.32 * Math.cos(lat * (Math.PI / 180)));
    const up = Math.max(0, y - 1) * sw;
    const down = Math.min(sh - 1, y + 1) * sw;
    for (let x = 0; x < sw; x++) {
      const k = y * sw + x;
      const left = wrap ? (x + sw - 1) % sw : Math.max(0, x - 1);
      const right = wrap ? (x + 1) % sw : Math.min(sw - 1, x + 1);
      const i = k * 4;
      shade[i] = enc(((narrow[y * sw + right] - narrow[y * sw + left]) / (2 * kmX)) * SLOPE_ENC);
      shade[i + 1] = enc(((narrow[up + x] - narrow[down + x]) / (2 * kmY)) * SLOPE_ENC);
      shade[i + 2] = Math.round(255 * Math.min(1, Math.max(0, (wide[k] - narrow[k]) / HOLLOW_KM)));
      if (!vis || Number.isNaN(V[k]) || Number.isNaN(visBlur[k])) {
        shade[i + 3] = noVis;
        continue;
      }
      const sinSun = sunHeight(sun, lat, geo.west + ((x + 0.5) / sw) * (geo.east - geo.west));
      const day = smooth(0.03, 0.2, sinSun);
      // (night: none; by day the detail, at least 1 so it's told from none)
      shade[i + 3] = day > 0 ? Math.max(1, enc((visNormal(V[k], sinSun) - visNormal(visBlur[k], sinSun)) * DETAIL_GAIN * day)) : noVis;
    }
  }
  return { shade, width: sw, height: sh };
}

/** A visible image's pixels as brightness, 0 to 1 (NaN where transparent); null if `image` is null or not w × h. */
function visibleOf(image, w, h) {
  if (!image || image.w !== w || image.h !== h) return null;
  const v = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) v[k] = image.px[k * 4 + 3] > 0 ? image.px[k * 4] / 255 : NaN;
  return v;
}

const GAP_PX = 8;
/** The world's image `v` (w × h, NaN where none) joined at the date line, in place: NOAA's mosaics have an empty column at either edge, a clear line down the clouds there. */
function closeGap(v, w, h) {
  if (!v) return;
  for (let row = 0; row < w * h; row += w) {
    let east = 0; // (how many are empty: at its right edge, and its left)
    while (east <= GAP_PX && Number.isNaN(v[row + w - 1 - east])) east++;
    let west = 0;
    while (west <= GAP_PX && Number.isNaN(v[row + west])) west++;
    const gap = east + west;
    if (!gap || gap > GAP_PX) continue; // (more: no satellite sees there)
    const a = v[row + w - 1 - east];
    const b = v[row + west];
    for (let i = 0; i < gap; i++) v[row + ((w - east + i) % w)] = a + ((b - a) * (i + 1)) / (gap + 1);
  }
}

async function clouds({ id, url, visUrl, time, elevationUrl: elevationTemplate }) {
  const elevationUrl = (z, x, y) => elevationTemplate.replace('{z}', z).replace('{x}', x).replace('{y}', y);
  // (the visible mosaic: by day, and only if it comes)
  const [{ px, w, h }, visImage] = await Promise.all([
    fetchPixels(url),
    visUrl
      ? fetchPixels(visUrl).catch((e) => {
          console.warn('[earth] visible clouds unavailable:', e?.message ?? e);
          return null;
        })
      : null,
  ]);
  const K = new Float32Array(w * h);
  for (let k = 0; k < w * h; k++) K[k] = px[k * 4 + 3] > 0 ? gmgsiKelvin(px[k * 4]) : NaN;
  const vis = visibleOf(visImage, w, h);
  closeGap(K, w, h);
  closeGap(vis, w, h);
  const geo = { north: 90, south: -90, west: -180, east: 180, time };
  const out = analyseTemperatures(K, w, h, Math.max(4, Math.round((BLOCK_DEG * w) / 360)), Math.max(4, Math.round((BLOCK_DEG * h) / 180)), true, vis, geo);
  const { shade, width: shadeWidth, height: shadeHeight } = cloudShading(out, vis, w, h, 2, true, geo, 128);
  const ground = await groundMap(elevationUrl);
  self.postMessage({ id, clouds: out, width: w, height: h, shade, shadeWidth, shadeHeight, ground: ground.slice(), groundWidth: GROUND_W }, [out.buffer, shade.buffer]);
}

// GIBS's infrared palette, colour to temperature (see irPalette.js), read once per palette
const palettes = new Map(); // url -> Promise<(r, g, b, out) => [warm, cold]>
function palette(url) {
  if (!palettes.has(url))
    palettes.set(
      url,
      fetch(url, { credentials: 'omit' })
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status} for the infrared palette`);
          return r.text();
        })
        .then((xml) => {
          const entries = parsePalette(xml);
          if (entries.length < 50) throw new Error('the infrared palette is unreadable');
          return paletteReader(entries);
        }),
    );
  return palettes.get(url);
}

/**
 * The clouds round the viewer in detail: `parts` ({ urls, x, y, w, h }: the
 * image's quarters (each's address, and others to fall back on), fetched at once, each at its place in the whole `width` ×
 * `height`), `colormap` (GIBS's palette) or `grey` ([a, b]: K = a + b × grey).
 * A grey that's either warm or cold in GIBS's palette is cold only with
 * colours of -55 °C or colder round it, as the coldest tops always have (a
 * cloud's edge, -20 °C or so, is next to warm grey ground).
 * → { id, clouds (RGBA bytes, as the world's), width, height }.
 */
const AROUND_PX = 3;
const COLD_NEIGHBOUR_K = 273.15 - 55; // (the colours round the coldest greys)
const anyOpaque = (px) => {
  for (let i = 3; i < px.length; i += 4) if (px[i] > 0) return true;
  return false;
};

/**
 * `K` (w × h) softened in place, NaN kept out of it: a binomial blur (1 4 6 4 1),
 * `passes` times each way. The services hand out their pixels enlarged as
 * hard squares (Himawari's are 4 to 5 km by Japan); softened, they're clouds.
 */
function soften(K, w, h, passes) {
  const taps = [1, 4, 6, 4, 1];
  const tmp = new Float32Array(w * h);
  for (let pass = 0; pass < passes; pass++)
    for (const [src, dst, along] of [
      [K, tmp, 1],
      [tmp, K, w],
    ]) {
      const n = along === 1 ? w : h;
      for (let k = 0; k < w * h; k++) {
        if (Number.isNaN(src[k])) {
          dst[k] = NaN;
          continue;
        }
        const at = along === 1 ? k % w : Math.floor(k / w);
        let sum = 0;
        let weight = 0;
        for (let t = -2; t <= 2; t++) {
          if (at + t < 0 || at + t >= n) continue;
          const v = src[k + t * along];
          if (Number.isNaN(v)) continue;
          sum += v * taps[t + 2];
          weight += taps[t + 2];
        }
        dst[k] = sum / weight;
      }
    }
}
async function cloudPatch({ id, parts, width, height, colormap, grey, blockX, blockY, box, time }) {
  const toKelvin = colormap ? await palette(colormap) : null;
  const K = new Float32Array(width * height).fill(NaN);
  // (the satellite's visible light, where it has some: its pieces' as they come, NaN where none)
  const hasVis = parts.some((part) => part.visUrls);
  const vis = hasVis ? new Float32Array(width * height).fill(NaN) : null;
  const both = [0, 0];
  const visParts = hasVis
    ? parts.map(async (part) => {
        let image = null;
        for (const url of part.visUrls ?? []) {
          if (cancelled.has(id)) return;
          image = await fetchPixels(url).catch(() => null);
          if (image && anyOpaque(image.px)) break;
        }
        if (!image || cancelled.has(id)) return;
        const pw = Math.min(image.w, part.w);
        const ph = Math.min(image.h, part.h);
        for (let y = 0; y < ph; y++)
          for (let x = 0; x < pw; x++) {
            const i = (y * image.w + x) * 4;
            if (image.px[i + 3] > 0) vis[(part.y + y) * width + part.x + x] = image.px[i] / 255;
          }
      })
    : [];
  await Promise.all([
    ...visParts,
    ...parts.map(async (part) => {
      // (now and then a piece comes back with nothing in it: its other addresses tried, before it's taken as past the satellite's view)
      let image = await fetchPixels(part.urls[0]);
      for (let k = 1; k < part.urls.length && !cancelled.has(id) && !anyOpaque(image.px); k++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        image = await fetchPixels(part.urls[k]);
      }
      const { px, w, h } = image;
      if (cancelled.has(id)) return;
      const pw = Math.min(w, part.w);
      const ph = Math.min(h, part.h);
      // (which pixels are surely very cold, for the greys that could be either)
      let coloured = null;
      if (toKelvin) {
        coloured = new Uint8Array(pw * ph);
        for (let y = 0; y < ph; y++)
          for (let x = 0; x < pw; x++) {
            const i = (y * w + x) * 4;
            if (px[i + 3] === 0) continue;
            toKelvin(px[i], px[i + 1], px[i + 2], both);
            coloured[y * pw + x] = Math.abs(both[0] - both[1]) < 3 && both[0] < COLD_NEIGHBOUR_K ? 1 : 0;
          }
      }
      const colourNear = (x, y) => {
        for (let yy = Math.max(0, y - AROUND_PX); yy <= Math.min(ph - 1, y + AROUND_PX); yy++)
          for (let xx = Math.max(0, x - AROUND_PX); xx <= Math.min(pw - 1, x + AROUND_PX); xx++) if (coloured[yy * pw + xx]) return true;
        return false;
      };
      for (let y = 0; y < ph; y++)
        for (let x = 0; x < pw; x++) {
          const i = (y * w + x) * 4;
          if (px[i + 3] === 0) continue;
          const r = px[i];
          let t;
          if (toKelvin) {
            toKelvin(r, px[i + 1], px[i + 2], both);
            t = Math.abs(both[0] - both[1]) < 3 || !colourNear(x, y) ? both[0] : both[1];
          } else t = r === 0 ? NaN : grey[0] + grey[1] * r; // (Meteosat's: 0 is no data)
          K[(part.y + y) * width + part.x + x] = t;
        }
    }),
  ]);
  if (cancelled.delete(id)) return;
  soften(K, width, height, 2);
  const [south, west, north, east] = box;
  const geo = { north, south, west, east, time };
  const out = analyseTemperatures(K, width, height, blockX, blockY, false, vis, geo);
  const { shade, width: shadeWidth, height: shadeHeight } = cloudShading(out, vis, width, height, 1, false, geo, 0);
  self.postMessage({ id, clouds: out, width, height, shade, shadeWidth, shadeHeight }, [out.buffer, shade.buffer]);
}

// The world's ground, coarsely, for the clouds (so their layers fade out
// where mountains rise into them): the highest ground in each cell of a
// GROUND_W × GROUND_W / 2 latitude / longitude grid, as bytes (0 to
// GROUND_MAX_M), from zoom GROUND_ZOOM's elevation tiles. Made once.
const GROUND_W = 1024;
const GROUND_ZOOM = 2;
const GROUND_MAX_M = 6000;
let groundPromise = null;

function groundMap(url) {
  groundPromise ??= (async () => {
    const n = 2 ** GROUND_ZOOM;
    const tiles = await Promise.all(
      Array.from({ length: n * n }, (_, k) => {
        const x = k % n;
        const y = Math.floor(k / n);
        const pixelM = (2 * Math.PI * 6378137 * Math.cos(tileLat(y + 0.5, GROUND_ZOOM))) / n / SIZE;
        return elevation(url(GROUND_ZOOM, x, y), pixelM).catch(() => null);
      }),
    );
    const gw = GROUND_W;
    const gh = GROUND_W / 2;
    const out = new Uint8Array(gw * gh);
    const world = n * SIZE; // Web Mercator pixels across
    const reach = 2; // (pixels round each sample: its cell's highest)
    for (let j = 0; j < gh; j++) {
      const lat = Math.PI / 2 - ((j + 0.5) / gh) * Math.PI;
      if (Math.abs(lat) > 1.48) continue;
      const my = ((1 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / Math.PI) / 2) * world;
      for (let i = 0; i < gw; i++) {
        const mx = ((i + 0.5) / gw) * world;
        let high = 0;
        for (let dy = -reach; dy <= reach; dy++)
          for (let dx = -reach; dx <= reach; dx++) {
            const px = (Math.floor(mx) + dx + world) % world;
            const py = Math.min(world - 1, Math.max(0, Math.floor(my) + dy));
            const tile = tiles[Math.floor(py / SIZE) * n + Math.floor(px / SIZE)];
            if (tile) high = Math.max(high, tile[(py % SIZE) * SIZE + (px % SIZE)]);
          }
        out[j * gw + i] = Math.round(Math.min(1, high / GROUND_MAX_M) * 255);
      }
    }
    return out;
  })();
  return groundPromise;
}

// Layers → Wind: NOAA's GFS from its bucket on AWS (see sources.js WIND). The
// latest run that's out, at the forecast hour nearest now; each field's
// bytes found in the run's .idx and read alone (a range). The horizontal
// wind (UGRD, VGRD) at each level, and in 3D the vertical (VVEL, in Pa/s,
// from the 1° file: it's noisy, and four times the size at 0.5°), made m/s
// by the air's standard density at that pressure (w = -ω / ρg), and
// spread to the finer grid; and the air's temperature (TMP: at the surface
// level, 2 m up), for the streaks' colour.
// → { id, ni, nj, levels, u, v, w (Float32Array, level after level, rows
// from the north, columns east from 0°), texture (Uint16Array halves:
// u, v, w, the temperature (°C) for each), valid (ms: the time it's for), run (its name) }.
const HOUR = 3600000;
const G = 9.80665;

/** The standard atmosphere at `hPa`: { heightM, density }. */
export function standardAir(hPa) {
  const p = hPa * 100;
  // (the troposphere: 6.5 K/km down to 11 km, then 216.65 K)
  let z = (288.15 / 0.0065) * (1 - (p / 101325) ** (1 / 5.25588));
  let T = 288.15 - 0.0065 * z;
  if (z > 11000) {
    T = 216.65;
    z = 11000 + (-Math.log(p / 22632.1) * 287.053 * T) / G;
  }
  return { heightM: z, density: p / (287.053 * T) };
}

const pad = (n, k) => String(n).padStart(k, '0');

/** The .idx's lines: [{ field ('UGRD:850 mb'), now (true: at the hour, not an average or sum over hours), start, end (exclusive; null: to the file's end) }]. */
function parseIdx(text) {
  const lines = text.trim().split('\n').map((l) => l.split(':'));
  return lines.map((l, i) => ({ field: `${l[3]}:${l[4]}`, now: !/ave|acc/.test(l[5] ?? ''), start: +l[1], end: i + 1 < lines.length ? +lines[i + 1][1] : null }));
}

/** The latest run with this hour out: { url (the GRIB file's, without .idx), idx, valid, run }. */
async function latestRun(bucket, res, wanted) {
  const now = Date.now();
  for (let back = 0; back < 6; back++) {
    const cycle = Math.floor(now / (6 * HOUR)) * 6 * HOUR - back * 6 * HOUR;
    const hours = Math.max(0, Math.round((now - cycle) / (3 * HOUR)) * 3);
    const d = new Date(cycle);
    const day = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1, 2)}${pad(d.getUTCDate(), 2)}`;
    const hh = pad(d.getUTCHours(), 2);
    const url = (r) => `${bucket}/gfs.${day}/${hh}/atmos/gfs.t${hh}z.pgrb2.${r}.f${pad(hours, 3)}`;
    const response = await fetch(`${url(res)}.idx`, { credentials: 'omit', cache: 'no-cache' });
    if (!response.ok) continue; // (not out yet)
    const idx = parseIdx(await response.text());
    if (!wanted.every((f) => idx.some((l) => l.field === f))) continue; // (still being written)
    return { url, idx, valid: cycle + hours * HOUR, run: `GFS ${day} ${hh}Z +${hours} h` };
  }
  throw new Error('no GFS run found in the last 36 hours');
}

/** The fields `fields` of GRIB file `url` (its `idx`), each decoded: Map field -> message. */
async function readFields(url, idx, fields) {
  const lines = fields.map((f) => {
    // (some fields come twice: at the hour, and averaged over the hours before: the first wanted)
    const line = idx.find((l) => l.field === f && l.now) ?? idx.find((l) => l.field === f);
    if (!line) throw new Error(`GFS has no ${f}`);
    return line;
  });
  const out = new Map();
  await Promise.all(
    lines.map(async (line) => {
      const response = await fetch(url, { credentials: 'omit', headers: { Range: `bytes=${line.start}-${line.end == null ? '' : line.end - 1}` } });
      if (!response.ok) throw new Error(`HTTP ${response.status} for GFS ${line.field}`);
      const [message] = decodeGrib2(await response.arrayBuffer());
      out.set(line.field, message);
    }),
  );
  return out;
}

/** `src` (ni × nj, a coarser grid of the same extent) spread bilinearly to `ni` × `nj`, into `dst` at `o`. */
function regrid(src, sni, snj, dst, o, ni, nj, scale) {
  for (let j = 0; j < nj; j++) {
    const fy = (j * (snj - 1)) / (nj - 1);
    const y0 = Math.min(snj - 2, Math.floor(fy));
    const ty = fy - y0;
    for (let i = 0; i < ni; i++) {
      const fx = (i * sni) / ni;
      const x0 = Math.floor(fx) % sni;
      const x1 = (x0 + 1) % sni;
      const tx = fx - Math.floor(fx);
      const a = src[y0 * sni + x0] * (1 - tx) + src[y0 * sni + x1] * tx;
      const b = src[(y0 + 1) * sni + x0] * (1 - tx) + src[(y0 + 1) * sni + x1] * tx;
      dst[o + j * ni + i] = (a * (1 - ty) + b * ty) * scale;
    }
  }
}

// float to half (IEEE 754 binary16), for the texture
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
function toHalf(v) {
  f32[0] = v;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  const e = ((x >>> 23) & 0xff) - 127 + 15;
  if (e <= 0) return sign;
  if (e >= 31) return sign | 0x7bff;
  return sign | (e << 10) | ((x >>> 13) & 0x3ff);
}

async function wind({ id, bucket, res, levels, vertical }) {
  const horizontal = levels.flatMap((l) => [`UGRD:${l.name}`, `VGRD:${l.name}`]);
  const temperature = (l) => `TMP:${l.hPa ? l.name : '2 m above ground'}`;
  const run = await latestRun(bucket, res, horizontal);
  const fieldsWanted = [...horizontal, ...levels.map(temperature)]; // (the temperatures not waited for when finding the run)
  const coarse = vertical && res !== '1p00';
  const omegaFields = vertical ? levels.filter((l) => l.hPa).map((l) => `VVEL:${l.name}`) : [];
  const [fields, omegas] = await Promise.all([
    readFields(run.url(res), run.idx, vertical && !coarse ? [...fieldsWanted, ...omegaFields] : fieldsWanted),
    coarse && omegaFields.length
      ? fetch(`${run.url('1p00')}.idx`, { credentials: 'omit' })
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status} for GFS's 1° index`);
            return r.text();
          })
          .then((text) => readFields(run.url('1p00'), parseIdx(text), omegaFields))
      : null,
  ]);
  if (cancelled.delete(id)) return;
  const first = fields.get(horizontal[0]);
  const { ni, nj } = first;
  const n = ni * nj;
  const t = new Float32Array(n * levels.length);
  levels.forEach((level, k) => t.set(fields.get(temperature(level)).values, k * n));
  const u = new Float32Array(n * levels.length);
  const v = new Float32Array(n * levels.length);
  const w = new Float32Array(n * levels.length);
  levels.forEach((level, k) => {
    u.set(fields.get(`UGRD:${level.name}`).values, k * n);
    v.set(fields.get(`VGRD:${level.name}`).values, k * n);
    if (!vertical || !level.hPa) return;
    const omega = (omegas ?? fields).get(`VVEL:${level.name}`);
    const scale = -1 / (standardAir(level.hPa).density * G);
    if (omega.ni === ni) for (let i = 0; i < n; i++) w[k * n + i] = omega.values[i] * scale;
    else regrid(omega.values, omega.ni, omega.nj, w, k * n, ni, nj, scale);
  });
  for (const a of [u, v, w]) for (let i = 0; i < a.length; i++) if (Number.isNaN(a[i])) a[i] = 0;
  const texture = new Uint16Array(n * levels.length * 4);
  for (let i = 0; i < n * levels.length; i++) {
    texture[i * 4] = toHalf(u[i]);
    texture[i * 4 + 1] = toHalf(v[i]);
    texture[i * 4 + 2] = toHalf(w[i]);
    texture[i * 4 + 3] = Number.isNaN(t[i]) ? 0 : toHalf(t[i] - 273.15);
  }
  self.postMessage({ id, ni, nj, levels: levels.length, u, v, w, texture, valid: run.valid, run: run.run }, [u.buffer, v.buffer, w.buffer, texture.buffer]);
}


// Layers → Precipitation: GFS's rate at the hour (PRATE, kg/m²/s: mm/s), whether
// it's snow (CSNOW, 0 or 1), and the ground's height in the model (HGT, m),
// from the same run as the wind. → { id, ni, nj, data (RGBA bytes, rows
// from the north, columns east from 0°): R the rate, log2(1 + mm/h) /
// log2(1 + RAIN_MAX_MMH); G snow; B the ground, 0 to 255 for 0 to
// RAIN_GROUND_KM), valid, run }.
const RAIN_MAX_MMH = 64;
const RAIN_GROUND_KM = 6;
async function rain({ id, bucket, res }) {
  const wanted = ['PRATE:surface', 'CSNOW:surface', 'HGT:surface'];
  const run = await latestRun(bucket, res, wanted);
  const fields = await readFields(run.url(res), run.idx, wanted);
  if (cancelled.delete(id)) return;
  const [rate, snow, ground] = wanted.map((f) => fields.get(f));
  const { ni, nj } = rate;
  const n = ni * nj;
  const data = new Uint8Array(n * 4);
  const top = Math.log2(1 + RAIN_MAX_MMH);
  for (let i = 0; i < n; i++) {
    const mmh = rate.values[i] * 3600;
    data[i * 4] = mmh > 0.02 ? Math.min(255, Math.round((Math.log2(1 + mmh) / top) * 255)) : 0; // (NaN: 0)
    data[i * 4 + 1] = snow.values[i] > 0.5 ? 255 : 0;
    data[i * 4 + 2] = Math.min(255, Math.max(0, Math.round((ground.values[i] / 1000 / RAIN_GROUND_KM) * 255))) || 0;
    data[i * 4 + 3] = 255;
  }
  self.postMessage({ id, ni, nj, data, valid: run.valid, run: run.run }, [data.buffer]);
}

/** A tile's buildings (see buildingsMesh.js), stood on the elevation tile at its zoom. */
async function buildings({ id, z, x, y, url, elevationUrl }) {
  const pixelM = (2 * Math.PI * 6378137 * Math.cos(tileLat(y + 0.5, z))) / 2 ** z / SIZE;
  const [blob, heights] = await Promise.all([fetchTile(url), elevationUrl ? elevation(elevationUrl, pixelM).catch(() => null) : null]);
  if (cancelled.delete(id)) return;
  const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  const groundAt = heights ? (u, v) => Math.max(0, sample(heights, u * SIZE - 0.5, v * SIZE - 0.5)) : () => 0;
  const mesh = bytes ? buildBuildings(bytes, z, x, y, groundAt) : null;
  if (cancelled.delete(id)) return;
  self.postMessage({ id, mesh }, mesh ? [mesh.positions.buffer, mesh.normals.buffer, mesh.uvs.buffer, mesh.index.buffer] : []);
}

/** A tile's markers (see placeLabels.js). */
async function labels({ id, z, x, y, url }) {
  const blob = await fetchTile(url);
  if (cancelled.delete(id)) return;
  const list = blob ? placeLabels(new Uint8Array(await blob.arrayBuffer()), z, x, y) : [];
  if (cancelled.delete(id)) return;
  self.postMessage({ id, labels: list });
}

self.onmessage = async ({ data }) => {
  if (data.type === 'labels') {
    labels(data).catch((e) => self.postMessage({ id: data.id, error: e?.message ?? String(e) }));
    return;
  }
  if (data.type === 'buildings') {
    buildings(data).catch((e) => self.postMessage({ id: data.id, error: e?.message ?? String(e) }));
    return;
  }
  if (data.type === 'clouds') {
    clouds(data).catch((e) => self.postMessage({ id: data.id, error: e?.message ?? String(e) }));
    return;
  }
  if (data.type === 'cloudPatch') {
    cloudPatch(data).catch((e) => (cancelled.delete(data.id), self.postMessage({ id: data.id, error: e?.message ?? String(e) })));
    return;
  }
  if (data.type === 'rain') {
    rain(data).catch((e) => (cancelled.delete(data.id), self.postMessage({ id: data.id, error: e?.message ?? String(e) })));
    return;
  }
  if (data.type === 'wind') {
    wind(data).catch((e) => (cancelled.delete(data.id), self.postMessage({ id: data.id, error: e?.message ?? String(e) })));
    return;
  }
  if (data.type === 'moonBuild') {
    moonBuild(data).then(
      (result) => result && self.postMessage(result, [result.positions.buffer, result.normals.buffer, result.heights.buffer]),
      (e) => (cancelled.delete(data.id), self.postMessage({ id: data.id, error: e?.message ?? String(e) })),
    );
    return;
  }
  if (data.type === 'cancel') {
    if (cancelled.size > 2000) cancelled.clear(); // (ids cancelled after they were done)
    cancelled.add(data.id);
    return;
  }
  try {
    const result = await build(data);
    if (!result) return;
    self.postMessage(result, [result.positions.buffer, result.heights.buffer]);
  } catch (e) {
    cancelled.delete(data.id);
    self.postMessage({ id: data.id, error: e?.message ?? String(e) });
  }
};
