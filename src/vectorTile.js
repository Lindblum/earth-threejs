// Mapbox Vector Tiles (protobuf), decoded: just what Layers → Buildings
// (buildingsMesh.js) and Layers → Location Markers (the tile worker's labels) need.

class Reader {
  constructor(bytes) {
    this.b = bytes;
    this.p = 0;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  varint() {
    let v = 0;
    let shift = 0;
    for (;;) {
      const byte = this.b[this.p++];
      // (past 2^31: multiply, since JavaScript's bit operations are 32-bit)
      v += shift < 28 ? (byte & 0x7f) << shift : (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return v;
      shift += 7;
    }
  }
  skip(type) {
    if (type === 0) this.varint();
    else if (type === 1) this.p += 8;
    else if (type === 2) {
      const n = this.varint(); // (read first: `this.p += this.varint()` would add to the p before it)
      this.p += n;
    }
    else if (type === 5) this.p += 4;
    else throw new Error(`protobuf: wire type ${type}`);
  }
  bytes() {
    const n = this.varint();
    const out = this.b.subarray(this.p, this.p + n);
    this.p += n;
    return out;
  }
  /** Each field of the message ending at `end`: f(field, wireType). */
  fields(end, f) {
    while (this.p < end) {
      const key = this.varint();
      const before = this.p;
      f(key >> 3, key & 7);
      if (this.p === before) this.skip(key & 7); // (not read: skipped)
    }
  }
}

const decoder = new TextDecoder();
export const zigzag = (n) => (n >>> 1) ^ -(n & 1);

function readValue(r, end) {
  let value = null;
  r.fields(end, (field, type) => {
    if (field === 1) value = decoder.decode(r.bytes());
    else if (field === 2) (value = r.view.getFloat32(r.p, true)), (r.p += 4);
    else if (field === 3) (value = r.view.getFloat64(r.p, true)), (r.p += 8);
    else if (field === 4 || field === 5) value = r.varint();
    else if (field === 6) value = zigzag(r.varint());
    else if (field === 7) value = r.varint() !== 0;
    else r.skip(type);
  });
  return value;
}

/**
 * The tile's layers named in `names`: { name: { extent, features: [{ props, type (1 point,
 * 2 line, 3 polygon), geometry (command integers) }] } } (those it has).
 */
export function readLayers(bytes, names) {
  const r = new Reader(bytes);
  const found = {};
  r.fields(bytes.length, (field, type) => {
    if (field !== 3 || type !== 2) return;
    const end = r.varint() + r.p; // (the length read first: then where it starts)
    const start = r.p;
    // the name first (it's usually first, but not necessarily)
    let name = null;
    r.fields(end, (f) => (f === 1 ? (name = decoder.decode(r.bytes())) : undefined));
    if (!names.includes(name) || found[name]) return void (r.p = end);
    r.p = start;
    const keys = [];
    const values = [];
    const raw = [];
    let extent = 4096;
    r.fields(end, (f, t) => {
      if (f === 3) keys.push(decoder.decode(r.bytes()));
      else if (f === 4) {
        const e = r.varint() + r.p; // (the length read first: then where it starts)
        values.push(readValue(r, e));
        r.p = e;
      } else if (f === 5) extent = r.varint();
      else if (f === 2) {
        const e = r.varint() + r.p; // (the length read first: then where it starts)
        const feature = { tags: [], geometry: [], type: 0 };
        r.fields(e, (ff, tt) => {
          if (ff === 2 || ff === 4) {
            const into = ff === 2 ? feature.tags : feature.geometry;
            if (tt === 2) {
              const pe = r.varint() + r.p; // (the length read first: then where it starts)
              while (r.p < pe) into.push(r.varint());
            } else into.push(r.varint());
          } else if (ff === 3) feature.type = r.varint();
          else r.skip(tt);
        });
        r.p = e;
        raw.push(feature);
      } else r.skip(t);
    });
    const features = raw.map((f) => {
      const props = {};
      for (let i = 0; i + 1 < f.tags.length; i += 2) props[keys[f.tags[i]]] = values[f.tags[i + 1]];
      return { props, type: f.type, geometry: f.geometry };
    });
    found[name] = { extent, features };
  });
  return found;
}

/** A point or line feature's geometry as its points: [x0, y0, x1, y1, ...] (tile units). */
export function points(geometry) {
  const out = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i < geometry.length; ) {
    const command = geometry[i] & 7;
    const count = geometry[i++] >> 3;
    if (command === 1 || command === 2) {
      for (let k = 0; k < count; k++) {
        x += zigzag(geometry[i++]);
        y += zigzag(geometry[i++]);
        out.push(x, y);
      }
    }
  }
  return out;
}
