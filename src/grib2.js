// A small GRIB2 decoder, for the wind (NOAA's GFS on a latitude / longitude
// grid): one message's values as a Float32Array, rows as the grid stores them.
// Packing: simple (data template 5.0) and complex, with or without spatial
// differencing (5.2, 5.3), which is what GFS uses. No bitmaps, no JPEG 2000.

/** A sign-and-magnitude integer, `bytes` long, at `o` (GRIB's negative numbers). */
function signed(d, o, bytes) {
  let v = d[o] & 0x7f;
  for (let i = 1; i < bytes; i++) v = v * 256 + d[o + i];
  return d[o] & 0x80 ? -v : v;
}

const u16 = (d, o) => (d[o] << 8) | d[o + 1];
const u32 = (d, o) => ((d[o] << 24) >>> 0) + ((d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]);

/** Reads `bits`-bit unsigned integers from `d`, starting at byte `start`. */
class Bits {
  constructor(d, start) {
    this.d = d;
    this.pos = start * 8;
  }
  read(bits) {
    if (bits === 0) return 0;
    let v = 0;
    let pos = this.pos;
    for (let left = bits; left > 0; ) {
      const byte = this.d[pos >> 3];
      const off = pos & 7;
      const take = Math.min(8 - off, left);
      v = v * (1 << take) + ((byte >> (8 - off - take)) & ((1 << take) - 1));
      left -= take;
      pos += take;
    }
    this.pos = pos;
    return v;
  }
  /** On to the next whole byte. */
  align() {
    this.pos = Math.ceil(this.pos / 8) * 8;
  }
}

/**
 * Every message in `buffer` (an ArrayBuffer of one or more GRIB2 messages):
 * [{ values (Float32Array), ni, nj, lat1, lon1, dlat, dlon }], degrees; NaN where missing.
 */
export function decodeGrib2(buffer) {
  const d = new Uint8Array(buffer);
  const out = [];
  let m = 0;
  while (m + 16 <= d.length) {
    if (d[m] !== 0x47 || d[m + 1] !== 0x52 || d[m + 2] !== 0x49 || d[m + 3] !== 0x42) throw new Error('not GRIB');
    if (d[m + 7] !== 2) throw new Error(`GRIB edition ${d[m + 7]}`);
    const length = u32(d, m + 8) * 2 ** 32 + u32(d, m + 12);
    if (m + length > d.length) throw new Error('GRIB message cut short');
    let o = m + 16;
    const msg = {};
    let rep = null;
    while (o < m + length - 4) {
      const len = u32(d, o);
      if (len < 5) throw new Error('GRIB section too short');
      const section = d[o + 4];
      if (section === 3) {
        const template = u16(d, o + 12);
        if (template !== 0) throw new Error(`grid template ${template}`);
        msg.ni = u32(d, o + 30);
        msg.nj = u32(d, o + 34);
        msg.lat1 = signed(d, o + 46, 4) / 1e6;
        msg.lon1 = signed(d, o + 50, 4) / 1e6;
        msg.dlon = u32(d, o + 63) / 1e6;
        msg.dlat = u32(d, o + 67) / 1e6;
        const scan = d[o + 71];
        if (scan & 0x40) msg.dlat = -msg.dlat; // (rows south to north)
        else msg.dlat = -Math.abs(msg.dlat); // (north to south, as GFS)
        if (scan & 0x80) msg.dlon = -msg.dlon;
      } else if (section === 5) {
        rep = { n: u32(d, o + 5), template: u16(d, o + 9), o };
      } else if (section === 6) {
        if (d[o + 5] !== 255) throw new Error('GRIB bitmaps not supported');
      } else if (section === 7) {
        msg.values = unpack(d, rep, o + 5);
      }
      o += len;
    }
    out.push(msg);
    m += length;
  }
  return out;
}

function unpack(d, rep, data) {
  const s = rep.o;
  const n = rep.n;
  const R = new DataView(d.buffer, d.byteOffset + s + 11, 4).getFloat32(0);
  const E = signed(d, s + 15, 2);
  const D = signed(d, s + 17, 2);
  const nbits = d[s + 19];
  const scaleE = 2 ** E;
  const scaleD = 10 ** -D;
  const values = new Float32Array(n);
  if (rep.template === 0) {
    const bits = new Bits(d, data);
    for (let i = 0; i < n; i++) values[i] = (R + bits.read(nbits) * scaleE) * scaleD;
    return values;
  }
  if (rep.template !== 2 && rep.template !== 3) throw new Error(`GRIB data template ${rep.template}`);
  const missingMode = d[s + 22];
  const ng = u32(d, s + 31);
  const widthRef = d[s + 35];
  const widthBits = d[s + 36];
  const lengthRef = u32(d, s + 37);
  const lengthInc = d[s + 41];
  const lastLength = u32(d, s + 42);
  const lengthBits = d[s + 46];
  let order = 0;
  let extra = 0;
  if (rep.template === 3) {
    order = d[s + 47];
    extra = d[s + 48];
  }
  // spatial differencing's first values and the least difference
  let o = data;
  const first = [];
  for (let i = 0; i < order; i++) (first.push(signed(d, o, extra)), (o += extra));
  const minDiff = order ? signed(d, o, extra) : 0;
  if (order) o += extra;
  const bits = new Bits(d, o);
  const refs = new Float64Array(ng);
  for (let g = 0; g < ng; g++) refs[g] = bits.read(nbits);
  bits.align();
  const widths = new Uint8Array(ng);
  for (let g = 0; g < ng; g++) widths[g] = widthRef + bits.read(widthBits);
  bits.align();
  const lengths = new Uint32Array(ng);
  for (let g = 0; g < ng; g++) lengths[g] = lengthRef + bits.read(lengthBits) * lengthInc;
  lengths[ng - 1] = lastLength;
  bits.align();
  const raw = new Float64Array(n);
  const missing = new Uint8Array(n);
  let k = 0;
  for (let g = 0; g < ng; g++) {
    const w = widths[g];
    const allOnes = 2 ** w - 1;
    const refMissing = refs[g] === 2 ** nbits - 1;
    for (let i = 0; i < lengths[g] && k < n; i++, k++) {
      const v = bits.read(w);
      if (missingMode && (w ? v === allOnes : refMissing)) missing[k] = 1;
      else raw[k] = refs[g] + v;
    }
  }
  // spatial differencing undone (over the values that aren't missing)
  if (order) {
    let a = 0; // (the last two non-missing values)
    let b = 0;
    let seen = 0;
    for (let i = 0; i < n; i++) {
      if (missing[i]) continue;
      let v;
      if (seen < order) v = first[seen];
      else if (order === 1) v = raw[i] + minDiff + b;
      else v = raw[i] + minDiff + 2 * b - a;
      a = b;
      b = v;
      raw[i] = v;
      seen++;
    }
  }
  for (let i = 0; i < n; i++) values[i] = missing[i] ? NaN : (R + raw[i] * scaleE) * scaleD;
  return values;
}
