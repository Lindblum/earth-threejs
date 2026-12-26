import * as THREE from 'three';
import { MERCATOR_MAX_LAT, WGS84_A, angleDiff, geodeticToEcef, mercatorX, mercatorY, surfaceNormal } from './geo.js';
import { BUILDINGS } from './sources.js';
import { EARTH_ORDER } from './earthDepth.js';
import { Storms } from './storms.js';
import { inApe, onApe } from './apeMode.js';
import { bendSprite, inWindow, isWide, overlay } from './wideView.js';

// Layers → Location Markers: the names of places (countries, cities, towns,
// villages…), peaks (with their heights) and waters on the ground, from
// OpenFreeMap's vector tiles (OpenMapTiles' schema: see placeLabels.js, in
// the tile worker). The tiles are taken at a zoom to suit your height over
// the ground (a tile about TILE_PER_HEIGHT times it across: high up, coarse
// tiles with only the countries and great cities; low down, fine ones down
// to villages and peaks), REACH tiles each way round the point beneath you.
// Until a tile loads, its loaded coarser tile's markers stand in.
//
// Every LAYOUT_EVERY frames the markers are laid out: those over the horizon
// or out of view left out, the rest most important first (countries, then
// states, cities, seas, towns, peaks by height, lakes, villages…), each kept
// only if it doesn't overlap one already kept, MAX_SHOWN at most. Each is a
// sprite the same size on screen however far (a dot and the name; a peak, a
// triangle, the name and its height; a water, its name in italics), drawn
// over the ground and clouds but under the hands and panels (EARTH_ORDER).
// A country's name has its flag on its left: the flag emoji, drawn with
// Twemoji's flags as a font (public/fonts: Windows draws no flag emoji of its
// own, only the two letters); until the font's in, none, and once it is, the
// countries' sprites are drawn again with it.

const MIN_ZOOM = 2;
const MAX_ZOOM = 14; // (OpenFreeMap's finest)
const CIRCUMFERENCE_M = 40075016.7;
const TILE_PER_HEIGHT = 12; // a tile about this many times your height over the ground across
const REACH = 2; // tiles each way round the one beneath you
const MAX_INFLIGHT = 4;
const KEEP_TILES = 150; // loaded tiles kept (least recently wanted dropped first)
const RETRY_S = 10;
const LAYOUT_EVERY = 6; // frames between layouts
const MAX_SHOWN = 80;
const MAKE_MS = 5; // names measured, and sprites made, for so long a frame at most
const SMALL_PX = [45, 130]; // the globe this wide on screen (its radius, px): its names gone, and all there
const GAP_PX = 4; // between markers' boxes, at least
const KEEP_SPRITES = 400; // sprites kept made (least recently shown dropped first)
const FLAG_FONT = 'Twemoji Country Flags';
let flagsReady = false;
/** The flag font, asked once: resolves when it's in (or false if it can't be had). */
let flagFontLoad = null;
const loadFlagFont = () =>
  (flagFontLoad ??= new FontFace(FLAG_FONT, `url(${import.meta.env.BASE_URL}fonts/TwemojiCountryFlags.woff2)`)
    .load()
    .then((face) => {
      document.fonts.add(face);
      return (flagsReady = true);
    })
    .catch((e) => {
      console.warn('[earth] flag font unavailable:', e?.message ?? e);
      return false;
    }));
/** A country's two letters as its flag emoji (two regional indicator letters). */
const flagEmoji = (iso) => String.fromCodePoint(...[...iso].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
const DPR = 2; // the labels' canvases, this many pixels to a screen pixel (sharp on high-density screens)

// importance: its class's place in this order first, then its rank
const ORDER = ['continent', 'country', 'state', 'province', 'ocean', 'city', 'sea', 'town', 'island', 'peak', 'volcano', 'lake', 'bay', 'strait', 'lagoon', 'village', 'suburb', 'quarter', 'hamlet', 'neighbourhood', 'isolated_dwelling'];
const importance = (l) => l.kind === 'storm' ? -1e6 + l.rank : (ORDER.includes(l.cls) ? ORDER.indexOf(l.cls) : ORDER.length) * 1000 + (l.capital === 2 ? -500 : 0) + (l.kind === 'peak' ? -Math.min(999, (l.ele ?? 0) / 10) : l.rank);

/** How a marker's drawn: its font (px), colour, dot or triangle, capitals. */
function styleOf(l) {
  if (l.kind === 'storm') return { font: '700 13px', color: l.ended ? '#c9b8c4' : '#ffc2d6', mark: 'storm', south: l.south };
  if (l.kind === 'water') return { font: `italic 500 ${['ocean', 'sea'].includes(l.cls) ? 14 : 12.5}px`, color: '#b9dcff', mark: null };
  if (l.kind === 'peak') return { font: '500 12px', color: '#f3e2c4', mark: 'peak' };
  if (['continent', 'country'].includes(l.cls)) return { font: '700 14px', color: '#ffffff', mark: null, caps: true };
  if (['state', 'province'].includes(l.cls)) return { font: '600 12px', color: '#e2e6ee', mark: null, caps: true };
  if (l.cls === 'city') return { font: `700 ${l.capital === 2 ? 15 : 14}px`, color: '#ffffff', mark: 'dot' };
  if (l.cls === 'town') return { font: '600 13px', color: '#f2f4f8', mark: 'dot' };
  return { font: '500 12px', color: '#e8ecf2', mark: 'dot' };
}

const FONT_FAMILY = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

const LABEL_SIZE = 1.15; // every label's size at Text Size 100%, a multiple of its style's px
let labelScale = LABEL_SIZE; // (× Accessibility → Text Size)
/** Every marker's size from now on, `k` its Text Size: those there already are drawn again as they're next laid out (outgrown). */
export const setLabelScale = (k) => (labelScale = k * LABEL_SIZE);
export const getLabelScale = () => labelScale;
/** Whether marker `m`'s sprite was drawn at another size than Text Size now asks for. */
export const outgrown = (m) => m.sprite && m.drawnAt !== labelScale;

let measuring = null; // (one canvas to measure on: a new one each time has the fonts looked up again)
const widths = new Map(); // a font and a text -> its width (px)
function widthOf(font, text) {
  const key = `${font}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    measuring ??= new OffscreenCanvas(1, 1).getContext('2d');
    if (measuring.font !== font) measuring.font = font;
    w = Math.ceil(measuring.measureText(text).width);
    if (widths.size > 6000) widths.clear();
    widths.set(key, w);
  }
  return w;
}

/** How marker `l` will be drawn, and how big: { style, text, font, ..., w, h, anchorX (screen px) }: enough to see whether there's room for it, before its sprite's made. */
export function measureMarker(l) {
  const style = l.style ?? styleOf(l);
  const text = (style.caps ? l.name.toUpperCase() : l.name) + (l.kind === 'peak' && l.ele ? `  ${Math.round(l.ele).toLocaleString('en')} m` : '');
  const font = `${style.font} ${FONT_FAMILY}`;
  const size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(style.font)[1]);
  const flag = l.iso && flagsReady ? flagEmoji(l.iso) : null;
  const flagFont = `${size}px '${FLAG_FONT}'`;
  const flagW = flag ? widthOf(flagFont, flag) + 5 : 0; // (the flag, and the space after it)
  const markW = (style.mark ? 12 : 0) + flagW; // (the dot or triangle, and the space after it)
  const pad = 3; // (room for the text's dark edge)
  const w0 = markW + widthOf(font, text) + 2 * pad;
  const h0 = Math.ceil(size * 1.4) + 2 * pad;
  const k = labelScale;
  return { style, text, font, flag, flagFont, flagW, markW, pad, w0, h0, k, w: w0 * k, h: h0 * k, anchorX: (style.mark ? pad + 4 : w0 / 2) * k };
}

/** A marker's sprite: its canvas drawn, the sprite's anchor on its dot (or its middle). { sprite, w, h (screen px) }. `l.style`: its own style (else by its kind: styleOf); `lit`: its text in this colour (labelAim.js). */
export function makeMarker(l, lit = null) {
  const { style, text, font, flag, flagFont, flagW, markW, pad, w0: w, h0: h, k } = measureMarker(l);
  const canvas = new OffscreenCanvas(Math.ceil(w * DPR * k), Math.ceil(h * DPR * k));
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / w, canvas.height / h);
  ctx.font = font;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const cy = h / 2;
  const mx = pad + 4; // the mark's middle
  if (style.mark === 'dot') {
    ctx.beginPath();
    ctx.arc(mx, cy, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
  } else if (style.mark === 'ring') {
    // (round what's there: a nebula, a cluster; 'gap' leaves only its room)
    for (const [width, colour] of [[3, 'rgba(0, 0, 0, 0.7)'], [1.4, style.color]]) {
      ctx.beginPath();
      ctx.arc(mx, cy, 3, 0, Math.PI * 2);
      ctx.lineWidth = width;
      ctx.strokeStyle = colour;
      ctx.stroke();
    }
  } else if (style.mark === 'storm') {
    // (the storm symbol: an eye and two arms, wound as storms there turn: anticlockwise north, clockwise south)
    ctx.save();
    ctx.translate(mx, cy);
    if (!style.south) ctx.scale(-1, 1);
    ctx.lineCap = 'round';
    for (const [width, colour] of [[3.5, 'rgba(0, 0, 0, 0.75)'], [1.8, style.color]]) {
      ctx.lineWidth = width;
      ctx.strokeStyle = colour;
      ctx.beginPath();
      ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
      ctx.stroke();
      for (const s of [1, -1]) {
        ctx.beginPath();
        ctx.moveTo(2.2 * s, 0);
        ctx.quadraticCurveTo(2.4 * s, -5.4 * s, -3.2 * s, -5.4 * s);
        ctx.stroke();
      }
    }
    ctx.restore();
  } else if (style.mark === 'peak') {
    ctx.beginPath();
    ctx.moveTo(mx, cy - 4.5);
    ctx.lineTo(mx + 4.5, cy + 3.5);
    ctx.lineTo(mx - 4.5, cy + 3.5);
    ctx.closePath();
    ctx.fillStyle = style.color;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.fill();
    ctx.stroke();
  }
  if (flag) {
    ctx.font = flagFont;
    ctx.fillText(flag, pad + markW - flagW, cy);
    ctx.font = font;
  }
  const tx = pad + markW;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
  ctx.lineWidth = 3;
  ctx.strokeText(text, tx, cy);
  ctx.fillStyle = lit ?? style.color;
  ctx.fillText(text, tx, cy);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false });
  const sprite = new THREE.Sprite(material);
  // (anchored on its mark; a name without one, on its middle)
  sprite.center.set(style.mark ? mx / w : 0.5, 0.5);
  sprite.renderOrder = EARTH_ORDER.clear - 1; // (after the ground and clouds, before the depth's cleared for hands and panels)
  sprite.raycast = () => {};
  sprite.frustumCulled = false; // (laid out in view; a bent view sees past the camera's own: wideView.js)
  material.onBeforeCompile = bendSprite;
  return { sprite, w: w * k, h: h * k, anchorX: (style.mark ? mx : w / 2) * k, drawnAt: k, drawn: l };
}

const _eye = new THREE.Vector3();
const _ahead = new THREE.Vector3();
const _side = new THREE.Vector3();
const _hit = new THREE.Vector3();
/**
 * The one of markers `shown` world ray `ray` is on, or null: as last drawn in `group` for `camera`, `perPx` rad a pixel,
 * the view `height` px high; `at(m)`: its place, in the group's frame.
 */
export function markerUnder(shown, ray, { group, camera, perPx, height, at }) {
  if (!camera) return null;
  const within = (m, x, y) => x > -GAP_PX && x < m.w + GAP_PX && Math.abs(y) < m.h / 2 + GAP_PX;
  if (isWide()) {
    // (a bent view: on the screen, where they're laid out)
    if (!inWindow(_world.copy(ray.origin).addScaledVector(ray.direction, 1e5), camera, _ndc)) return null;
    const px = (_ndc.x * height * camera.aspect) / 2;
    const py = (_ndc.y * height) / 2;
    return shown.find((m) => m.sprite && inWindow(_world.copy(at(m)).applyMatrix4(group.matrixWorld), camera, _ndc) && within(m, px - (_ndc.x * height * camera.aspect) / 2 + m.anchorX, py - (_ndc.y * height) / 2)) ?? null;
  }
  _eye.setFromMatrixPosition(camera.matrixWorld);
  _ahead.setFromMatrixColumn(camera.matrixWorld, 2).negate();
  const facing = ray.direction.dot(_ahead);
  if (facing < 0.1) return null;
  for (const m of shown) {
    if (!m.sprite) continue;
    // (where the ray meets the sheet it's drawn on, square to the view)
    _world.copy(at(m)).applyMatrix4(group.matrixWorld);
    const depth = _hit.copy(_world).sub(_eye).dot(_ahead);
    if (depth <= 0) continue;
    const t = _hit.copy(_world).sub(ray.origin).dot(_ahead) / facing;
    if (t <= 0) continue;
    _hit.copy(ray.origin).addScaledVector(ray.direction, t).sub(_world);
    const px = perPx * depth;
    if (within(m, _hit.dot(_side.setFromMatrixColumn(camera.matrixWorld, 0)) / px + m.anchorX, _hit.dot(_side.setFromMatrixColumn(camera.matrixWorld, 1)) / px)) return m;
  }
  return null;
}

// how wide a kind of place is, about (km): how near a click on its name flies
const WIDE_KM = { continent: 5000, ocean: 4000, country: 1200, sea: 1000, storm: 1200, state: 400, province: 250, city: 30, island: 40, bay: 30, strait: 30, lake: 25, peak: 12, volcano: 12, lagoon: 10, town: 8, suburb: 4, village: 3, quarter: 2 };
const PLACE_KM = 1.5; // (the rest)

const _p = [0, 0, 0];
const _world = new THREE.Vector3();
const _ndc = new THREE.Vector3();

const FADE_S = 0.35; // a marker's fade in or out, s

/**
 * Markers fading in and out rather than popping: each marker's `fade` (0–1) its sprite's opacity.
 * After a layout, `shift(before, shown)`: those no longer shown fade out (kept in the group till
 * gone), those new fade in. Each frame, `step(shown, size)`, `size(m)` setting a sprite's scale.
 */
export class MarkerFader {
  constructor(group) {
    this.group = group;
    this.fading = new Set(); // (fading out)
    this.last = performance.now();
    this.dim = 1; // (all of them fainter by this)
  }

  shift(before, shown) {
    const now = new Set(shown);
    for (const m of before) if (!now.has(m) && m.sprite) this.fading.add(m);
    for (const m of shown) {
      this.fading.delete(m);
      if (m.sprite.parent !== this.group) {
        m.fade = 0;
        m.sprite.material.opacity = 0;
        this.group.add(m.sprite);
      }
    }
  }

  step(shown, size) {
    const t = performance.now();
    const d = Math.min(0.1, (t - this.last) / 1000) / FADE_S; // (a long pause, at most a little fade)
    this.last = t;
    for (const m of shown) {
      m.fade = Math.min(1, (m.fade ?? 1) + d);
      m.sprite.material.opacity = m.fade * this.dim;
      size(m);
    }
    for (const m of this.fading) {
      m.fade = Math.max(0, (m.fade ?? 1) - d);
      if (!m.sprite || m.fade === 0) {
        if (m.sprite) this.group.remove(m.sprite);
        this.fading.delete(m);
        continue;
      }
      m.sprite.material.opacity = m.fade * this.dim;
      size(m);
    }
  }

  clear() {
    this.fading.clear();
  }
}

/** How much of a world's names show, its globe (`radius`, m) seen from `v` (Globe.update's viewer): all, till it's too small on screen for them. */
export const smallGlobe = (radius, v) => THREE.MathUtils.smoothstep(Math.asin(Math.min(1, radius / v.ecef.length())) * v.pixelsPerRadian, ...SMALL_PX);

export class Places {
  /** `ask(message)`: a job for the tile worker, { id, promise } (see Globe). `cancel(id)`. */
  constructor(ask, cancel) {
    this.ask = ask;
    this.cancel = cancel;
    this.group = new THREE.Group();
    overlay(this.group, 2);
    this.group.name = 'places';
    this.tiles = new Map(); // "z/x/y" -> { z, x, y, state: 'idle' | 'loading' | 'ready' | 'failed', labels, lastUsed, jobId, retryAt }
    this.markers = new Map(); // a marker's key -> { sprite, w, h, anchorX, label, ecef (THREE.Vector3), heightKnown, lastShown }
    this.shown = [];
    this.fader = new MarkerFader(this.group);
    this.inflight = 0;
    this.frame = 0;
    this.sourcesKey = '';
    this.template = null;
    this.templateAsked = 0;
    // named storms (storms.js): laid out with the places, before them, as one more tile's labels
    this.stormTile = { z: 'storms', x: 0, y: 0, labels: [] };
    this.storms = new Storms(() => {
      this.stormTile.labels = this.storms.labels;
      this.stormTile.x++; // (laid out again)
    });
    this.offApe = onApe(() => {
      for (const m of this.markers.values()) if (m.sprite) this.freeSprite(m, true);
    });
    // the flag font in: the countries drawn again, with their flags
    loadFlagFont().then((ok) => {
      if (!ok || this.gone) return;
      for (const m of this.markers.values()) if (m.sprite && m.label.iso) this.freeSprite(m, true);
    });
  }

  /** The vector tiles' URL template, asked of OpenFreeMap's TileJSON once (again after a failure, now and then). */
  urlTemplate() {
    if (this.template || this.asking) return this.template;
    const now = performance.now() / 1000;
    if (now - this.templateAsked < RETRY_S) return null;
    this.templateAsked = now;
    this.asking = fetch(BUILDINGS.tilejson, { credentials: 'omit' })
      .then((r) => r.json())
      .then((json) => (this.template = json.tiles?.[0] ?? null))
      .catch(() => null)
      .finally(() => (this.asking = null));
    return null;
  }

  /**
   * Per frame, after the Globe's own: `v` the viewer (Globe.update's), `camera`, `viewport`
   * ({ width, height }, px), `heightAt(lat, lon)` (the ground's height, m, or null).
   */
  update(v, camera, viewport, heightAt) {
    this.frame++;
    const ground = heightAt(v.lat, v.lon) ?? 0;
    const above = Math.max(1, v.h - ground);
    const z = THREE.MathUtils.clamp(Math.round(Math.log2(CIRCUMFERENCE_M / (above * TILE_PER_HEIGHT))), MIN_ZOOM, MAX_ZOOM);
    const lat = THREE.MathUtils.clamp(v.lat, -MERCATOR_MAX_LAT, MERCATOR_MAX_LAT);
    const n = 2 ** z;
    const cx = Math.floor(mercatorX(angleDiff(v.lon, 0)) * n);
    const cy = Math.floor(mercatorY(lat) * n);
    // the tiles wanted, and what stands in for each: it, or its nearest loaded coarser tile
    const sources = new Set();
    const template = this.urlTemplate();
    const seen = new Set();
    for (let dy = -REACH; dy <= REACH; dy++) {
      const ty = cy + dy;
      if (ty < 0 || ty >= n) continue;
      for (let dx = -REACH; dx <= REACH; dx++) {
        const tx = (((cx + dx) % n) + n) % n;
        const key = `${z}/${tx}/${ty}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const tile = this.tileAt(z, tx, ty);
        if (tile.state === 'failed' && performance.now() / 1000 >= tile.retryAt) tile.state = 'idle';
        if (tile.state === 'idle' && template && this.inflight < MAX_INFLIGHT) this.load(tile, template);
        if (tile.state === 'ready') sources.add(tile);
        else
          for (let k = 1; z - k >= MIN_ZOOM; k++) {
            const parent = this.tiles.get(`${z - k}/${tx >> k}/${ty >> k}`);
            if (parent?.state === 'ready') {
              parent.lastUsed = this.frame;
              sources.add(parent);
              break;
            }
          }
      }
    }
    if (this.stormTile.labels.length) sources.add(this.stormTile);
    const sourcesKey = [...sources].map((t) => `${t.z}/${t.x}/${t.y}`).join(' ');
    if (sourcesKey !== this.sourcesKey || this.frame % LAYOUT_EVERY === 0) {
      this.sourcesKey = sourcesKey;
      this.layout(sources, v, camera, viewport, heightAt);
    }
    // the size on screen kept, whatever the Earth's scale: px over px per radian (the sprite's size at a distance of 1), undone of the Earth's scale
    const scale = this.group.matrixWorld.getMaxScaleOnAxis() || 1;
    this.fader.dim = smallGlobe(WGS84_A, v);
    this.seen = { group: this.group, camera, perPx: 1 / v.pixelsPerRadian, height: viewport.height, at: (m) => m.ecef };
    this.fader.step(this.shown, (m) => m.sprite.scale.set(m.w / v.pixelsPerRadian / scale, m.h / v.pixelsPerRadian / scale, 1));
    if (this.frame % 60 === 0) this.housekeep();
  }

  /** The place whose name world ray `ray` is on: { lat, lon (rad), km, marker }, or null. */
  at(ray) {
    const m = this.seen && this.fader.dim > 0.3 ? markerUnder(this.shown, ray, this.seen) : null;
    return m && { lat: m.label.lat, lon: m.label.lon, km: WIDE_KM[m.label.kind === 'storm' ? 'storm' : m.label.cls] ?? PLACE_KM, marker: m };
  }

  tileAt(z, x, y) {
    const key = `${z}/${x}/${y}`;
    let tile = this.tiles.get(key);
    if (!tile) this.tiles.set(key, (tile = { z, x, y, state: 'idle', labels: null, lastUsed: this.frame }));
    tile.lastUsed = this.frame;
    return tile;
  }

  load(tile, template) {
    tile.state = 'loading';
    this.inflight++;
    const { id, promise } = this.ask({ type: 'labels', z: tile.z, x: tile.x, y: tile.y, url: template.replace('{z}', tile.z).replace('{x}', tile.x).replace('{y}', tile.y) });
    tile.jobId = id;
    promise.then(
      ({ labels }) => {
        this.inflight--;
        if (tile.jobId !== id) return;
        tile.jobId = null;
        tile.labels = labels;
        tile.state = 'ready';
        this.loadsDone = (this.loadsDone ?? 0) + 1; // (Performance's progress bar)
      },
      (e) => {
        this.inflight--;
        if (tile.jobId !== id) return;
        tile.jobId = null;
        if (e?.name === 'AbortError') return void (tile.state = 'idle');
        console.warn(`[earth] markers ${tile.z}/${tile.x}/${tile.y} failed:`, e?.message ?? e);
        tile.state = 'failed';
        tile.retryAt = performance.now() / 1000 + RETRY_S;
      },
    );
  }

  /** The markers to show: in view, over the horizon left out, most important first, none overlapping. */
  layout(sources, v, camera, viewport, heightAt) {
    const candidates = [];
    const keys = new Set();
    this.group.updateMatrixWorld();
    camera.updateMatrixWorld();
    for (const tile of sources)
      for (const label of tile.labels) {
        // (the same place from a coarser and a finer tile: once)
        const key = `${label.name}|${Math.round(label.lat * 2000)}|${Math.round(label.lon * 2000)}`;
        if (keys.has(key)) continue;
        keys.add(key);
        let m = this.markers.get(key);
        if (!m) this.markers.set(key, (m = { key, label, sprite: null, ecef: new THREE.Vector3(), heightKnown: false, lastShown: 0 }));
        if (!m.heightKnown) {
          // (stood on the ground there, once it's loaded; a peak at its own height)
          const h = label.ele ?? heightAt(label.lat, label.lon);
          m.heightKnown = h != null;
          m.ecef.fromArray(geodeticToEcef(label.lat, label.lon, h ?? 0, _p));
        }
        // over the horizon: none of it to see
        const up = surfaceNormal(label.lat, label.lon);
        const facing = (v.ecef.x - m.ecef.x) * up[0] + (v.ecef.y - m.ecef.y) * up[1] + (v.ecef.z - m.ecef.z) * up[2];
        if (facing < 0) continue;
        // where on screen (px from the top left)
        _world.copy(m.ecef).applyMatrix4(this.group.matrixWorld);
        if (!inWindow(_world, camera, _ndc)) continue;
        m.sx = ((_ndc.x + 1) / 2) * viewport.width;
        m.sy = ((1 - _ndc.y) / 2) * viewport.height;
        m.priority = importance(label);
        candidates.push(m);
      }
    candidates.sort((a, b) => a.priority - b.priority);
    const boxes = [];
    const shown = [];
    const began = performance.now();
    for (const m of candidates) {
      if (shown.length >= MAX_SHOWN) break;
      if (outgrown(m)) this.freeSprite(m);
      // (a new name takes a while to measure, in some scripts: only so many a frame, the rest the next)
      if (!m.sprite && m.measuredAt !== labelScale && performance.now() - began > MAKE_MS) {
        this.sourcesKey = '';
        continue;
      }
      const { w, h, anchorX } = m.sprite ? m : measureMarker(inApe(m.label));
      m.measuredAt = labelScale;
      const box = { x0: m.sx - anchorX - GAP_PX, y0: m.sy - h / 2 - GAP_PX, x1: m.sx - anchorX + w + GAP_PX, y1: m.sy + h / 2 + GAP_PX };
      if (boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue;
      boxes.push(box);
      if (!m.sprite) {
        // (no more than so many at once, or the view stops a moment: its place kept, it's made the next frame)
        if (performance.now() - began > MAKE_MS) {
          this.sourcesKey = '';
          continue;
        }
        Object.assign(m, makeMarker(inApe(m.label)));
      }
      shown.push(m);
    }
    for (const m of shown) {
      m.lastShown = this.frame;
      m.sprite.position.copy(m.ecef);
    }
    this.fader.shift(this.shown, shown); // (gone ones fade out, new ones in)
    this.shown = shown;
  }

  /** Tiles past KEEP_TILES (least recently wanted first) and sprites past KEEP_SPRITES (least recently shown first) let go. */
  housekeep() {
    const tiles = [...this.tiles.values()].filter((t) => t.state !== 'loading').sort((a, b) => a.lastUsed - b.lastUsed);
    for (const tile of tiles.slice(0, Math.max(0, tiles.length - KEEP_TILES))) this.tiles.delete(`${tile.z}/${tile.x}/${tile.y}`);
    for (const tile of this.tiles.values()) if (tile.state === 'loading' && this.frame - tile.lastUsed > 120) this.dropLoad(tile);
    const made = [...this.markers.values()].filter((m) => m.sprite && !this.shown.includes(m) && !this.fader.fading.has(m)).sort((a, b) => a.lastShown - b.lastShown);
    for (const m of made.slice(0, Math.max(0, made.length - KEEP_SPRITES))) this.freeSprite(m);
    // (markers of tiles let go, and not shown: forgotten)
    if (this.markers.size > KEEP_SPRITES * 4) for (const m of [...this.markers.values()]) if (!m.sprite) this.markers.delete(m.key);
  }

  dropLoad(tile) {
    if (tile.jobId) this.cancel(tile.jobId);
    tile.jobId = null;
    tile.state = 'idle';
  }

  /** `redraw`: made again at once, where it was (shown, it stays shown). */
  freeSprite(m, redraw = false) {
    const shown = m.sprite.parent === this.group;
    this.group.remove(m.sprite);
    m.sprite.material.map.dispose();
    m.sprite.material.dispose();
    m.sprite = null;
    if (!redraw) return;
    Object.assign(m, makeMarker(inApe(m.label)));
    m.sprite.position.copy(m.ecef);
    if (shown) this.group.add(m.sprite);
  }

  /** Terrain switched: markers stood on the ground again, as it now is. */
  regroundAll() {
    for (const m of this.markers.values()) if (m.label.ele == null) m.heightKnown = false;
  }

  dispose() {
    this.gone = true;
    this.offApe();
    this.storms.dispose();
    for (const tile of this.tiles.values()) if (tile.jobId) this.cancel(tile.jobId);
    for (const m of this.markers.values()) if (m.sprite) this.freeSprite(m);
    this.markers.clear();
    this.tiles.clear();
  }
}
