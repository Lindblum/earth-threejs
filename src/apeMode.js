// Ape mode, an easter egg: come back to the Earth after being at the Sky, and its Location Markers (places.js)
// are in ape: names punned on apes, famous ones among them, and bananas ("monkey" will do, but no kind of monkey: those aren't apes). An ape in the Header Label says
// so; nothing else does, Options included (keep it so). It lasts till a reload.
//
// The puns: public/data/ape-names.json, written by an LLM from the names the map shows from high up; then
// a few endings and words (RULES) for the thousands of smaller ones. A name with neither stays as it is.
// They play on the names, never on who lives there: so most of Africa, the Caribbean and the Middle
// East, holy cities, and places known for a tragedy, keep theirs. Keep to that, adding any.

const within = ([s, w, n, e], lat, lon) => lat > s && lat < n && lon > w && lon < e; // [south, west, north, east] (degrees)

// [what to find, what to put, where (everywhere, if left out)]
const RULES = [
  [/^Mount\b/, 'Mountkey'],
  [/\bBay$/, 'Baynana'],
  [/^Gulf\b/, 'Gulfrilla'],
  [/\bIslands$/, 'Islandrosses'],
  [/\bPrefecture$/, 'Primafecture'],
  [/\bProvince$/, 'Primavince'],
  [/land$/, 'landross'],
  [/dorf$/, 'dorfangutan'],
  [/gorod$/, 'grodd'],
  [/[sz]aki$/, 'saru', [30, 128, 46, 146]], // (Japanese for monkey, so only there)
];
const KEPT = /^(Hiroshima|Nagasaki|Fukushima|Nagaland)\b|Jewish|Autonomous|Republic/; // (and places named for a people)
// no rules within these
const QUIET = [[-36, -18, 37, 63], [9, -87, 27, -58]];

let seenSky = false; // (been at the Sky since it was last turned on by that)
let puns = null;
let asked = null;
const listeners = new Set();

export const apeMode = { on: false };

/** Told when it comes on or goes off; returns a function to stop. */
export function onApe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function turn(on) {
  if (on === apeMode.on) return;
  apeMode.on = on;
  for (const listener of listeners) listener();
}

const getPuns = () =>
  (asked ??= fetch(`${import.meta.env.BASE_URL}data/ape-names.json`)
    .then((r) => r.json())
    .then((json) => (puns = new Map(Object.entries(json))))
    .catch(() => (asked = null))); // (asked again the next time)

/** Each frame, the world you're at (its id): at the Sky, the puns are got ready; back at the Earth, it's on. */
export function apeWatch(id) {
  if (id === 'sky') {
    seenSky = true;
    getPuns();
  } else if (id === 'earth' && seenSky && puns) {
    seenSky = false;
    turn(true);
  }
}

// Dev server only, to try the puns: G turns it on and off.
if (import.meta.env.DEV)
  window.addEventListener('keydown', async (e) => {
    if (e.code !== 'KeyG' || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.target.matches?.('input, textarea')) return;
    await getPuns();
    if (puns) turn(!apeMode.on);
  });
// (edited: the page loaded afresh, or the labels would go on listening to the old copy of this)
if (import.meta.hot) import.meta.hot.accept(() => window.location.reload());

/** `label` (placeLabels.js) as the apes have it; itself, while it's not on or there's no pun. */
export function inApe(label) {
  if (!apeMode.on || label.kind === 'storm') return label;
  let name = puns.get(label.name);
  if (!name && !KEPT.test(label.name)) {
    const [lat, lon] = [label.lat, label.lon].map((v) => (v * 180) / Math.PI);
    if (QUIET.some((box) => within(box, lat, lon))) return label;
    const rule = RULES.find(([from, , where]) => from.test(label.name) && (!where || within(where, lat, lon)));
    if (rule) name = label.name.replace(rule[0], rule[1]);
  }
  return name ? { ...label, name } : label;
}
