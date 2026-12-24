// Location → Saved Locations: views kept in this browser (localStorage, not a
// cookie as the settings are: a list soon outgrows a cookie's 4 KB), newest first.
// Each is EarthPose.toJSON's view and a name: { name, body, lat, lon (degrees),
// heading, pitch (degrees), scale, height (the head's above the ground, m) }.

const KEY = 'earth.savedLocations';
const MAX = 100;

const valid = (s) => s && typeof s.name === 'string' && Number.isFinite(s.lat) && Number.isFinite(s.lon) && Number.isFinite(s.height);

/** The saved locations, newest first ([] if none, or unreadable). */
export function readSavedLocations() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter(valid) : [];
  } catch {
    return [];
  }
}

/** Keeps `list` (newest first; past MAX, the oldest dropped). */
export function writeSavedLocations(list) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    // (not kept: storage full or refused)
  }
}

/** `name`, or with " (2)", " (3)"… after it if `list` has it already. */
export function uniqueName(name, list) {
  const taken = new Set(list.map((s) => s.name));
  if (!taken.has(name)) return name;
  for (let i = 2; ; i++) if (!taken.has(`${name} (${i})`)) return `${name} (${i})`;
}

/**
 * The saved location you're at (its index), or -1: on the same body, the point beneath you
 * within a twentieth of your height of it (30 m at least), and as high within a tenth.
 * `where`: { body, lat, lon (rad), height (m) }; `radius`: the body's (m).
 */
export function savedHere(list, where, radius) {
  if (!where) return -1;
  const D = Math.PI / 180;
  return list.findIndex((s) => {
    if ((s.body ?? 'earth') !== where.body) return false;
    const a = Math.sin(where.lat) * Math.sin(s.lat * D) + Math.cos(where.lat) * Math.cos(s.lat * D) * Math.cos(where.lon - s.lon * D);
    const apart = Math.acos(Math.min(1, Math.max(-1, a))) * radius;
    if (Boolean(where.away) !== Boolean(s.away)) return false;
    if (where.away) return apart <= 0.05 && Math.hypot(...where.away.map((v, i) => v - s.away[i])) <= 0.05 * Math.hypot(...s.away); // (among the 3D stars, light years from the Sun)
    if (where.body === 'sky') return apart <= 0.05 * s.height && Math.abs(where.height - s.height) <= 0.1 * s.height; // (its radius is 1)
    return apart <= Math.max(30, 0.05 * s.height) && Math.abs(where.height - s.height) <= Math.max(5, 0.1 * s.height);
  });
}
