import * as THREE from 'three';
import { MarkerFader, makeMarker } from './places.js';
import { inWindow, isWide, overlay } from './wideView.js';

// Map → Constellations: the figures and names, from public/data/constellations.json (made from
// d3-celestial's files), loaded the first time they're wanted. The names are drawn as the location markers
// are (places.js): the same sprites, the same size on screen however far zoomed, laid out every
// LAYOUT_EVERY frames, the most prominent constellations (`rank` 1 to 3) first, each kept only if
// it doesn't overlap one already kept, and fading in and out.

const LAYOUT_EVERY = 6;
const GAP_PX = 4;
const KEEP_SPRITES = 300; // (made, and not showing)
/** The constellations' names' styles, by rank (1 the most prominent). */
export const CONSTELLATION_STYLES = [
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

/** The names showing in the sky (each a SkyNames), for a click on one; none while they can't be seen. Set by SkyLayer.jsx. */
export const skyNames = { shown: [] };
/** The name in the sky world ray `ray` is on: { name, lat, lon (rad: declination, right ascension), distance }, or null. */
export function skyNameAt(ray) {
  for (const names of skyNames.shown) {
    const found = names.at(ray);
    if (found) return found;
  }
  return null;
}

const _world = new THREE.Vector3();
const _ndc = new THREE.Vector3();

export class SkyNames {
  /**
   * `names`, the ones to keep first at the start: [{ name, at (THREE.Vector3, in the group's frame), style (places.js
   * makeMarker's), reach (shown only this near its stars or nearer: 1 is the sky's middle; none: always), distance
   * (how near a click on it flies) }]; `prepare(sprite)`: made to draw with the sky.
   */
  constructor(names, prepare) {
    this.names = names;
    this.prepare = prepare;
    this.group = new THREE.Group();
    this.group.name = 'skyNames';
    overlay(this.group, 0);
    this.shown = [];
    this.boxes = []; // (where they are on the screen, px)
    this.fader = new MarkerFader(this.group);
    this.frame = 0;
  }

  /** Per frame, while they show, the group's parents placed: `camera`; `height`, the view's (px); `near`, how far the sky's wall is (1: from its middle); `others`, names already there (SkyNames) to keep clear of. */
  update(camera, height, near = 1, others = null) {
    if (this.frame++ % LAYOUT_EVERY === 0) this.layout(camera, height * (camera.aspect || 1), height, near, others?.boxes ?? []);
    const perPx = 1 / ((height / 2) * Math.abs(camera.projectionMatrix.elements[5] || 1)); // (radians a pixel)
    this.perPx = perPx;
    this.camera = camera;
    this.height = height;
    this.fader.step(this.shown, (m) => m.sprite.scale.set(m.w * perPx, m.h * perPx, 1));
  }

  layout(camera, width, height, near, taken) {
    this.group.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    const boxes = [...taken];
    const shown = [];
    for (const m of this.names) {
      if (m.reach < near * 0.999) continue;
      _world.copy(m.at).applyMatrix4(this.group.matrixWorld);
      if (!inWindow(_world, camera, _ndc)) continue;
      if (isWide() && this.covered?.(_world)) continue; // (drawn over the bent view: not over the ground)
      if (!m.sprite) {
        Object.assign(m, makeMarker({ name: m.name, style: m.style }));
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
    this.boxes = boxes.slice(taken.length);
    this.housekeep();
  }

  /** Sprites past KEEP_SPRITES (least recently shown first) let go. */
  housekeep() {
    for (const m of this.shown) m.lastShown = this.frame;
    const made = this.names.filter((m) => m.sprite && m.sprite.parent !== this.group);
    if (made.length <= KEEP_SPRITES) return;
    made.sort((a, b) => a.lastShown - b.lastShown);
    for (const m of made.slice(0, made.length - KEEP_SPRITES)) this.freeSprite(m);
  }

  freeSprite(m) {
    this.group.remove(m.sprite);
    m.sprite.material.map.dispose();
    m.sprite.material.dispose();
    m.sprite = null;
  }

  /** Its name world ray `ray` is on (as skyNameAt), or null. */
  at(ray) {
    if (!this.camera) return null;
    if (isWide()) return this.atBent(ray);
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    for (const m of this.shown) {
      const to = _world.copy(m.at).applyMatrix4(this.group.matrixWorld).sub(ray.origin).normalize();
      const along = to.dot(ray.direction);
      if (along < 0.5) continue;
      const off = _ndc.copy(ray.direction).divideScalar(along).sub(to);
      const x = off.dot(right) / this.perPx + m.anchorX;
      if (x < -GAP_PX || x > m.w + GAP_PX || Math.abs(off.dot(up)) / this.perPx > m.h / 2 + GAP_PX) continue;
      return this.found(m);
    }
    return null;
  }

  /** As `at`, in a bent view (wideView.js): on the screen, where the names are laid out. */
  atBent(ray) {
    const { camera, height } = this;
    if (!inWindow(_world.copy(ray.origin).addScaledVector(ray.direction, 1e5), camera, _ndc)) return null;
    const px = (_ndc.x * height * camera.aspect) / 2;
    const py = (_ndc.y * height) / 2;
    for (const m of this.shown) {
      if (!inWindow(_world.copy(m.at).applyMatrix4(this.group.matrixWorld), camera, _ndc)) continue;
      const x = px - (_ndc.x * height * camera.aspect) / 2 + m.anchorX;
      if (x < -GAP_PX || x > m.w + GAP_PX || Math.abs(py - (_ndc.y * height) / 2) > m.h / 2 + GAP_PX) continue;
      return this.found(m);
    }
    return null;
  }

  found(m) {
    const p = m.at.clone().normalize();
    return { name: m.name, distance: m.distance, lat: Math.asin(p.z), lon: Math.atan2(p.y, p.x) };
  }

  dispose() {
    this.fader.clear();
    this.shown = [];
    for (const m of this.names) if (m.sprite) this.freeSprite(m);
  }
}
