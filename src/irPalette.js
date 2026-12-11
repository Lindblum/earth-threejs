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

/** The temperature (°C) of colour (r, g, b) among `set` (entries), or NaN. */
function read(set, r, g, b) {
  let best = Infinity;
  let t = NaN;
  const pairs = (apart) => {
    for (let i = 0; i < set.length; i++) {
      const [ar, ag, ab, at] = set[i];
      for (let j = i; j < Math.min(set.length, i + apart + 1); j++) {
        const [br, bg, bb, bt] = set[j];
        const dr = br - ar;
        const dg = bg - ag;
        const db = bb - ab;
        const len = dr * dr + dg * dg + db * db;
        const k = len > 0 ? Math.min(1, Math.max(0, ((r - ar) * dr + (g - ag) * dg + (b - ab) * db) / len)) : 0;
        const d = (r - ar - k * dr) ** 2 + (g - ag - k * dg) ** 2 + (b - ab - k * db) ** 2;
        if (d < best) {
          best = d;
          t = at + k * (bt - at);
        }
      }
    }
  };
  pairs(NEAR_STEPS);
  if (best > GOOD) pairs(set.length);
  return best <= FAR ? t : NaN;
}

/** A reader of colours: (r, g, b, out) → out = [warm, cold] (K; NaN where it can't be). Colours seen before are remembered. */
export function paletteReader(entries) {
  const warm = entries.filter((e) => e[3] >= COLD_C);
  const cold = entries.filter((e) => e[3] < OVERLAP_C);
  const known = new Map();
  return (r, g, b, out) => {
    const key = (r << 16) | (g << 8) | b;
    let both = known.get(key);
    if (!both) {
      const w = read(warm, r, g, b);
      const c = read(cold, r, g, b);
      both = [Number.isNaN(w) ? c + 273.15 : w + 273.15, Number.isNaN(c) ? w + 273.15 : c + 273.15];
      known.set(key, both);
    }
    out[0] = both[0];
    out[1] = both[1];
    return out;
  };
}
