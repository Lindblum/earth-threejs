import * as THREE from 'three';
import { MOON } from './bodies.js';
import { MarkerFader, makeMarker } from './places.js';

// Map → Location Markers, at the Moon: the IAU's names of its features (the
// Gazetteer of Planetary Nomenclature, kept by USGS: public/data/moon-names.json,
// all 9,087, made from its download once, as the site can't be read from the
// page), loaded the first time they're wanted.
//
// A feature's name is a candidate while the feature looks big enough from
// where you are: its diameter over its distance at least MIN_ANGLE (high up,
// the maria and the great craters; low down, small craters and the lettered
// ones beside them). Landing sites count as LANDING_KM across, so they're
// named from further out. Every LAYOUT_EVERY frames the candidates in view
// are laid out as the Earth's markers are (places.js): the biggest first, each
// kept only if it doesn't overlap one already kept, MAX_SHOWN at most; the
// same sprites, the same size on screen however far, styled by kind.

const URL = `${import.meta.env.BASE_URL}data/moon-names.json`;

let names = null;
/** The IAU's Moon names (public/data/moon-names.json): a promise of [[name, lat, lon (degrees east), km, code]], fetched once. */
export function moonNames() {
  names ??= fetch(URL)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((json) => json.features)
    .catch((e) => {
      names = null; // (asked again next time)
      throw e;
    });
  return names;
}

const KINDS = { AA: 'crater', SF: 'crater', ME: 'mare', OC: 'ocean', LC: 'lake', SI: 'bay', PA: 'marsh', MO: 'mountain', RI: 'rille', DO: 'ridge', CA: 'crater chain', VA: 'valley', RU: 'scarp', PR: 'cape', PL: 'plain', AL: 'albedo feature', ST: 'landing site', LF: 'Apollo-named feature' };
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); // (accents and case ignored: "tsiolkovskiy", "Tsiolkovskiy")

/**
 * Location → Search on the Moon: the names matching `query`, at most `limit`, the whole name
 * first, then names starting with it, then a word starting with it, then any part; the biggest
 * first within each. [{ name ("Tycho, crater, Moon"), lat, lon (degrees), km, body: 'moon' }].
 */
export async function searchMoon(query, limit = 6) {
  const q = fold(query.trim());
  if (!q) return [];
  const found = [];
  if (/^(the )?moon$/.test(q)) found.push({ rank: -1, name: 'The Moon', lat: 0, lon: 0, km: 3474, code: '' }); // (its near side's middle)
  for (const [name, lat, lon, km, code] of await moonNames()) {
    const n = fold(name);
    const rank = n === q ? 0 : n.startsWith(q) ? 1 : n.includes(` ${q}`) ? 2 : n.includes(q) ? 3 : -1;
    if (rank >= 0) found.push({ rank, name, lat, lon, km, code });
  }
  found.sort((a, b) => a.rank - b.rank || b.km - a.km);
  return found.slice(0, limit).map((f) => ({ name: f.code ? `${f.name}, ${KINDS[f.code] ?? 'feature'}, Moon` : f.name, lat: f.lat, lon: f.lon, km: f.km, body: 'moon' }));
}
const MIN_ANGLE = 0.035; // rad: a feature named once its diameter over its distance is this much
const LANDING_KM = 400; // landing sites (Statio …) count as this wide
const LETTERED_SHARE = 0.6; // lettered craters ("Copernicus A") count as this share of their size (the named ones first)
const LAYOUT_EVERY = 6;
const MAX_SHOWN = 80;
const GAP_PX = 4;
const KEEP_SPRITES = 400;

const SEA = new Set(['ME', 'OC', 'LC', 'SI', 'PA', 'PL']);
const LINE = new Set(['RI', 'DO', 'CA', 'VA', 'RU', 'PR', 'AL']);

/** How a feature's marker's drawn, by its kind (code) and size (km): makeMarker's style. */
function styleOf(code, km) {
  if (code === 'OC' || code === 'ME') return { font: 'italic 600 14px', color: '#dfe6f5', mark: null, caps: true };
  if (SEA.has(code)) return { font: 'italic 500 12.5px', color: '#dfe6f5', mark: null };
  if (code === 'ST') return { font: '700 13px', color: '#ffd27a', mark: 'dot' };
  if (code === 'LF') return { font: '500 11.5px', color: '#ffe2a8', mark: 'dot' };
  if (code === 'MO') return { font: '500 12px', color: '#f3e2c4', mark: 'peak' };
  if (LINE.has(code)) return { font: 'italic 500 11.5px', color: '#d8d2c4', mark: null };
  if (code === 'SF') return { font: '500 11px', color: '#c8ccd4', mark: 'dot' };
  return { font: km >= 100 ? '700 13px' : '600 12px', color: '#ffffff', mark: 'dot' }; // (craters)
}

const _p = [0, 0, 0];
const _world = new THREE.Vector3();
const _ndc = new THREE.Vector3();

export class MoonPlaces {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'moonPlaces';
    this.features = null; // { name, lat, lon (rad), km, code, size (m: counted, for choosing), ecef (THREE.Vector3), heightKnown, sprite, … }
    this.shown = [];
    this.fader = new MarkerFader(this.group);
    this.frame = 0;
    this.load();
  }

  load() {
    moonNames()
      .then((features) => {
        if (this.gone) return;
        this.features = features.map(([name, lat, lon, km, code]) => {
          const size = (code === 'ST' ? Math.max(km, LANDING_KM) : code === 'SF' ? km * LETTERED_SHARE : km) * 1000;
          const f = { name, lat: lat * THREE.MathUtils.DEG2RAD, lon: lon * THREE.MathUtils.DEG2RAD, km, code, size, ecef: new THREE.Vector3(), heightKnown: false, sprite: null, lastShown: 0 };
          f.ecef.fromArray(MOON.toCartesian(f.lat, f.lon, 0, _p));
          return f;
        });
        this.features.sort((a, b) => (b.code === 'ST') - (a.code === 'ST') || b.size - a.size); // (landing sites first, then the biggest)
      })
      .catch((e) => console.warn('[earth] Moon names unavailable:', e?.message ?? e));
  }

  /**
   * Per frame, at the Moon: `v` the viewer (MoonGlobe.update's: ecef in the Moon's frame,
   * pixelsPerRadian), `camera`, `viewport` ({ width, height }, px), `heightAt(lat, lon)` (m, or null).
   */
  update(v, camera, viewport, heightAt) {
    this.frame++;
    if (!this.features) return;
    if (this.frame % LAYOUT_EVERY === 1) this.layout(v, camera, viewport, heightAt);
    const scale = this.group.matrixWorld.getMaxScaleOnAxis() || 1;
    this.fader.step(this.shown, (m) => m.sprite.scale.set(m.w / v.pixelsPerRadian / scale, m.h / v.pixelsPerRadian / scale, 1));
    if (this.frame % 60 === 0) this.housekeep();
  }

  layout(v, camera, viewport, heightAt) {
    this.group.updateMatrixWorld();
    camera.updateMatrixWorld();
    const r = v.ecef.length();
    const boxes = [];
    const shown = [];
    // (already biggest first: the first that fit are kept)
    for (const f of this.features) {
      if (shown.length >= MAX_SHOWN) break;
      // big enough from here? (its distance at least the height over the plain sphere)
      const d = v.ecef.distanceTo(f.ecef);
      if (f.size < MIN_ANGLE * Math.max(d, r - MOON.radius)) continue;
      // over the horizon: none of it to see
      if (v.ecef.dot(f.ecef) < MOON.radius * MOON.radius) continue;
      if (!f.heightKnown) {
        const h = heightAt(f.lat, f.lon);
        f.heightKnown = h != null;
        f.ecef.fromArray(MOON.toCartesian(f.lat, f.lon, h ?? 0, _p));
      }
      _world.copy(f.ecef).applyMatrix4(this.group.matrixWorld);
      _ndc.copy(_world).applyMatrix4(camera.matrixWorldInverse);
      if (_ndc.z > 0) continue; // (behind)
      _ndc.copy(_world).project(camera);
      if (Math.abs(_ndc.x) > 1.05 || Math.abs(_ndc.y) > 1.05) continue;
      const sx = ((_ndc.x + 1) / 2) * viewport.width;
      const sy = ((1 - _ndc.y) / 2) * viewport.height;
      if (!f.sprite) Object.assign(f, makeMarker({ name: f.name, style: styleOf(f.code, f.km) }));
      const box = { x0: sx - f.anchorX - GAP_PX, y0: sy - f.h / 2 - GAP_PX, x1: sx - f.anchorX + f.w + GAP_PX, y1: sy + f.h / 2 + GAP_PX };
      if (boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue;
      boxes.push(box);
      shown.push(f);
    }
    for (const f of shown) {
      f.lastShown = this.frame;
      f.sprite.position.copy(f.ecef);
    }
    this.fader.shift(this.shown, shown); // (gone ones fade out, new ones in)
    this.shown = shown;
  }

  /** Sprites past KEEP_SPRITES (least recently shown first) let go. */
  housekeep() {
    const made = this.features.filter((f) => f.sprite && f.sprite.parent !== this.group).sort((a, b) => a.lastShown - b.lastShown);
    for (const f of made.slice(0, Math.max(0, made.length - KEEP_SPRITES))) this.freeSprite(f);
  }

  freeSprite(f) {
    this.group.remove(f.sprite);
    f.sprite.material.map.dispose();
    f.sprite.material.dispose();
    f.sprite = null;
  }

  /** Terrain switched: the names stood on the ground again, as it now is. */
  reground() {
    for (const f of this.features ?? []) f.heightKnown = false;
  }

  dispose() {
    this.gone = true;
    for (const f of this.features ?? []) if (f.sprite) this.freeSprite(f);
    this.shown = [];
    this.fader.clear();
  }
}
