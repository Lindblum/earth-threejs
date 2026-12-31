// The Sun's older pictures, for a long time-lapse (sunGlobe.js getArchive), off the page's own thread: GOES-19 SUVI's
// calibrated exposures (level 1b, FITS), from NOAA's public bucket on AWS. They're as the telescope took them: levelled
// (the Sun's north up, its middle in the middle) and coloured here, as NOAA's finished pictures are (solar.js `ramp`).
//
// In: { id, band, ramp ([lo, hi, colours]: log10 of the light at the ramp's ends), time (ms), px }. Out: { id, bitmap, time } or { id, error }; `none`: there's no such picture.

const BUCKET = 'https://noaa-goes19.s3.amazonaws.com/';
const SIDE = 1280; // px
const BYTES = 2880 * 8 + SIDE * SIDE * 2; // (the header, and the picture; its quality flags, after it, left)
const LONG_S = 0.9; // (the short exposures are for flares: all else is dark in them)

const pad = (n, to) => String(n).padStart(to, '0');
/** "20263350000384", as in the files' names (year, day of it, time, tenths): ms. */
const nameTime = (s) => Date.UTC(+s.slice(0, 4), 0, +s.slice(4, 7), +s.slice(7, 9), +s.slice(9, 11), +s.slice(11, 13), +s[13] * 100);

/** The first long exposure in the hour from `time`: { key, time }, or null. */
async function find(band, time) {
  const t = new Date(time);
  const day = Math.floor((time - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400e3) + 1;
  const r = await fetch(`${BUCKET}?list-type=2&prefix=SUVI-L1b-${band}/${t.getUTCFullYear()}/${pad(day, 3)}/${pad(t.getUTCHours(), 2)}/`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  for (const [, key] of (await r.text()).matchAll(/<Key>([^<]*\.fits)<\/Key>/g)) {
    const m = /_s(\d{14})_e(\d{14})_/.exec(key);
    if (m && (nameTime(m[2]) - nameTime(m[1])) / 1000 >= LONG_S) return { key, time: nameTime(m[1]) };
  }
  return null;
}

/** A FITS file's header, and where its picture starts. */
function header(bytes) {
  const cards = {};
  for (let i = 0; i + 80 <= bytes.length; i += 80) {
    const card = String.fromCharCode(...bytes.subarray(i, i + 80));
    if (card.startsWith('END ')) return { cards, start: Math.ceil((i + 80) / 2880) * 2880 };
    if (card[8] === '=') cards[card.slice(0, 8).trim()] = parseFloat(card.slice(10));
  }
  throw new Error('not a FITS picture');
}

function draw(buffer, [lo, hi, colours], px) {
  const { cards: h, start } = header(new Uint8Array(buffer));
  if (h.NAXIS1 !== SIDE || h.NAXIS2 !== SIDE || h.BITPIX !== 16 || buffer.byteLength < start + SIDE * SIDE * 2) throw new Error('not the picture expected');
  const view = new DataView(buffer, start);
  const steps = colours.length / 6;
  const rgb = Array.from({ length: steps }, (_, i) => [0, 2, 4].map((c) => parseInt(colours.slice(6 * i + c, 6 * i + c + 2), 16)));
  const light = (x, y) => {
    const v = view.getInt16(2 * (y * SIDE + x));
    return v === h.BLANK ? 0 : v * h.BSCALE + h.BZERO;
  };
  // (a speck, a particle's hit, stands far over what's either side of it)
  const clean = (x, y) => {
    const v = light(x, y);
    const round = Math.max(light(x - 2, y), light(x + 2, y), light(x, y - 2), light(x, y + 2));
    return v > 3 * Math.max(round, 10 ** lo) ? Math.max(0, round) : v;
  };
  const image = new ImageData(px, px);
  const k = SIDE / px;
  let seen = 0;
  let bright = 0;
  for (let j = 0; j < px; j++)
    for (let i = 0; i < px; i++) {
      // (from the Sun's middle, west and north; then by the telescope's roll to its own picture, whose first row is its foot)
      const west = (i + 0.5 - px / 2) * k;
      const north = (px / 2 - j - 0.5) * k;
      const x = h.CRPIX1 - 1 + h.PC1_1 * west - h.PC1_2 * north;
      const y = h.CRPIX2 - 1 + h.PC1_2 * west + h.PC1_1 * north;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const at = 4 * (j * px + i);
      image.data[at + 3] = 255;
      if (x0 < 2 || y0 < 2 || x0 > SIDE - 4 || y0 > SIDE - 4) continue;
      const [fx, fy] = [x - x0, y - y0];
      const v = (clean(x0, y0) * (1 - fx) + clean(x0 + 1, y0) * fx) * (1 - fy) + (clean(x0, y0 + 1) * (1 - fx) + clean(x0 + 1, y0 + 1) * fx) * fy;
      const step = ((Math.log10(Math.max(v, 1e-6)) - lo) / (hi - lo)) * steps - 0.5;
      if (west * west + north * north < 300 * 300) {
        seen++;
        if (step > 0) bright++;
      }
      if (step <= -1) continue;
      const s = Math.min(steps - 1, Math.max(0, Math.floor(step)));
      const next = rgb[Math.min(steps - 1, s + 1)];
      const f = Math.min(1, Math.max(0, step - s));
      const fade = Math.min(1, step + 1); // (black, under the ramp's foot)
      for (let c = 0; c < 3; c++) image.data[at + c] = (rgb[s][c] + (next[c] - rgb[s][c]) * f) * fade;
    }
  return bright > 0.5 * seen ? image : null;
}

self.onmessage = async ({ data: { id, band, ramp, time, px } }) => {
  try {
    const found = await find(band, time);
    if (!found) return void self.postMessage({ id, none: true });
    const r = await fetch(BUCKET + found.key, { headers: { Range: `bytes=0-${BYTES - 1}` } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const image = draw(await r.arrayBuffer(), ramp, px);
    if (!image) return void self.postMessage({ id, none: true });
    const bitmap = await createImageBitmap(image);
    self.postMessage({ id, bitmap, time: found.time }, [bitmap]);
  } catch (e) {
    self.postMessage({ id, error: String(e?.message ?? e) });
  }
};
