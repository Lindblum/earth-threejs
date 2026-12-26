// Tiles kept on this device, in the browser's Cache Storage, so places seen
// before load at once and the tile servers are asked as little as can be.
// Used by the page (imagery) and the tile worker (elevation) alike.
//
// Cache Storage has no size limit of its own (the browser clears the whole
// site's storage under pressure), so it's kept to MAX_ENTRIES: every so often
// the oldest are deleted (its keys come back in the order they were put).

const CACHE_NAME = 'earth-tiles-v1';
const MAX_ENTRIES = 30000; // about 1 GB of 256 px tiles at most
const TRIM_EVERY = 500; // puts between counts
const TRIM_TO = 0.8; // trimmed, down to this share of MAX_ENTRIES

const FETCH_TIMEOUT_MS = 15000; // a tile's request unanswered this long is given up (a stalled request never ends of itself)
const CACHE_TIMEOUT_MS = 5000; // the device's cache unanswered this long: asked over the network instead
const MISSING_S = 300; // a tile taken as missing from a failed fetch (see fetchTile's `corsless404`) isn't asked for again this long

let cachePromise = null;
const missing = new Map(); // url → when it was taken as missing (this session only: never kept on the device)
let puts = 0;
let trimming = false;

function openCache() {
  // (no Cache Storage outside secure contexts: plain fetches then)
  if (!cachePromise) cachePromise = typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(CACHE_NAME).catch(() => null);
  return cachePromise;
}

async function trim(cache) {
  if (trimming) return;
  trimming = true;
  try {
    const keys = await cache.keys();
    const excess = keys.length - Math.floor(MAX_ENTRIES * TRIM_TO);
    if (keys.length > MAX_ENTRIES) for (let i = 0; i < excess; i++) await cache.delete(keys[i]);
  } catch {
    // (left as it is)
  } finally {
    trimming = false;
  }
}

/** `promise`'s value, or null if it hasn't settled within `ms`. */
const withTimeout = (promise, ms) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

/**
 * `url`'s body as a Blob: from the cache if it's there, else fetched (and
 * kept). Null for a tile the server hasn't got (404, 204). Throws on network
 * failure or `signal`'s abort.
 *
 * `corsless404`: the server answers a tile it hasn't got with a 404 that has no
 * CORS header (Esri's imagery, over open ocean at fine zooms), which the browser
 * reports only as a failed fetch. Such a failure is then taken as missing too:
 * null, and not asked again for MISSING_S (remembered in memory only, so a real
 * network failure isn't kept as missing). Else every frame would ask again,
 * flooding the browser's connections until other tiles stall as well.
 */
export async function fetchTile(url, signal, { corsless404 = false } = {}) {
  const at = missing.get(url);
  if (at != null) {
    if (performance.now() / 1000 - at < MISSING_S) return null;
    missing.delete(url);
  }
  const cache = await withTimeout(openCache(), CACHE_TIMEOUT_MS);
  if (cache) {
    const hit = await withTimeout(cache.match(url).catch(() => null), CACHE_TIMEOUT_MS);
    if (hit) return hit.status === 200 ? hit.blob() : null;
  }
  // (time-limited: a request that hangs would hang everything waiting on it, as the worker's shared elevation tiles;
  // given up, it throws a TimeoutError, and the tile's tried again)
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, mode: 'cors', credentials: 'omit' });
  } catch (e) {
    if (!corsless404 || e?.name === 'AbortError' || e?.name === 'TimeoutError' || (typeof navigator !== 'undefined' && navigator.onLine === false)) throw e;
    missing.set(url, performance.now() / 1000);
    return null;
  }
  if (response.status === 404 || response.status === 204) {
    // (remembered as missing too: no asking again)
    if (cache) cache.put(url, new Response(null, { status: 204 })).catch(() => {});
    return null;
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  if (cache) {
    cache.put(url, response.clone()).catch(() => {});
    if (++puts % TRIM_EVERY === 0) trim(cache);
  }
  return response.blob();
}

/** Forgets every tile kept on this device. */
export async function clearTileCache() {
  missing.clear();
  // (emptied, not deleted: the page and its worker have it open, and a deleted cache still open keeps its room, and
  // whatever's put in it after is lost)
  const cache = await openCache();
  if (!cache) return;
  const keys = await cache.keys();
  for (let i = 0; i < keys.length; i += 500) await Promise.all(keys.slice(i, i + 500).map((key) => cache.delete(key)));
}
