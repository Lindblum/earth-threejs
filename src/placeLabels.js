// Layers → Location Markers, off the page's thread (in the tile worker): a
// vector tile of OpenFreeMap's (OpenMapTiles' schema) read for its named
// places (`place`: countries, states, cities, towns, villages, islands…),
// peaks (`mountain_peak`, with their heights) and waters (`water_name`:
// oceans, seas, lakes, bays…), each as one point: a point feature's own, a
// line's middle point. Points in the tile's buffer (beyond its edges) are the
// neighbouring tile's to give, and left out, so none comes twice.

import { tileLat, tileLon } from './geo.js';
import { points, readLayers } from './vectorTile.js';

const LAYERS = { place: 'place', mountain_peak: 'peak', water_name: 'water' };

/** A name in Latin letters where there's one (English first), else the local one. */
const nameOf = (p) => p.name_en || p['name:en'] || p['name:latin'] || p.name_int || p.name || null;

/**
 * Tile (z, x, y)'s markers, from its bytes: [{ name, kind ('place' | 'peak' | 'water'), cls (its
 * class: city, town, sea, …), rank (lower: more important), capital, ele (m, peaks), iso (a country's two letters, else null), lat, lon (rad) }].
 */
export function placeLabels(bytes, z, x, y) {
  const layers = readLayers(bytes, Object.keys(LAYERS));
  const out = [];
  for (const [layerName, kind] of Object.entries(LAYERS)) {
    const layer = layers[layerName];
    if (!layer) continue;
    const e = layer.extent;
    for (const { props, type, geometry } of layer.features) {
      if (type !== 1 && type !== 2) continue;
      const name = nameOf(props);
      if (!name || props.class === 'saddle') continue; // (a pass, not a peak)
      const pts = points(geometry);
      if (!pts.length) continue;
      const i = Math.floor(pts.length / 4) * 2; // (a line's middle point; a point's own)
      const px = pts[i];
      const py = pts[i + 1];
      if (px < 0 || px >= e || py < 0 || py >= e) continue;
      out.push({
        name,
        kind,
        cls: props.class ?? kind,
        rank: Number(props.rank ?? 99),
        capital: Number(props.capital ?? 0),
        ele: props.ele != null ? Number(props.ele) : null,
        iso: props.class === 'country' && /^[A-Z]{2}$/.test(props.iso_a2 ?? '') ? props.iso_a2 : null, // (for its flag; Natural Earth's -99 left out)
        lat: tileLat(y + py / e, z),
        lon: tileLon(x + px / e, z),
      });
    }
  }
  return out;
}
