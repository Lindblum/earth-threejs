import * as THREE from 'three';
import { BODIES, SKY, WORLDS } from './bodies.js';
import { cosmicPlaces, lightYears } from './cosmicNames.js';
import { nearGalaxies } from './galaxyCloud.js';
import { quasarPlaces } from './quasars.js';
import { distanceFor, skyNamesToSearch } from './skyMarkers.js';
import { MarkerFader, makeMarker, markerUnder, measureMarker, outgrown, smallGlobe } from './places.js';
import { inWindow, overlay } from './wideView.js';

// Layers → Location Markers, at the Moon or another world (bodies.js): the IAU's
// names of its features (the Gazetteer of Planetary Nomenclature, kept by
// USGS: public/data/<world>-names.json, the Moon's 9,087 and the others' from
// 20 (Phobos) to 2,055 (Mars), made from its downloads once, as the site
// can't be read from the page), loaded the first time they're wanted.
//
// A feature's name is a candidate while the feature looks big enough from
// where you are: its diameter over its distance at least MIN_ANGLE (high up,
// the maria and the great craters; low down, small craters and the lettered
// ones beside them). Landing sites count as LANDING_KM across, so they're
// named from further out. Every LAYOUT_EVERY frames the candidates in view
// are laid out as the Earth's markers are (places.js): the biggest first, each
// kept only if it doesn't overlap one already kept, MAX_SHOWN at most; the
// same sprites, the same size on screen however far, styled by kind.

const names = new Map(); // world id -> Promise
/** The IAU's names on world `id` (public/data/<id>-names.json): a promise of [[name, lat, lon (degrees east), km, code]], fetched once. */
export function worldNames(id) {
  if (id === 'sky') return skyNamesToSearch();
  if (!names.has(id))
    names.set(
      id,
      fetch(`${import.meta.env.BASE_URL}data/${id}-names.json`)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((json) => json.features)
        .catch((e) => {
          names.delete(id); // (asked again next time)
          throw e;
        }),
    );
  return names.get(id);
}

// (the Gazetteer's descriptor terms, as a search result names them)
const KINDS = {
  interstellar: 'interstellar object', constellation: 'constellation', star: 'star', nebula: 'nebula', remnant: 'supernova remnant', dark: 'dark nebula', planetary: 'planetary nebula', cluster: 'star cluster', globular: 'globular cluster', galaxy: 'galaxy', galaxies: 'group of galaxies', other: 'catalogue entry', object: 'group of stars',
  gcluster: 'galaxies', super: null, wall: 'galaxies', void: null, // (null: its name says it)
  quasar: null,
  attractor: 'where the galaxies round us are drawn',
  AA: 'crater', SF: 'crater', ME: 'mare', OC: 'ocean', LC: 'lake', SI: 'bay', PA: 'marsh', MO: 'mountain', RI: 'rille', DO: 'ridge', CA: 'crater chain', VA: 'valley', RU: 'scarp', PR: 'cape', PL: 'plain', AL: 'albedo feature', ST: 'landing site', LF: 'Apollo-named feature',
  CR: 'corona', PE: 'patera', TH: 'tholus', CM: 'chasma', FL: 'lava flow', SU: 'grooves', LI: 'linea', TE: 'tessera', MN: 'mesa', PM: 'plateau', RE: 'region', FA: 'bright spot', CH: 'chaos', CO: 'hill', CB: 'hollow', TA: 'highland', ER: 'eruptive centre', SC: 'scarp', LA: 'landslide', FR: 'pancake dome', UN: 'dunes', LB: 'labyrinth', MA: 'dark spot', LN: 'tongue', SE: 'sinuous ridge', FE: 'cycloid ridge', LG: 'ringed feature', VS: 'lowland', FO: 'trough',
};
/** What's out among the Milky Way Stars and beyond (Layers → Galaxies), as the names' rows, each with its `star` (flight.js StarFlight's) last: the cosmic web's names, the galaxies, then the quasars, `km` putting them after the Sky's own. */
async function farNames() {
  const [far, near, quasars] = await Promise.all([cosmicPlaces(), nearGalaxies(), quasarPlaces().catch(() => ({ named: [] }))]);
  const row = (g, code, km) => [g.name, 0, 0, km, code, 0, g.others, `${lightYears(g.ly.length())} away`, Object.assign(g.ly.clone(), { view: g.view ?? g.ly.view, whole: g.ly.whole, quasar: g.ly.quasar })];
  return [...far.filter((g) => g.kind !== 'hidden').map((g) => row(g, g.kind === 'cluster' ? 'gcluster' : g.kind, 3)), ...near.map((g) => row(g, 'galaxy', 0.001 * -g.mag)), ...quasars.named.map((g) => row(g, 'quasar', g.kind === 'quasar' ? 2 : 0.01))];
}
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); // (accents and case ignored: "tsiolkovskiy", "Tsiolkovskiy")

/**
 * Location → Search off the Earth: the worlds (bodies.js WORLDS, not the Earth: its places are
 * Nominatim's) and the names on them matching `query`, at most `limit`: a world's own name first,
 * then the whole name, then names starting with it, then a word starting with it, then any part;
 * within each, those on world `home` first, then the biggest. [{ name ("Tycho, crater, Moon"), lat,
 * lon (degrees), km, body (its id), whole (a world's own name), star (out among the galaxies: flight.js StarFlight's) }]. With
 * `out` (you're out there), those before the Sky's. A world whose names won't load is left out.
 */
export async function searchWorlds(query, limit = 6, home = 'moon', out = false) {
  const q = fold(query.trim()).replace(/^(?:messier|m)\s*(\d+)$/, 'm$1').replace(/^ngc\s*0*(?=\d)/, 'ngc '); // ("M 6", "Messier 6": "M6"; "NGC6405": "NGC 6405")
  if (!q) return [];
  const found = [];
  if (q === 'sol') found.push({ rank: -1, name: 'The Sun', lat: 0, lon: 0, km: 1e9, code: '', body: 'sun' });
  const others = [...WORLDS.filter((w) => w.id !== 'earth'), SKY]; // (the Sky's: the stars, constellations, nebulae…)
  for (const w of others) if (fold(w.name) === q || fold(`the ${w.name}`) === q) found.push({ rank: -1, name: `The ${w.name}`.replace(/^The (?!Moon|Sun)/, ''), lat: 0, lon: 0, km: (2 * w.radius) / 1000, code: '', body: w.id });
  const named = others.filter((w) => !w.giant); // (the giants' clouds have no names)
  const lists = await Promise.allSettled([...named.map((w) => worldNames(w.id)), farNames()]);
  lists.forEach((list, i) => {
    if (list.status !== 'fulfilled') return;
    const body = named[i]?.id ?? 'sky';
    for (const [name, lat, lon, km, code, size, also, note, star] of list.value) {
      const n = fold(name);
      const [first, second] = n.split(/ \(|\)$/); // ("Butterfly Cluster (M6)": either name is a whole one)
      let rank = n === q || first === q || second === q ? 0 : n.startsWith(q) || second?.startsWith(q) ? 1 : n.includes(` ${q}`) ? 2 : n.includes(q) ? 3 : 4;
      let as = ''; // (the other name it's found by: "NGC 6405")
      for (const o of also ?? []) {
        const f = fold(o);
        const r = f === q ? 0 : f.startsWith(q) ? 1 : f.includes(` ${q}`) ? 2 : 4;
        if (r < rank) [rank, as] = [r, n.includes(f) ? '' : `, ${o}`];
      }
      if (rank < 4) found.push({ rank, note, star, name: code === 'interstellar' ? name : name + as, lat, lon, km, code, body, distance: body === 'sky' ? (code === 'constellation' ? 0.45 : distanceFor(size, km)) : undefined });
    }
  });
  found.sort((a, b) => a.rank - b.rank || (b.body === home) - (a.body === home) || (out && Boolean(b.star) - Boolean(a.star)) || b.km - a.km);
  return found.slice(0, limit).map((f) => ({ name: f.code ? [f.name, KINDS[f.code] === undefined ? 'feature' : KINDS[f.code], f.note ?? BODIES[f.body].name].filter(Boolean).join(', ') : f.name, lat: f.lat, lon: f.lon, km: f.km, body: f.body, distance: f.distance, star: f.star, whole: f.rank < 0, first: f.body === 'sun' || (f.code === 'interstellar' && f.rank === 0) }));
}
const MIN_ANGLE = 0.035; // rad: a feature named once its diameter over its distance is this much
const LANDING_KM = 400; // landing sites (Statio …) count as this wide
const LANDED_KM = 10; // ...but flown to as near as something this wide
const LETTERED_SHARE = 0.6; // lettered craters ("Copernicus A") count as this share of their size (the named ones first)
const LAYOUT_EVERY = 6;
const MAX_SHOWN = 80;
const GAP_PX = 4;
const KEEP_SPRITES = 400;

const SEA = new Set(['ME', 'OC', 'LC', 'SI', 'PA', 'PL', 'PM', 'RE', 'TE', 'CH']);
const LINE = new Set(['RI', 'DO', 'CA', 'VA', 'RU', 'PR', 'AL', 'CM', 'FO', 'LI', 'SU', 'SC', 'LB', 'FE', 'SE', 'FL', 'UN', 'LA', 'LN', 'FA', 'MA']);
const PEAK = new Set(['MO', 'TH', 'CO', 'MN', 'FR', 'ER']);

/** How a feature's marker's drawn, by its kind (code) and size (km): makeMarker's style. */
function styleOf(code, km) {
  if (code === 'OC' || code === 'ME' || code === 'TA' || code === 'VS') return { font: 'italic 600 14px', color: '#dfe6f5', mark: null, caps: true };
  if (SEA.has(code)) return { font: 'italic 500 12.5px', color: '#dfe6f5', mark: null };
  if (code === 'ST') return { font: '700 13px', color: '#ffd27a', mark: 'dot' };
  if (code === 'LF') return { font: '500 11.5px', color: '#ffe2a8', mark: 'dot' };
  if (PEAK.has(code)) return { font: '500 12px', color: '#f3e2c4', mark: 'peak' };
  if (LINE.has(code)) return { font: 'italic 500 11.5px', color: '#d8d2c4', mark: null };
  if (code === 'SF') return { font: '500 11px', color: '#c8ccd4', mark: 'dot' };
  return { font: km >= 100 ? '700 13px' : '600 12px', color: '#ffffff', mark: 'dot' }; // (craters)
}

/** Whether a ball of `radius` round the origin stands between `eye` and `at`. */
function hidden(eye, at, radius) {
  const way = _way.copy(at).sub(eye);
  const t = THREE.MathUtils.clamp(-eye.dot(way) / way.lengthSq(), 0, 1);
  return way.multiplyScalar(t).add(eye).length() < radius;
}

const _way = new THREE.Vector3();
const _p = [0, 0, 0];
const _world = new THREE.Vector3();
const _ndc = new THREE.Vector3();

export class MoonPlaces {
  /** `body`: the world whose names they are (bodies.js). */
  constructor(body) {
    this.body = body;
    this.group = new THREE.Group();
    overlay(this.group, 2);
    this.group.name = `${body.id}Places`;
    this.features = null; // { name, lat, lon (rad), km, code, size (m: counted, for choosing), ecef (THREE.Vector3), heightKnown, sprite, … }
    this.shown = [];
    this.fader = new MarkerFader(this.group);
    this.frame = 0;
    this.load();
  }

  load() {
    const MOON = this.body;
    worldNames(MOON.id)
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
      .catch((e) => console.warn(`[earth] ${MOON.name} names unavailable:`, e?.message ?? e));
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
    this.fader.dim = smallGlobe(this.body.radius, v);
    this.seen = { group: this.group, camera, perPx: 1 / v.pixelsPerRadian, height: viewport.height, at: (f) => f.ecef };
    this.fader.step(this.shown, (m) => m.sprite.scale.set(m.w / v.pixelsPerRadian / scale, m.h / v.pixelsPerRadian / scale, 1));
    if (this.frame % 60 === 0) this.housekeep();
  }

  /** The feature whose name world ray `ray` is on: { lat, lon (rad), km, marker }, or null. */
  at(ray) {
    const f = this.seen && this.fader.dim > 0.3 ? markerUnder(this.shown, ray, this.seen) : null;
    if (!f) return null;
    const geo = f.aloft ? this.body.toGeodetic(f.ecef.x, f.ecef.y, f.ecef.z) : f; // (a prominence: the ground beneath it)
    return { lat: geo.lat, lon: geo.lon, km: f.km || LANDED_KM, marker: f };
  }

  layout(v, camera, viewport, heightAt) {
    const MOON = this.body;
    this.group.updateMatrixWorld();
    camera.updateMatrixWorld();
    const r = v.ecef.length();
    const boxes = [];
    const shown = [];
    // (already biggest first: the first that fit are kept)
    for (const f of this.features) {
      if (shown.length >= MAX_SHOWN) break;
      if (f.other && shown.includes(f.other)) continue; // (its name's on its mark's other side)
      // big enough from here? (its distance at least the height over the plain sphere)
      const d = v.ecef.distanceTo(f.ecef);
      if (f.size < MIN_ANGLE * Math.max(d, r - MOON.radius)) continue;
      // over the horizon: none of it to see
      if (f.aloft ? hidden(v.ecef, f.ecef, MOON.radius) : v.ecef.dot(f.ecef) < MOON.radius * MOON.radius) continue;
      if (!f.heightKnown) {
        const h = heightAt(f.lat, f.lon);
        f.heightKnown = h != null;
        f.ecef.fromArray(MOON.toCartesian(f.lat, f.lon, h ?? 0, _p));
      }
      _world.copy(f.ecef).applyMatrix4(this.group.matrixWorld);
      if (!inWindow(_world, camera, _ndc)) continue;
      const sx = ((_ndc.x + 1) / 2) * viewport.width;
      const sy = ((1 - _ndc.y) / 2) * viewport.height;
      if (outgrown(f)) this.freeSprite(f);
      const label = f.sprite ? null : { name: f.name, style: f.style ?? styleOf(f.code, f.km) };
      const { w, h, anchorX } = label ? measureMarker(label) : f;
      const gap = f.close ? -h / 4 : GAP_PX; // (`close`: names may come as near, up and down, as they can and be read)
      const box = { x0: sx - anchorX - GAP_PX, y0: sy - h / 2 - gap, x1: sx - anchorX + w + GAP_PX, y1: sy + h / 2 + gap };
      if (!f.always && boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue;
      if (!f.always) boxes.push(box); // (a mark alone: names may come by it)
      if (label) Object.assign(f, makeMarker(label));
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
