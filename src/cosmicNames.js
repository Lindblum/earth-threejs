import * as THREE from 'three';
import { SkyNames } from './constellations.js';
import { fromRaDec } from './sky.js';

// The names in the cosmic web (cosmicWeb.js), from public/data/cosmic-names.json: superclusters, walls and voids first, their clusters
// as you come nearer, and why it's empty each side of the Milky Way. One clicked is flown to, far enough off to see it whole.

const DEG = Math.PI / 180;
const NAMED_FROM = 2.2e7; // light years from the Sun: nearer, the web's still faint
const NAME_EVERY = 6; // (frames)
const CLUSTER_NEAR = 2.5e8; // light years: nearer than this, a cluster's named before what it's in
const FAR = 7e9; // light years: from further, the whole web's a knot, too small for names
// each kind's look; `first`: which go before which; `within`: named no further off (light years)
const KINDS = {
  super: { first: 0, within: FAR, style: { font: '700 13px', color: '#ffd9a8', mark: null } },
  wall: { first: 0, within: FAR, style: { font: '700 13px', color: '#ffd9a8', mark: null } },
  void: { first: 1, within: FAR, style: { font: 'italic 500 12.5px', color: '#8f9dbd', mark: null } },
  hidden: { first: 2, within: 1.7e9, style: { font: 'italic 500 11.5px', color: '#a3978a', mark: null } },
  attractor: { first: 3, within: 5e8, style: { font: '600 12.5px', color: '#ffb3c1', mark: 'ring' } },
  cluster: { first: 4, within: 7e8, style: { font: '600 12.5px', color: '#ffe49a', mark: 'ring' } },
  // quasars.js's: the famous ones, those whose axes are drawn, and where the Milky Way hides them
  quasar: { first: 0, within: Infinity, style: { font: '600 12.5px', color: '#b9d4ff', mark: 'ring' } },
  jet: { first: 5, within: 1.5e9, style: { font: '500 11.5px', color: '#8ba6cf', mark: 'ring' } },
  hiddenFar: { first: 2, within: 3e10, style: { font: 'italic 500 11.5px', color: '#a3978a', mark: null } },
};
const OUT_TO = 6; // times how far you are from the Sun: further off than that, not named yet
const CLUSTER_VIEW = 4e7; // light years: how far off a cluster's flown to, or less, for its nearness

/** "0.07 LY", "4.2 LY", "2,090 LY", and from ten thousand "2.5 × 10⁶ LY". */
export const lightYears = (ly) => {
  if (ly < 9999.5) return `${ly < 0.995 ? ly.toFixed(2) : ly < 99.95 ? ly.toFixed(1) : (+ly.toPrecision(3)).toLocaleString('en-US')} LY`;
  const [n, power] = ly.toExponential(1).split('e+');
  return `${n} × 10${power.replace(/\d/g, (d) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d])} LY`;
};

let places = null;
/** A promise of them: [{ name, kind, others, ly (THREE.Vector3, light years, the stars' frame; with `view`, how far off to see it from, and `whole`: from there however near you are) }]. */
export function cosmicPlaces() {
  places ??= fetch(`${import.meta.env.BASE_URL}data/cosmic-names.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then((json) =>
      json.places.map(([name, ra, dec, far, kind, wide, others]) => {
        const ly = fromRaDec(ra * DEG, dec * DEG, new THREE.Vector3()).multiplyScalar(far);
        return { name, kind, others, ly: Object.assign(ly, kind === 'cluster' ? { view: Math.min(CLUSTER_VIEW, far / 2) } : { view: 0.9 * wide, whole: true }) };
      }),
    )
    .catch((e) => {
      places = null; // (asked again next time)
      throw e;
    });
  return places;
}

export class CosmicNames extends SkyNames {
  /** `all`: cosmicPlaces'; `from`: named from this far from the Sun (light years). */
  constructor(all, prepare, from = NAMED_FROM) {
    super([], prepare);
    this.group.name = 'cosmicNames';
    this.all = all.map((m) => ({ ...m, style: KINDS[m.kind].style, at: new THREE.Vector3() }));
    this.count = 0;
    this.from = from;
  }

  /** Per frame, before `update`: seen from `eye` (light years), drawn at `scale`; `sun`, how far that is from the Sun. False: none to show. */
  see(eye, scale, sun) {
    if (sun < this.from) return (this.group.visible = false);
    this.group.visible = true;
    if (this.count++ % NAME_EVERY === 0) {
      const wanted = [];
      for (const m of this.all) {
        const kind = KINDS[m.kind];
        const d = m.ly.distanceTo(eye);
        if (d > Math.min(kind.within, OUT_TO * Math.max(sun, 1e8))) continue;
        m.first = (m.kind === 'cluster' && d < CLUSTER_NEAR ? -1 : kind.first) + Math.min(0.9, d / 4e10);
        wanted.push(m);
      }
      this.names = wanted.sort((a, b) => a.first - b.first);
    }
    for (const list of [this.names, this.shown, this.fader.fading]) {
      for (const m of list) {
        m.at.copy(m.ly).sub(eye).multiplyScalar(scale);
        m.sprite?.position.copy(m.at);
      }
    }
    return true;
  }

  found(m) {
    return m.kind.startsWith('hidden') ? null : { name: m.name, lat: 0, lon: 0, star: Object.assign(m.ly.clone(), { view: m.ly.view, whole: m.ly.whole, quasar: m.ly.quasar }) };
  }

  dispose() {
    this.names = this.all;
    super.dispose();
  }
}
