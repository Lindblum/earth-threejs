import * as THREE from 'three';
import { skyAt } from './sky.js';

// The Sun as it is now, from NOAA's Space Weather Prediction Center (https://services.swpc.noaa.gov, US government
// work; any page may read it): pictures every four minutes from GOES's SUVI, in six kinds of extreme ultraviolet, and
// a map of what's what worked out from them; the visible Sun from NASA's SDO about every quarter hour; the numbered
// sunspot regions, the latest flare, the day's odds of more, and the solar wind.
//
// All of it's seen from the Earth's side: nothing shows the far side as it is now.

const SWPC = 'https://services.swpc.noaa.gov';
const DEG = Math.PI / 180;
export const SUN_RADIUS = 695.7e6; // m
const ARCSEC = DEG / 3600;

// The older pictures' colours (sunWorker.js): [lo, hi, colours], log10 of the light at the ramp's ends, and its colours from one to the
// other: read off NOAA's own finished pictures, against the exposures they were made from.
const RAMPS = {
  304: [-1.23, 2.11, '2200002c00003700004100004c00005800006300006e00007900008500008f00009b0000a50000b00300bc1200c62000d33100df4000ea4f00f45c00ff6900ff7700ff8400ff931fffa03affaf5affbc75ffcc95ffdbb4ffe8cffff5ebffffff'],
  171: [-1.55, 1.74, '0000000a07001710002218002e20003928004631005239005f42006b4a00765200835b008f63009b6b00a67300b27b00bd8300c98b00d49300e29c00eda400f9ac00ffb400ffbd00ffc51bffcd3affd55affde7dffe69cffeebcfff7dbfffffaffffffffffff'],
  195: [-0.85, 1.45, '000000320a00491501581f03672a0674350b7f40108a4b1693551c9b5f23a46a2cac7535b37f3fbb8a4ac29557c99f63d0aa71d6b47fdcbf8fe2c99ee7d3aeeddec1f3e8d3f8f3e7'],
  284: [-1.52, 1.69, '000216000e3b02184e04225d072c690b367510407f154a891c5593235f9b2b69a33474ab3e7eb34888ba5493c1619ec86da7ce7ab1d489bbda98c5e0a9d0e6badaebcbe4f1e0eff6f3f9fbffffffffffffffffffffffffffffffffffffffffff'],
  131: [-2.10, 0.21, '000000000202001111001f1f002c2c003838004444004f4f005c5c006868007575008080008d8d00999900a6a605b2b216bfbf25caca36d7d745e3e356f0f066fcfc78ffff'],
  '094': [-1.57, 1.84, '000000001a0600280e023317043d200646290a4f330e583d1360471967501f6f5a2777642e7e6d3685763f8d7f4794884f9c9257a49b5faba467b2ad6fbab677c2c07fc9c987d0d28fd8dc97e0e59fe7eea7eef7aff6ffb7feffbfffff'],
};
const ARCHIVE = { 304: 'He303', 171: 'Fe171', 195: 'Fe195', 284: 'Fe284', 131: 'Fe131', '094': 'Fe093' }; // (their names in it)
const suvi = (band) => ({ archive: { band: ARCHIVE[band], ramp: RAMPS[band] }, feed: `suvi-primary-${band}`, px: 1280, focal: 1 / (2.5 * ARCSEC), height: 1.015, corona: true, credit: 'The Sun: NOAA GOES SUVI, via NOAA SWPC; its last 30 days, NOAA Open Data' });
/** The Sun's maps (sources.js WORLD_TILES.sun): `feed`, its pictures' list; `px` across; `focal`, px a radian (the visible one's measured from its disc); `height`, where it's seen, in Sun's radii (the corona's over the surface: measured from how its features turn); `corona`: it shows what's round the Sun; `tint`, `gain`: a grey one coloured, and brightened; `even`: see measure; `archive`: its older pictures (sunWorker.js). */
export const SOLAR_MAPS = {
  default: { label: 'Prominences (304 Å)', about: 'extreme ultraviolet of helium at about 50,000 °C: prominences standing off the edge, filaments (the same, seen from above) dark across the face', ...suvi('304'), color: '#ff6a1c' },
  loops: { label: 'Plasma Loops (171 Å)', about: 'extreme ultraviolet of iron at about 600,000 °C: plasma strung along the magnetic field in loops and plumes', ...suvi('171'), color: '#c99a18' },
  corona: { label: 'Corona (195 Å)', about: 'extreme ultraviolet of iron at about 1.5 million °C: the corona, bright over sunspots, and dark in its holes, where the fast solar wind leaves', ...suvi('195'), color: '#a9702c' },
  active: { label: 'Active Regions (284 Å)', about: 'extreme ultraviolet of iron at about 2 million °C: the hot corona over the active regions', ...suvi('284'), color: '#5d8fc4' },
  flares: { label: 'Flares (131 Å)', about: 'extreme ultraviolet of iron at about 10 million °C, in flares (and of cooler, 400,000 °C, elsewhere)', ...suvi('131'), color: '#138a86' },
  hottest: { label: 'Hottest Plasma (94 Å)', about: 'extreme ultraviolet of iron at about 6 million °C: flares, and the cores of active regions', ...suvi('094'), color: '#1f7a4c' },
  visible: { label: 'Sunspots (Visible)', about: "the visible surface, at about 5,500 °C, with its sunspots (NASA's SDO, warmed in colour)", feed: 'sdo-hmii', px: 512, focal: 50595, height: 1, corona: false, tint: '#ffd9a0', gain: 3, even: { floor: 0.0005, most: 25 }, color: '#e8b46a', credit: 'The Sun: NASA SDO/HMI, via NOAA SWPC' },
};
/** Layers → Time-Lapse at the Sun: `hours` back, a picture every `every` hours, played over `film` s. Each `every` goes into the next, so
 * the lengths share their pictures. `days`: from the archive, but for the last day (a map without one hasn't these). */
export const SOLAR_MOTIONS = {
  off: { label: 'Off' },
  hours: { label: 'Last 3 Hours', hours: 3, every: 1 / 6, film: 8 },
  half: { label: 'Last 12 Hours', hours: 12, every: 1 / 2, film: 10 },
  day: { label: 'Last 24 Hours', hours: 24, every: 1, film: 10 },
  days3: { label: 'Last 3 Days', hours: 72, every: 2, film: 12, days: 3 },
  week: { label: 'Last 7 Days', hours: 168, every: 4, film: 15, days: 7 },
  fortnight: { label: 'Last 14 Days', hours: 336, every: 4, film: 20, days: 14 },
  month: { label: 'Last 30 Days', hours: 720, every: 8, film: 24, days: 30 },
};
/** What `motion` plays of `map`: null for Off; the last day, of a map with no archive. */
export const motionOf = (motion, map) => {
  const m = SOLAR_MOTIONS[motion];
  return !m?.hours ? null : m.days && !map.archive ? SOLAR_MOTIONS.day : m;
};

/** Layers → Solar Features' kinds, as SUVI's map colours them (`from`), and which channel of our mask each goes in (`into`). */
export const SOLAR_FEATURES = [
  { name: 'Prominence', from: [230, 159, 0], into: 0 },
  { name: 'Filament', from: [213, 94, 0], into: 0 },
  { name: 'Flare', from: [204, 121, 167], into: 3 },
  { name: 'Coronal hole', from: [0, 158, 115], into: 2 },
  { name: 'Active region', from: [240, 228, 66], into: 1 },
];
/** The pictures each kind's drawn from, the ones that show it best: cool gas, loops, holes, flares. */
const FEATURE_LIGHT = { cool: SOLAR_MAPS.default, loops: SOLAR_MAPS.loops, holes: SOLAR_MAPS.corona, flares: SOLAR_MAPS.flares };
const FEATURE_MAP = { feed: 'suvi-primary-map', px: 1280, focal: 1 / (2.5 * ARCSEC), height: 1.015 };

const getJson = async (path, signal) => {
  const r = await fetch(`${SWPC}${path}`, { signal, cache: 'no-cache' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};

/** When picture `url` was taken (ms): "…_s20261224T064400Z_…", or "…/20261224_062238_…". */
export function takenAt(url) {
  const m = /_s(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/.exec(url) ?? /\/(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)_/.exec(url);
  return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : null;
}

let _sky = null;
const _q = new THREE.Quaternion();
/** Where the Earth is from the Sun at `time` (ms): { to (unit, the Sun's own frame), right (west on the disc), up (its north), distance (Sun's radii) }. */
export function viewFromEarth(time) {
  _sky = _sky ? skyAt(time, _sky) : skyAt(time);
  const to = _sky.sunAt.clone().negate();
  const distance = to.length() / SUN_RADIUS;
  to.normalize().applyQuaternion(_q.copy(_sky.turns.sun).invert());
  const up = new THREE.Vector3(0, 0, 1).addScaledVector(to, -to.z).normalize();
  return { to, up, right: new THREE.Vector3().crossVectors(up, to), distance };
}

/** `map`'s pictures of the past day, the oldest first: [{ url, time }]. */
export async function pictures(map, signal) {
  const list = await getJson(`/products/animations/${map.feed}.json`, signal);
  return list.map(({ url }) => ({ url: `${SWPC}${url}`, time: takenAt(url) })).filter((p) => p.time);
}
/** Solar Features' pictures of the past day: { map, cool, loops, holes, flares }, each a list as `pictures`. */
export async function featureLists(signal) {
  const maps = { map: FEATURE_MAP, ...FEATURE_LIGHT };
  const lists = await Promise.all(Object.values(maps).map((m) => pictures(m, signal)));
  return Object.fromEntries(Object.keys(maps).map((k, i) => [k, lists[i]]));
}
export const nearestTo = (list, time) => list.reduce((best, p) => (Math.abs(p.time - time) < Math.abs(best.time - time) ? p : best));
/** The moments (ms) of Solar Features' own film over the last `hours`, up to `latest`: fewer than the pictures', each being five. */
export function featureTimes(latest, hours) {
  const step = (hours * 3600e3) / (COARSE ? 6 : 12);
  const last = Math.floor(latest / step);
  return Array.from({ length: COARSE ? 6 : 12 }, (_, i) => (last - i) * step).filter((t) => t > latest - hours * 3600e3 - step / 2);
}

const COARSE = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches; // (phones and headsets: fewer, smaller)
export const MOVIE_PX = COARSE ? 640 : 800;
/** The most pictures held at once. */
export const MOVIE_MOST = COARSE ? 70 : 180;
/** The moments (ms) `motion` (motionOf) wants pictures of, up to `latest`, in the order to get them: the oldest, then halving the gaps. */
export function movieTimes({ hours, every }, latest) {
  const step = every * (COARSE ? 2 : 1) * 3600e3;
  const last = Math.floor(latest / step);
  const n = Math.round((hours * 3600e3) / step);
  const out = [];
  const taken = new Set();
  for (let by = 2 ** Math.ceil(Math.log2(n)); by >= 1; by /= 2) for (let i = 0; i < n; i += by) if (!taken.has(i)) (taken.add(i), out.push((last - n + 1 + i) * step));
  return out;
}

/** The moments that show the whole Sun between them, and its corona from angles as evenly apart: spread over its last turn, on the 30 days' own. */
export function roundTimes(latest) {
  const step = SOLAR_MOTIONS.month.every * (COARSE ? 2 : 1) * 3600e3;
  return [1, 2, 3, 4, 5].map((i) => Math.floor((latest - (i * 27.2753 * 86400e3) / 5.5) / step) * step);
}

/** A picture as a bitmap, `small` for a time-lapse. */
export async function loadBitmap({ url }, small, signal) {
  const r = await fetch(url, { signal });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const blob = await r.blob();
  const whole = await createImageBitmap(blob);
  if (!small || whole.width <= MOVIE_PX) return whole;
  const bitmap = await createImageBitmap(whole, { resizeWidth: MOVIE_PX, resizeHeight: MOVIE_PX, resizeQuality: 'medium' });
  whole.close();
  return bitmap;
}

/**
 * SUVI's map of features at `at` (ms; none: the latest), from `lists` (featureLists): { mask (RGBA bytes, `px` square: where its kinds are, by SOLAR_FEATURES' `into`), light ({ cool, loops, holes, flares }: bitmaps, framed as it is), px, time, focal, height,
 * places: [{ name, x, y }] (the biggest prominences and flares: px from the disc's middle, over the Sun's radius in px, y up) }.
 */
export async function loadFeatures(lists, at = Infinity) {
  const film = at !== Infinity;
  const picture = film ? nearestTo(lists.map, at) : lists.map.at(-1);
  const [bitmap, ...lights] = await Promise.all([loadBitmap(picture, false), ...Object.keys(FEATURE_LIGHT).map((k) => loadBitmap(nearestTo(lists[k], picture.time), film || COARSE))]);
  const light = Object.fromEntries(Object.keys(FEATURE_LIGHT).map((k, i) => [k, lights[i]]));
  const size = FEATURE_MAP.px;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0); // (its left, square: the rest's its key)
  bitmap.close();
  const image = ctx.getImageData(0, 0, size, size);
  const d = image.data;
  const half = size / 2; // (the mask's side)
  const mask = new Uint8Array(half * half * 4);
  const discPx = FEATURE_MAP.focal / viewFromEarth(picture.time).distance;
  const PARTS = 36; // (round the disc: 10° each)
  const parts = Array.from({ length: PARTS }, () => ({ n: 0, x: 0, y: 0 }));
  const flare = { n: 0, x: 0, y: 0 };
  for (let i = 0; i < d.length; i += 4) {
    const px = (i / 4) % size;
    const py = Math.floor(i / 4 / size);
    const kind = py > size * 0.965 ? -1 : SOLAR_FEATURES.findIndex(({ from }) => Math.abs(d[i] - from[0]) + Math.abs(d[i + 1] - from[1]) + Math.abs(d[i + 2] - from[2]) < 24); // (its foot: its name and time)
    if (kind < 0) continue;
    mask[4 * ((py >> 1) * half + (px >> 1)) + SOLAR_FEATURES[kind].into] += 63; // (a quarter each)
    const x = (px + 0.5 - size / 2) / discPx;
    const y = -(py + 0.5 - size / 2) / discPx;
    const r = Math.hypot(x, y);
    const into = kind === 0 && r > 1.03 && r < 1.5 ? parts[Math.floor(((Math.atan2(y, x) / (2 * Math.PI) + 1) % 1) * PARTS)] : kind === 2 ? flare : null;
    if (into) (into.n++, (into.x += x), (into.y += y));
  }
  const places = [];
  // (the biggest first, none next to one already named)
  parts.map((p, i) => ({ ...p, i })).filter((p) => p.n > 150).sort((a, b) => b.n - a.n).forEach((p) => {
    if (places.length < 6 && !places.some((q) => Math.min(Math.abs(q.i - p.i), PARTS - Math.abs(q.i - p.i)) < 3)) places.push({ name: 'Prominence', i: p.i, x: p.x / p.n, y: p.y / p.n });
  });
  if (flare.n > 20) places.push({ name: 'Flare', i: -9, x: flare.x / flare.n, y: flare.y / flare.n });
  return { mask, light, px: half, time: picture.time, focal: FEATURE_MAP.focal / 2, height: FEATURE_MAP.height, places };
}

/** The numbered sunspot regions, from the last fortnight's reports: [{ name, lat, lon (degrees, Carrington), spots, area, here (on the Earth's side now), seen (its last day, ms) }]. */
export function regionsOf(reports) {
  const latest = new Map();
  for (const r of reports) if (r.carrington_longitude != null && !(latest.get(r.region)?.observed_date >= r.observed_date)) latest.set(r.region, r);
  const newest = Math.max(...[...latest.values()].map((r) => Date.parse(`${r.observed_date}T00:00:00Z`)));
  const regions = [];
  for (const r of latest.values()) {
    const seen = Date.parse(`${r.observed_date}T00:00:00Z`);
    const age = (newest - seen) / 86400e3;
    const west = -r.longitude; // (east of the middle's the positive way in the reports)
    const here = age <= 1 && west < 90;
    // (gone from the disc: round its west edge, or if well short of it, faded away)
    if (!here && (west < 70 || age > 14)) continue;
    regions.push({ name: `AR ${r.region}`, lat: r.latitude, lon: r.carrington_longitude, spots: r.number_spots ?? 0, area: r.area ?? 0, here, seen });
  }
  return regions;
}

const HALF_TURN = 13.6 * 86400e3;
/** Every region of the last 30 days, day by day, for a time-lapse: [{ name, spots (its most), days: [{ time (ms), lat, lon (degrees, Carrington) }], in order, from, to (ms: when it's marked) }]. */
export function regionDays(reports) {
  const all = new Map();
  for (const r of reports) {
    if (r.carrington_longitude == null) continue;
    if (!all.has(r.region)) all.set(r.region, { name: `AR ${r.region}`, spots: 0, days: [], from: 0, to: 0 });
    const region = all.get(r.region);
    region.spots = Math.max(region.spots, r.number_spots ?? 0);
    region.days.push({ time: Date.parse(`${r.observed_date}T00:00:00Z`) + 86400e3, lat: r.latitude, lon: r.carrington_longitude, east: r.longitude }); // (as it was at the day's end)
  }
  for (const region of all.values()) {
    region.days.sort((a, b) => a.time - b.time);
    // (come round the edge: it was behind before; and it goes on round the far side)
    const [first, last] = [region.days[0], region.days.at(-1)];
    region.from = first.time - (first.east > 50 ? HALF_TURN : 86400e3);
    region.to = last.time + 11.5 * 86400e3; // (short of the near side again: there it has a new number)
  }
  return [...all.values()];
}

/** What's known of the Sun now, for Location's well: { regions, days (regionDays), flare ({ class, at }), odds ({ M, X } %), wind (km/s) }, each null till it comes. */
export const solarNow = { picture: null, regions: null, days: null, flare: null, odds: null, wind: null };

/** Brings solarNow to date (each part on its own: one that fails is left as it was). */
export async function refreshReports(signal) {
  const parts = [
    getJson('/json/solar_regions.json', signal).then((d) => ((solarNow.regions = regionsOf(d)), (solarNow.days = regionDays(d)))),
    getJson('/json/goes/primary/xray-flares-latest.json', signal).then(([f]) => f?.max_class && (solarNow.flare = { class: f.max_class, at: Date.parse(f.max_time) })),
    getJson('/json/solar_probabilities.json', signal).then(([p]) => p && (solarNow.odds = { M: p.m_class_1_day, X: p.x_class_1_day })),
    getJson('/products/summary/solar-wind-speed.json', signal).then((d) => (solarNow.wind = [].concat(d)[0]?.proton_speed ?? null)),
  ];
  for (const r of await Promise.allSettled(parts)) if (r.status === 'rejected' && r.reason?.name !== 'AbortError') console.warn('[earth] a solar report unavailable:', r.reason?.message ?? r.reason);
}

const time = (ms) => `${new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })} ${new Date(ms).toISOString().slice(11, 16)} UTC`;
/** Location's rows at the Sun. */
export function solarRows() {
  const { picture, regions, flare, odds, wind } = solarNow;
  const here = regions?.filter((r) => r.here && r.spots);
  const n = here?.reduce((sum, r) => sum + r.spots, 0);
  const some = (count, one) => `${count} ${one}${count === 1 ? '' : 's'}`;
  return [
    ['Picture', picture ? time(picture) : 'Loading…'],
    ['Sunspots', here ? (here.length ? `${some(n, 'spot')} in ${some(here.length, 'region')}` : 'None now') : '–'],
    ['Latest Flare', flare ? `${flare.class}, ${time(flare.at)}` : '–'],
    ['Flare Odds', odds ? `Today: M ${odds.M}%, X ${odds.X}%` : '–'],
    ['Solar Wind', wind ? `${Math.round(wind)} km/s at the Earth` : '–'],
  ];
}

// The Sun has no night: its pictures' shading toward the edge (darker in visible light, brighter in ultraviolet) is only
// from being seen aslant. So each map's evened out, and the side not seen takes its average colour.
const SMALL = 400; // px: a picture shrunk, for these sums
export const LEVELS = 64;
const EVEN = { floor: 0.01, most: 4 }; // (so black's not divided by; and at most so many times brighter: the visible one, dark at its edge, its own)
/** How much of a picture shows where the Sun's surface faces the Earth by `z` (its cosine): from none to all, the average colour beneath. As sunGlobe.js's shader. */
export const SEEN = [0.03, 0.3];
const linear = Float32Array.from({ length: 256 }, (_, i) => new THREE.Color().setRGB(i / 255, 0, 0, THREE.SRGBColorSpace).r);
const middle = (list) => (list.length ? Float32Array.from(list).sort()[list.length >> 1] : null);

/** `bitmap` of `map`, seen as `view` (viewFromEarth), summed up: { pixels (SMALL square, RGBA), average ([r, g, b], linear, its tint in), even (Float32Array, LEVELS × RGBA: what to multiply it by, by how squarely the surface faces the Earth; and in A the haze round the Sun, its light by how far out, from the edge to HAZE_TO radii) }. */
export const HAZE_TO = 1.5;
export function measure(bitmap, map, view) {
  const ctx = new OffscreenCanvas(SMALL, SMALL).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, SMALL, SMALL);
  const pixels = ctx.getImageData(0, 0, SMALL, SMALL).data;
  const disc = ((map.focal / map.px) * SMALL * map.height) / view.distance; // its radius, px
  const levels = Array.from({ length: LEVELS }, () => [[], [], []]);
  const all = [[], [], []];
  const facing = (i) => {
    const r2 = (((i % SMALL) + 0.5 - SMALL / 2) ** 2 + (Math.floor(i / SMALL) + 0.5 - SMALL / 2) ** 2) / (disc * disc);
    return r2 < 1 ? Math.sqrt(1 - r2) : -1;
  };
  for (let i = 0; i < SMALL * SMALL; i++) {
    const z = facing(i);
    if (z < 0) continue;
    for (let c = 0; c < 3; c++) {
      const v = linear[pixels[4 * i + c]];
      levels[Math.min(LEVELS - 1, Math.floor(z * LEVELS))][c].push(v);
      all[c].push(v);
    }
  }
  const typical = all.map(middle);
  const { floor, most } = map.even ?? EVEN;
  const even = new Float32Array(LEVELS * 4).fill(1);
  for (let k = 0; k < LEVELS; k++) for (let c = 0; c < 3; c++) even[4 * k + c] = THREE.MathUtils.clamp((typical[c] + floor) / ((middle(levels[k][c]) ?? typical[c]) + floor), 0.25, most);
  const round = Array.from({ length: LEVELS }, () => []);
  for (let i = 0; i < SMALL * SMALL; i++) {
    const r = (Math.hypot((i % SMALL) + 0.5 - SMALL / 2, Math.floor(i / SMALL) + 0.5 - SMALL / 2) / disc) * map.height;
    const k = Math.floor(((r - 1) / (HAZE_TO - 1)) * LEVELS);
    if (k >= 0 && k < LEVELS) round[k].push(0.2126 * linear[pixels[4 * i]] + 0.7152 * linear[pixels[4 * i + 1]] + 0.0722 * linear[pixels[4 * i + 2]]);
  }
  for (let k = 0; k < LEVELS; k++) even[4 * k + 3] = middle(round[k]) ?? 0;
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < SMALL * SMALL; i++) {
    const z = facing(i);
    if (z < SEEN[1]) continue;
    n++;
    for (let c = 0; c < 3; c++) sum[c] += linear[pixels[4 * i + c]] * even[4 * Math.min(LEVELS - 1, Math.floor(z * LEVELS)) + c];
  }
  const tint = new THREE.Color(map.tint ?? '#ffffff').multiplyScalar(map.gain ?? 1).toArray();
  return { pixels, average: sum.map((v, c) => (v / n) * tint[c]), even };
}

// The Sun's whole picture (longitude -180° at the left, north at the top), for the minimap: the side seen, the rest its average colour.
const PICTURE = [512, 256];
let picture = null;
export function solarPicture() {
  if (!picture) {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = PICTURE;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = SOLAR_MAPS.default.color;
    ctx.fillRect(0, 0, ...PICTURE);
    picture = new THREE.CanvasTexture(canvas);
    picture.colorSpace = THREE.SRGBColorSpace;
  }
  return picture;
}
/** Redrawn from `measured` (measure) of `map`, seen as `view`. */
export function paintPicture({ pixels, average, even }, map, view) {
  const texture = solarPicture();
  const [w, h] = PICTURE;
  const ctx = texture.image.getContext('2d');
  const image = ctx.createImageData(w, h);
  const tint = new THREE.Color(map.tint ?? '#ffffff').multiplyScalar(map.gain ?? 1).toArray();
  const n = new THREE.Vector3();
  const colour = new THREE.Color();
  const mixed = [0, 0, 0];
  for (let j = 0; j < h; j++) {
    const lat = (0.5 - (j + 0.5) / h) * Math.PI;
    for (let i = 0; i < w; i++) {
      const lon = ((i + 0.5) / w - 0.5) * 2 * Math.PI;
      n.set(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
      const z = n.dot(view.to);
      const seen = THREE.MathUtils.smoothstep(z, ...SEEN);
      const k = (map.focal / map.px) * SMALL * (map.height / (view.distance - z));
      const at = 4 * (Math.floor(SMALL / 2 - n.dot(view.up) * k) * SMALL + Math.floor(SMALL / 2 + n.dot(view.right) * k));
      const level = 4 * Math.min(LEVELS - 1, Math.max(0, Math.floor(z * LEVELS)));
      for (let c = 0; c < 3; c++) mixed[c] = average[c] + ((seen ? linear[pixels[at + c]] * even[level + c] * tint[c] : 0) - average[c]) * seen;
      colour.setRGB(...mixed).convertLinearToSRGB();
      image.data.set([colour.r * 255, colour.g * 255, colour.b * 255, 255], 4 * (j * w + i));
    }
  }
  ctx.putImageData(image, 0, 0);
  texture.needsUpdate = true;
}
