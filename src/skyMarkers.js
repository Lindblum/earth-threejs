import { fromRaDec } from './sky.js';
import * as THREE from 'three';
import { SkyNames, loadConstellations } from './constellations.js';
import { interstellarNow } from './interstellar.js';

// Layers → Location Markers, in Space: its bright stars, Messier's objects and other well known nebulae,
// clusters and galaxies, from public/data/sky-names.json (made by scripts/make-sky-names.py from
// d3-celestial's files), loaded the first time they're wanted; and the rest of the New General Catalogue,
// from sky-ngc.json (the same script, from OpenNGC), loaded once you're within NGC_NEAR of the stars. Drawn as the constellations' names are:
// the most prominent first, each once you're near enough to its stars (its `reach`: 1 from the sky's
// middle), and kept only if it overlaps no other, a constellation's name included.

const DEG = Math.PI / 180;
const STYLES = {
  star: { color: '#ffffff', mark: 'gap' }, // (the star itself is its dot)
  nebula: { color: '#ffb3c1', mark: 'ring' },
  remnant: { color: '#ffb3c1', mark: 'ring' },
  dark: { color: '#c9b8b0', mark: 'ring' },
  planetary: { color: '#a5ecd4', mark: 'ring' },
  cluster: { color: '#ffe49a', mark: 'ring' },
  globular: { color: '#ffe49a', mark: 'ring' },
  galaxy: { color: '#c9b6ff', mark: 'ring' },
  galaxies: { color: '#c9b6ff', mark: 'ring' },
  object: { color: '#d8dce6', mark: 'ring' },
  interstellar: { color: '#9dffb8', mark: 'ring' },
};
const fontFor = (reach) => (reach >= 0.5 ? '600 13px' : '500 12px');

const NGC_NEAR = 0.4; // (the greatest `reach` in sky-ngc.json is 0.35)
const RETRY_MS = 20000;
const MOVED_MS = 600000; // the interstellar objects put where they've got to this often
/** The interstellar objects now (interstellar.js), as the other rows. */
const passing = () => interstellarNow().map((o) => [o.name, o.dec, o.ra, 1, 'interstellar', 0, o.others, `${o.sun.toFixed(1)} AU from the Sun`]);

/** public/data/<file>.json's rows: [[name, dec, ra (degrees, J2000), reach, kind, size (degrees), its other names, if any]]. */
const loadRows = (file) =>
  fetch(`${import.meta.env.BASE_URL}data/${file}.json`).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json().then((json) => json.features);
  });
const loadSkyNames = () => loadRows('sky-names');
const loadNgc = () => loadRows('sky-ngc');

/** How near its stars to fly to see something `size` degrees across well (a star: 0), and near enough (`reach`) for its name to show: 1 is the sky's middle. */
export const distanceFor = (size, reach = 1) => Math.min(size ? THREE.MathUtils.clamp((size * DEG) / 0.35, 0.003, 0.45) : 0.15, reach * 0.9);

/** Their names, drawn on a sphere of `radius`, once loaded: `prepare(sprite)` as SkyNames'. */
export async function skyMarkers(radius, prepare) {
  const named = (rows) =>
    rows.map(([name, dec, ra, reach, kind, size]) => ({ name, reach, distance: distanceFor(size, reach), style: { font: fontFor(reach), ...(STYLES[kind] ?? STYLES.object) }, at: fromRaDec(ra * DEG, dec * DEG, new THREE.Vector3()).multiplyScalar(radius) }));
  const comers = named(passing());
  const names = new SkyNames([...comers, ...named(await loadSkyNames())], prepare);
  let askAt = 0;
  let movedAt = performance.now();
  /** Per frame: the rest of the NGC fetched, once you're near enough for it. */
  names.loadNearer = (near) => {
    if (performance.now() - movedAt > MOVED_MS) {
      movedAt = performance.now();
      named(passing()).forEach(({ at }, i) => {
        comers[i].at.copy(at);
        comers[i].sprite?.position.copy(at);
      });
    }
    if (near > NGC_NEAR || performance.now() < askAt) return;
    askAt = Infinity;
    loadNgc()
      .then((rows) => (names.names = [...names.names, ...named(rows)].sort((a, b) => b.reach - a.reach)))
      .catch((e) => {
        askAt = performance.now() + RETRY_MS;
        console.warn('[earth] the NGC names unavailable:', e?.message ?? e);
      });
  };
  return names;
}

let searched = null;
/** For Location → Search (moonPlaces.js searchWorlds), as a world's names: [[name, dec, ra, prominence, kind, size, its other names, a note]], the interstellar objects, the constellations and the whole NGC included. */
export function skyNamesToSearch() {
  searched ??= Promise.all([loadSkyNames(), loadConstellations(), loadNgc()])
    .then(([rows, { names }, ngc]) => [...names.map(([name, ra, dec, rank]) => [name, dec, ra, 2 - rank * 0.1, 'constellation', 0]), ...rows, ...ngc])
    .catch((e) => {
      searched = null; // (asked again next time)
      throw e;
    });
  return searched.then((rows) => [...passing(), ...rows]);
}
