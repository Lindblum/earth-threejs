// NASA GIBS's infrared palette (Clean_Longwave_Infrared_Window_Band), back
// from colour to temperature, for the detailed clouds (see tileWorker.js
// cloudPatch).
//
// GIBS reprojects each satellite's image bilinearly, colours and all, so a
// pixel is often a blend of two of the palette's colours: it's read as the
// point between two entries nearest it, and its temperature as as far
// between theirs. Entries close in temperature first (a smooth field), any
// two if none is near (a cloud's edge against warm ground).
//
// The palette's warm end (-22 °C and up) and its coldest (below -70 °C) are
// both ramps of grey, the same greys: such a grey is either. So each colour's
// read twice, with the warm entries and with the cold ones: [warm, cold] (K),
// the same where only one fits. Whoever reads the image decides between them.

const COLD_C = -69.5; // (the cold ramp: below this)
const OVERLAP_C = -62; // (the cold set takes the colours just above it too, for blends across)
const NEAR_STEPS = 6; // entries apart, for the first search
const GOOD = 120; // squared colour distance: near enough to stop there
const FAR = 1200; // ...and too far to read at all

/** The palette's entries from its XML: [[r, g, b, °C]], coldest first. */
export function parsePalette(xml) {
  const entries = [];
  for (const m of xml.matchAll(/rgb="(\d+),(\d+),(\d+)"\s+transparent="false"\s+sourceValue="[[(]([-+\d.INF]+),([-+\d.INF]+)[\])]"/g)) {
    const lo = parseFloat(m[4]);
    const hi = parseFloat(m[5]);
    const c = Number.isFinite(lo) && Number.isFinite(hi) ? (lo + hi) / 2 : Number.isFinite(lo) ? lo + 0.5 : hi - 0.5;
    entries.push([+m[1], +m[2], +m[3], c]);
  }
  return entries.sort((a, b) => a[3] - b[3]);
}

/**
 * A reader of one colour among `set` (entries): (r, g, b) → its temperature (°C), or NaN. There are tens of thousands
 * of pairs, and of colours: so for each block of colours, BLOCK a side, the pairs that may be nearest to any in it are
 * picked out once (none further from its middle than the nearest one there and twice the way to its corner), and only
 * they are tried.
 */
const BLOCK_BITS = 3;
const BLOCK = 1 << BLOCK_BITS;
const CORNER = (Math.sqrt(3) * (BLOCK - 1)) / 2;
function reader(set) {
  const pairsApart = (apart) => {
    const list = [];
    for (let i = 0; i < set.length; i++) {
      const [ar, ag, ab, at] = set[i];
      for (let j = i; j < Math.min(set.length, i + apart + 1); j++) {
        const [br, bg, bb, bt] = set[j];
        const [dr, dg, db] = [br - ar, bg - ag, bb - ab];
        list.push(ar, ag, ab, dr, dg, db, dr * dr + dg * dg + db * db, at, bt - at);
      }
    }
    return { all: new Float64Array(list), blocks: new Map() };
  };
  const N = 9; // (numbers a pair)
  let best = 0; // (the last search's: the squared distance, and the temperature there)
  let t = 0;
  /** `pairs` searched for (r, g, b); their distances put in `far`, if it's given. */
  const search = (pairs, r, g, b, far) => {
    best = Infinity;
    t = NaN;
    for (let o = 0, n = 0; o < pairs.length; o += N, n++) {
      const x = r - pairs[o];
      const y = g - pairs[o + 1];
      const z = b - pairs[o + 2];
      const dr = pairs[o + 3];
      const dg = pairs[o + 4];
      const db = pairs[o + 5];
      const len = pairs[o + 6];
      let k = len > 0 ? (x * dr + y * dg + z * db) / len : 0;
      k = k < 0 ? 0 : k > 1 ? 1 : k;
      const ex = x - k * dr;
      const ey = y - k * dg;
      const ez = z - k * db;
      const d = ex * ex + ey * ey + ez * ez;
      if (far) far[n] = d;
      if (d < best) {
        best = d;
        t = pairs[o + 7] + k * pairs[o + 8];
      }
    }
  };
  const few = ({ all, blocks }, r, g, b) => {
    const key = ((r >> BLOCK_BITS) << 16) | ((g >> BLOCK_BITS) << 8) | (b >> BLOCK_BITS);
    let some = blocks.get(key);
    if (!some) {
      const middle = (c) => (c >> BLOCK_BITS) * BLOCK + (BLOCK - 1) / 2;
      const far = new Float64Array(all.length / N);
      search(all, middle(r), middle(g), middle(b), far);
      const most = (Math.sqrt(best) + 2 * CORNER + 1e-6) ** 2;
      const kept = [];
      far.forEach((d, n) => d <= most && kept.push(...all.subarray(n * N, (n + 1) * N)));
      blocks.set(key, (some = new Float64Array(kept)));
    }
    return some;
  };
  const near = pairsApart(NEAR_STEPS);
  const every = pairsApart(set.length);
  return (r, g, b) => {
    search(few(near, r, g, b), r, g, b);
    if (best > GOOD) {
      // (those near in temperature first: of two as near, it's theirs)
      const [was, wasT] = [best, t];
      search(few(every, r, g, b), r, g, b);
      if (!(best < was)) [best, t] = [was, wasT];
    }
    return best <= FAR ? t : NaN;
  };
}

/** A reader of colours: (r, g, b, out) → out = [warm, cold] (K; NaN where it can't be). Colours seen before are remembered. */
export function paletteReader(entries) {
  const warm = reader(entries.filter((e) => e[3] >= COLD_C));
  const cold = reader(entries.filter((e) => e[3] < OVERLAP_C));
  const known = new Map();
  return (r, g, b, out) => {
    const key = (r << 16) | (g << 8) | b;
    let both = known.get(key);
    if (!both) {
      const w = warm(r, g, b);
      const c = cold(r, g, b);
      both = [Number.isNaN(w) ? c + 273.15 : w + 273.15, Number.isNaN(c) ? w + 273.15 : c + 273.15];
      known.set(key, both);
    }
    out[0] = both[0];
    out[1] = both[1];
    return out;
  };
}
