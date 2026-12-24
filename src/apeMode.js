// Ape mode, an easter egg: come back to the Earth after being at the Sky, and half the time (CHANCE, drawn at
// each return) its Location Markers (places.js) are in ape: names punned on primates, bananas and trees. An ape in the Header Label says
// so; nothing else does, Options included (keep it so). It lasts till the next return, or a reload.
//
// The puns: public/data/ape-names.json, written by an LLM from the names the map shows from high up; then
// a few endings and words (RULES) for the thousands of smaller ones. A name with neither stays as it is.
// They play on the names, never on who lives there: so most of Africa, the Caribbean and the Middle
// East, holy cities, and places known for a tragedy, keep theirs. Keep to that, adding any.

const RULES = [
  [/^Lake\b/, 'Lakemur'],
  [/\bLake$/, 'Lakemur'],
  [/^Mount\b/, 'Mountkey'],
  [/\bBay$/, 'Baynana'],
  [/^Gulf\b/, 'Gulfrilla'],
  [/\bIsland(s?)$/, 'Islangur$1'],
  [/\bPrefecture$/, 'Primafecture'],
  [/\bProvince$/, 'Primavince'],
  [/ham$/, 'hamadryas'],
  [/ton$/, 'tonkey'],
  [/land$/, 'langur'],
  [/ford$/, 'fordrill'],
  [/mouth$/, 'mouthowler'],
  [/b[eu]rgh?$/, (end) => `${end.replace(/h$/, '')}ibbon`],
  [/heim$/, 'heimandrill'],
  [/dorf$/, 'dorfangutan'],
];
const KEPT = /^(Hiroshima|Nagasaki|Fukushima|Nagaland)\b|Jewish|Autonomous|Republic/; // (and places named for a people)
// no rules within these: [south, west, north, east] (degrees)
const QUIET = [[-36, -18, 37, 63], [9, -87, 27, -58]];

const CHANCE = 0.5;

let seenSky = false; // (been at the Sky since the last draw)
let puns = null;
let asked = null;
const listeners = new Set();

export const apeMode = { on: false };

/** Told when it comes on or goes off; returns a function to stop. */
export function onApe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Each frame, the world you're at (its id): at the Sky, the puns are got ready; back at the Earth, it's drawn whether it's on. */
export function apeWatch(id) {
  if (id === 'sky') {
    seenSky = true;
    asked ??= fetch(`${import.meta.env.BASE_URL}data/ape-names.json`)
      .then((r) => r.json())
      .then((json) => (puns = new Map(Object.entries(json))))
      .catch(() => (asked = null)); // (asked again at the Sky next)
  } else if (id === 'earth' && seenSky && puns) {
    seenSky = false;
    const on = Math.random() < CHANCE;
    if (on === apeMode.on) return;
    apeMode.on = on;
    for (const listener of listeners) listener();
  }
}

/** `label` (placeLabels.js) as the apes have it; itself, while it's not on or there's no pun. */
export function inApe(label) {
  if (!apeMode.on || label.kind === 'storm') return label;
  let name = puns.get(label.name);
  if (!name && !KEPT.test(label.name)) {
    const [lat, lon] = [label.lat, label.lon].map((v) => (v * 180) / Math.PI);
    if (QUIET.some(([s, w, n, e]) => lat > s && lat < n && lon > w && lon < e)) return label;
    const rule = RULES.find(([from]) => from.test(label.name));
    if (rule) name = label.name.replace(...rule);
  }
  return name ? { ...label, name } : label;
}
