// The time-lapses' pictures of the Sun, kept on this device (Cache Storage) as they're drawn: small, levelled and
// coloured, so one seen before needn't come again (from the archive each is 3.3 MB; kept, about a tenth). By the map
// and the moment each stands for, so every length of time-lapse shares them. Clear Tile Cache empties it.

const NAME = 'earth-sun-v1';
const KEEP_MS = 32 * 86400e3; // (past the longest time-lapse)

let opened = null;
const open = () => (opened ??= typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(NAME).catch(() => null));
const keyOf = (map, px, slot) => `https://sun.invalid/${map}/${px}/${slot}`; // (a name only: never asked for)

/** The picture of `map` kept for moment `slot` (ms): { bitmap, time (it was taken) }, or null. */
export async function keptPicture(map, px, slot) {
  try {
    const hit = await (await open())?.match(keyOf(map, px, slot));
    return hit ? { bitmap: await createImageBitmap(await hit.blob()), time: Number(hit.headers.get('x-time')) } : null;
  } catch {
    return null;
  }
}

/** The moments there are pictures of `map` kept for. */
export async function keptSlots(map, px) {
  const cache = await open();
  const start = keyOf(map, px, '');
  return ((await cache?.keys()) ?? []).filter((key) => key.url.startsWith(start)).map((key) => Number(key.url.slice(start.length)));
}

/** Keeps `bitmap` (still the caller's). */
export async function keepPicture(map, px, slot, bitmap, time) {
  try {
    const cache = await open();
    if (!cache) return;
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.92 });
    await cache.put(keyOf(map, px, slot), new Response(blob, { headers: { 'x-time': String(time) } }));
  } catch {
    // (no room: it'll come again)
  }
}

/** Those too old for any time-lapse let go. */
export async function trimPictures() {
  const cache = await open();
  for (const key of (await cache?.keys()) ?? []) if (Number(key.url.split('/').at(-1)) < Date.now() - KEEP_MS) await cache.delete(key);
}

export async function clearPictures() {
  const cache = await open();
  await Promise.all(((await cache?.keys()) ?? []).map((key) => cache.delete(key)));
}
