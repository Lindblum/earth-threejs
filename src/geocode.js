// Places by name and names by place: OpenStreetMap's Nominatim
// (https://nominatim.org/release-docs/latest/api/). Its usage policy: at
// most a request a second, no searching as you type (a search is sent when
// it's asked for: Enter), results credited to OpenStreetMap's contributors.

const BASE = 'https://nominatim.openstreetmap.org';
export const GEOCODE_CREDIT = 'Places © OpenStreetMap contributors';
const MIN_GAP_MS = 1100;

let last = 0;
/** fetch, at most one a second (waits its turn). */
async function polite(url, signal) {
  const wait = last + MIN_GAP_MS - Date.now();
  last = Math.max(Date.now(), last + MIN_GAP_MS);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.json();
}

/** Places called `query`: [{ name, lat, lon (degrees), km (the place's size across) }], the likeliest first. */
export async function searchPlaces(query, signal) {
  const url = `${BASE}/search?format=jsonv2&limit=6&q=${encodeURIComponent(query)}`;
  const results = await polite(url, signal);
  const seen = new Set(); // (a road or river is often several ways of one name: the first kept)
  return results.filter((r) => !seen.has(r.display_name) && seen.add(r.display_name)).map((r) => {
    const [south, north, west, east] = r.boundingbox.map(Number);
    const lat = Number(r.lat);
    const km = Math.hypot((north - south) * 111.32, (east - west) * 111.32 * Math.cos((lat * Math.PI) / 180));
    return { name: r.display_name, lat, lon: Number(r.lon), km };
  });
}

/** The address at (lat, lon) degrees, as finely as `zoom` (Nominatim's 3: a country to 18: a building); null where there's none (open sea). */
export async function addressAt(lat, lon, zoom, signal) {
  const url = `${BASE}/reverse?format=jsonv2&zoom=${zoom}&lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`;
  const r = await polite(url, signal);
  return r.error ? null : r.display_name;
}

/** How fine an address to ask for, `h` m up: a building close to the ground, a country from space. */
export function addressZoom(h) {
  if (h > 2e6) return 3;
  if (h > 3e5) return 5;
  if (h > 4e4) return 8;
  if (h > 5000) return 10;
  if (h > 800) return 14;
  return 18;
}
