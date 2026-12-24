import { fromRaDec } from './sky.js';
import * as THREE from 'three';
import { SkyNames, loadConstellations } from './constellations.js';

// Map → Location Markers, at the Sky: its bright stars, Messier's objects and other well known nebulae,
// clusters and galaxies, from public/data/sky-names.json (made by scripts/make-sky-names.py from
// d3-celestial's files), loaded the first time they're wanted. Drawn as the constellations' names are:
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
  object: { color: '#d8dce6', mark: 'ring' },
};
const fontFor = (reach) => (reach >= 0.5 ? '600 13px' : '500 12px');

/** public/data/sky-names.json's rows: [[name, dec, ra (degrees, J2000), reach, kind, size (degrees)]]. */
const loadSkyNames = () =>
  fetch(`${import.meta.env.BASE_URL}data/sky-names.json`).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json().then((json) => json.features);
  });

/** How near its stars to fly to see something `size` degrees across well (a star: 0): 1 is the sky's middle. */
export const distanceFor = (size) => (size ? THREE.MathUtils.clamp((size * DEG) / 0.35, 0.003, 0.45) : 0.15);

/** Their names, drawn on a sphere of `radius`, once loaded: `prepare(sprite)` as SkyNames'. */
export async function skyMarkers(radius, prepare) {
  const rows = await loadSkyNames();
  return new SkyNames(
    rows.map(([name, dec, ra, reach, kind, size]) => ({ name, reach, distance: distanceFor(size), style: { font: fontFor(reach), ...(STYLES[kind] ?? STYLES.object) }, at: fromRaDec(ra * DEG, dec * DEG, new THREE.Vector3()).multiplyScalar(radius) })),
    prepare,
  );
}

let searched = null;
/** For Location → Search (moonPlaces.js searchWorlds), as a world's names: [[name, dec, ra, prominence, kind, size]], the constellations included. */
export function skyNamesToSearch() {
  searched ??= Promise.all([loadSkyNames(), loadConstellations()])
    .then(([rows, { names }]) => [...names.map(([name, ra, dec, rank]) => [name, dec, ra, 2 - rank * 0.1, 'constellation', 0]), ...rows])
    .catch((e) => {
      searched = null; // (asked again next time)
      throw e;
    });
  return searched;
}
