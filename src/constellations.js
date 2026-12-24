import * as THREE from 'three';
import { MarkerFader, makeMarker } from './places.js';

// Map → Constellations: the figures and names, from public/data/constellations.json (made from
// d3-celestial's files), loaded the first time they're wanted. The names are drawn as the location markers
// are (places.js): the same sprites, the same size on screen however far zoomed, laid out every
// LAYOUT_EVERY frames, the most prominent constellations (`rank` 1 to 3) first, each kept only if
// it doesn't overlap one already kept, and fading in and out.

const LAYOUT_EVERY = 6;
const GAP_PX = 4;
const STYLES = [
  { font: 'italic 600 14px', color: '#b7cbec', mark: null },
  { font: 'italic 500 13px', color: '#a9bfe0', mark: null },
  { font: 'italic 500 12px', color: '#9db3d6', mark: null },
];

/** public/data/constellations.json: { names: [[name, ra, dec (degrees, J2000), rank]], lines: [ra0, dec0, ra1, dec1, …] }. */
export const loadConstellations = () =>
  fetch(`${import.meta.env.BASE_URL}data/constellations.json`).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  });

const _world = new THREE.Vector3();
const _ndc = new THREE.Vector3();

export class ConstellationNames {
  /** `names`: [{ name, rank, at (THREE.Vector3, in the group's frame) }]; `prepare(sprite)`: made to draw with the sky. */
  constructor(names, prepare) {
    this.names = names.sort((a, b) => a.rank - b.rank);
    this.prepare = prepare;
    this.group = new THREE.Group();
    this.group.name = 'constellationNames';
    this.shown = [];
    this.fader = new MarkerFader(this.group);
    this.frame = 0;
  }

  /** Per frame, while they show, the group's parents placed: `camera`; `height`, the view's (px). */
  update(camera, height) {
    if (this.frame++ % LAYOUT_EVERY === 0) this.layout(camera, height * (camera.aspect || 1), height);
    const perPx = 1 / ((height / 2) * Math.abs(camera.projectionMatrix.elements[5] || 1)); // (radians a pixel)
    this.fader.step(this.shown, (m) => m.sprite.scale.set(m.w * perPx, m.h * perPx, 1));
  }

  layout(camera, width, height) {
    this.group.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    const boxes = [];
    const shown = [];
    for (const m of this.names) {
      _world.copy(m.at).applyMatrix4(this.group.matrixWorld);
      if (_ndc.copy(_world).applyMatrix4(camera.matrixWorldInverse).z > 0) continue; // (behind)
      _ndc.copy(_world).project(camera);
      if (Math.abs(_ndc.x) > 1.05 || Math.abs(_ndc.y) > 1.05) continue;
      if (!m.sprite) {
        Object.assign(m, makeMarker({ name: m.name, style: STYLES[m.rank - 1] }));
        m.sprite.position.copy(m.at);
        this.prepare(m.sprite);
      }
      const x = ((_ndc.x + 1) / 2) * width;
      const y = ((1 - _ndc.y) / 2) * height;
      const box = { x0: x - m.anchorX - GAP_PX, y0: y - m.h / 2 - GAP_PX, x1: x - m.anchorX + m.w + GAP_PX, y1: y + m.h / 2 + GAP_PX };
      if (boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue;
      boxes.push(box);
      shown.push(m);
    }
    this.fader.shift(this.shown, shown);
    this.shown = shown;
  }

  dispose() {
    this.fader.clear();
    this.shown = [];
    for (const m of this.names) {
      if (!m.sprite) continue;
      this.group.remove(m.sprite);
      m.sprite.material.map.dispose();
      m.sprite.material.dispose();
      m.sprite = null;
    }
  }
}
