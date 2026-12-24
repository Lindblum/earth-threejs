import * as THREE from 'three';
import { WORLD_TILES } from './sources.js';
import { BODIES } from './bodies.js';
import { fetchTile } from './tileCache.js';
import { solarPicture } from './solar.js';

// Each world's whole picture, small: the Moon's NASA SVS one (public/img/moon.jpg),
// the others' put together from their imagery's zoom-1 tiles (4 × 2 of 256 px,
// equirectangular: longitude -180° at the left, north at the top). For the plain
// sphere under a world's tiles (moonGlobe.js) and the world in the sky
// (SkyLayer.jsx): one texture each, made the first time it's asked for, drawn
// into as its tiles arrive.

const MOON_URL = `${import.meta.env.BASE_URL}img/moon.jpg`; // NASA SVS CGI Moon Kit (LRO), public domain
const ZOOM = 1;
const made = new Map(); // id -> THREE.Texture

const HOLE = 2; // (as dark as this, or darker, is no data where a map has others under it)
const HOLE_EDGE = 2; // px
const PAINT_PLAIN = 160; // (a `paint` map's value that changes nothing: as scripts/make-pluto-tiles.py's)
const tints = new Map(); // tint (sources.js) -> its colours, by brightness (256 × rgb)
function tintColours(tint) {
  let colours = tints.get(tint);
  if (!colours) {
    colours = new Uint8ClampedArray(256 * 3);
    const stops = tint.map(([at, hex]) => [at, [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))]);
    for (let v = 0, s = 0; v < 256; v++) {
      while (s < stops.length - 2 && v > stops[s + 1][0]) s++;
      const [[a, p], [b, q]] = [stops[s], stops[s + 1]];
      for (let c = 0; c < 3; c++) colours[v * 3 + c] = p[c] + ((q[c] - p[c]) * (v - a)) / (b - a);
    }
    tints.set(tint, colours);
  }
  return colours;
}

/** The holes in a tile's pixels `d` (clear, or as dark as `dark`), a 1 for each pixel in one, or within HOLE_EDGE of one (blended with its black); null if none. */
function holesIn(d, w, h, dark = HOLE) {
  let holes = new Uint8Array(w * h);
  let any = false;
  for (let i = 0; i < holes.length; i++) if (d[i * 4 + 3] < 255 || Math.max(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) <= dark) any = Boolean((holes[i] = 1));
  if (!any) return null;
  for (let pass = 0; pass < HOLE_EDGE; pass++) {
    const wider = holes.slice();
    for (let i = 0; i < holes.length; i++) {
      if (!holes[i]) continue;
      const x = i % w;
      if (x) wider[i - 1] = 1;
      if (x < w - 1) wider[i + 1] = 1;
      if (i >= w) wider[i - w] = 1;
      if (i < holes.length - w) wider[i + w] = 1;
    }
    holes = wider;
  }
  return holes;
}

/** A canvas of `w` × `h` to work a tile's pixels in. */
const workCanvas = (w, h) => new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });

/** Draws the part of world map `map` that tile (z, x, y) covers over all of `ctx`: from the tile itself, or a coarser one's part, or (coarser than its `minZoom`) its finer ones, small. */
async function drawPart(ctx, map, z, x, y, signal) {
  const { width: w, height: h } = ctx.canvas;
  const uz = Math.min(Math.max(z, map.minZoom ?? 0), map.maxZoom);
  if (uz <= z) {
    const k = 2 ** (z - uz);
    const bitmap = await mapTile(map, uz, Math.floor(x / k), Math.floor(y / k), signal);
    if (!bitmap) return;
    ctx.drawImage(bitmap, ((x % k) * bitmap.width) / k, ((y % k) * bitmap.height) / k, bitmap.width / k, bitmap.height / k, 0, 0, w, h);
    return void bitmap.close?.();
  }
  const n = 2 ** (uz - z);
  await Promise.all(
    Array.from({ length: n * n }, async (_, i) => {
      const [cx, cy] = [i % n, Math.floor(i / n)];
      const bitmap = await mapTile(map, uz, x * n + cx, y * n + cy, signal);
      if (!bitmap) return;
      ctx.drawImage(bitmap, (cx * w) / n, (cy * h) / n, w / n, h / n);
      bitmap.close?.();
    }),
  );
}

/**
 * World map `map`'s (sources.js) tile (z, x, y) as an ImageBitmap, null if there's none: fetched, and where the map
 * stops short of longitude 180 (`short`), its last good column drawn out to the edge; its holes filled from the maps
 * `under` it; and coloured (`tint`, or `paint`: a map whose red, green and blue over PAINT_PLAIN multiply its own). As far
 * in as its `coarse` map goes, that's used instead; and further in too, where its own tile can't be had.
 */
export async function mapTile(map, z, x, y, signal) {
  const { coarse, paint } = map;
  if (coarse && z <= coarse.maxZoom) return mapTile(coarse, z, x, y, signal);
  let blob = null;
  try {
    blob = await fetchTile(map.url(z, x, y), signal);
  } catch (e) {
    if (!coarse || signal?.aborted) throw e;
  }
  if (!blob) {
    if (!coarse) return null;
    const ctx = workCanvas(256, 256);
    await drawPart(ctx, coarse, z, x, y, signal);
    return createImageBitmap(ctx.canvas);
  }
  const bitmap = await createImageBitmap(blob);
  const { short, maxZoom, under, level, tint } = map;
  const west = x === 0 && short?.west;
  const east = x === 2 ** (z + 1) - 1 && short?.east;
  if (!west && !east && !under && !tint && !paint) return bitmap;
  const { width: w, height: h } = bitmap;
  const ctx = workCanvas(w, h);
  ctx.drawImage(bitmap, 0, 0);
  const columns = (px) => Math.ceil(px / 2 ** (maxZoom - z)) + 1; // (and one more: the picture's edge blurs into it)
  // (cleared first: the edge's own pixels may be clear ones)
  const drawOut = (from, to, n) => (ctx.clearRect(to, 0, n, h), ctx.drawImage(bitmap, from, 0, 1, h, to, 0, n, h));
  if (west) drawOut(columns(west), 0, columns(west));
  if (east) drawOut(w - 1 - columns(east), w - columns(east), columns(east));
  bitmap.close?.();
  if (under || tint || paint) {
    const image = ctx.getImageData(0, 0, w, h);
    const d = image.data;
    const holes = under && holesIn(d, w, h, map.clearHoles ? -1 : HOLE);
    if (holes) {
      const below = workCanvas(w, h);
      for (const lower of [...under].reverse())
        await drawPart(below, lower, z, x, y, signal).catch((e) => {
          if (signal?.aborted) throw e; // (else: without it)
        });
      const b = below.getImageData(0, 0, w, h).data;
      for (let i = 0; i < d.length; i += 4) {
        if (!holes[i >> 2]) continue;
        if (!b[i + 3]) holes[i >> 2] = 0; // (none beneath either: as it is)
        else for (let c = 0; c < 4; c++) d[i + c] = b[i + c];
      }
    }
    if (level)
      for (let i = 0; i < d.length; i += 4) if (!holes?.[i >> 2] && d[i + 3]) for (let c = 0; c < 3; c++) d[i + c] = d[i + c] * level[0] + level[1];
    if (paint) {
      const painted = workCanvas(w, h);
      await drawPart(painted, paint, z, x, y, signal).catch((e) => {
        if (signal?.aborted) throw e; // (else: without it)
      });
      const p = painted.getImageData(0, 0, w, h).data;
      for (let i = 0; i < d.length; i += 4) if (!holes?.[i >> 2] && p[i + 3]) for (let c = 0; c < 3; c++) d[i + c] = (d[i + c] * p[i + c]) / PAINT_PLAIN; // (the maps under it have their own colours)
    }
    if (tint) {
      const colours = tintColours(tint);
      for (let i = 0; i < d.length; i += 4) {
        const v = d[i] * 3;
        d[i] = colours[v];
        d[i + 1] = colours[v + 1];
        d[i + 2] = colours[v + 2];
      }
    }
    ctx.putImageData(image, 0, 0);
  }
  return createImageBitmap(ctx.canvas);
}

/** `id`'s picture (a texture, filled in as it loads; null for a world with no imagery). */
export function worldPicture(id) {
  if (id === 'sun') return solarPicture();
  if (made.has(id)) return made.get(id);
  let texture = null;
  if (id === 'moon') {
    texture = new THREE.TextureLoader().load(MOON_URL);
  } else if (WORLD_TILES[id]) {
    const { pictureZoom = ZOOM } = WORLD_TILES[id]; // (finer for the giants: big in their moons' skies)
    const across = 2 ** (pictureZoom + 1);
    const down = 2 ** pictureZoom;
    const canvas = document.createElement('canvas');
    canvas.width = across * 256;
    canvas.height = down * 256;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = BODIES[id]?.color ?? '#5a5650'; // (its colour till its tiles come)
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    texture = new THREE.CanvasTexture(canvas);
    const { maxZoom } = WORLD_TILES[id].imagery; // (its usual map, whichever's chosen for its ground)
    const z = Math.min(pictureZoom, maxZoom);
    const k = 2 ** (pictureZoom - z); // (each tile this many across, at a coarser zoom)
    for (let y = 0; y < 2 ** z; y++)
      for (let x = 0; x < 2 ** (z + 1); x++)
        mapTile(WORLD_TILES[id].imagery, z, x, y)
          .then((bitmap) => {
            if (!bitmap) return;
            ctx.drawImage(bitmap, x * 256 * k, y * 256 * k, 256 * k, 256 * k);
            bitmap.close?.();
            texture.needsUpdate = true;
          })
          .catch((e) => console.warn(`[earth] ${id}'s picture: a tile failed:`, e?.message ?? e));
  }
  if (texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
  }
  made.set(id, texture);
  return texture;
}
