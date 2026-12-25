import * as THREE from 'three';
import { MarkerFader, makeMarker, measureMarker, outgrown } from './places.js';
import { fromRaDec } from './sky.js';
import { inWindow, isWide, overlay } from './wideView.js';

// Layers → Constellations: the figures and names, from public/data/constellations.json (made from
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

/** public/data/constellations.json: { names: [[name, ra, dec (degrees, J2000), rank]], lines: [ra0, dec0, ra1, dec1, …], figures: [[name's index, how many of the lines are its]] }. */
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
      if (outgrown(m)) this.freeSprite(m);
      const { w, h, anchorX } = m.sprite ? m : measureMarker(m);
      const x = ((_ndc.x + 1) / 2) * width;
      const y = ((1 - _ndc.y) / 2) * height;
      const box = { x0: x - anchorX - GAP_PX, y0: y - h / 2 - GAP_PX, x1: x - anchorX + w + GAP_PX, y1: y + h / 2 + GAP_PX };
      if (boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue;
      boxes.push(box);
      if (!m.sprite) {
        Object.assign(m, makeMarker({ name: m.name, style: m.style }));
        m.sprite.position.copy(m.at);
        this.prepare(m.sprite);
      }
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

const DEG = Math.PI / 180;
const AT_STAR = Math.cos(0.05 * DEG); // a line's end is at a star this near it in the sky, the brightest of them
const NAKED_EYE = 7; // (the faintest looked for, from the Sun)
const NAMED_OVER = 0.09; // a figure's named while it's wider than this, seen from where you are (its middle's reach over how far that is)
// (light years from the Sun, log10) the figures fade out as they shrink to a knot round the Sun
const FADE_LY = [1.7, 3.2];

/**
 * The figures among the 3D stars (starCloud.js), each line from star to star where they really are, so from
 * the Sun they look as they do in the sky, and from elsewhere come apart. `data`: loadConstellations';
 * `stars`: the cloud's { at (light years), mag (absolute) }; `material`: the lines', with uniforms `eye`, `scale`, `opacity`.
 */
export class FiguresAmongStars {
  constructor(data, stars, material, order, prepare) {
    this.group = new THREE.Group();
    this.group.name = 'figuresAmongStars';
    this.opacity = material.uniforms.opacity.value;
    const starAt = starFinder(stars);
    const positions = [];
    const named = [];
    let next = 0;
    this.missed = 0; // (lines with no star at an end: left out)
    for (const [index, count] of data.figures) {
      const reach = [];
      for (const end = next + 4 * count; next < end; next += 4) {
        const a = starAt(data.lines[next], data.lines[next + 1]);
        const b = starAt(data.lines[next + 2], data.lines[next + 3]);
        if (!a || !b) {
          this.missed++;
          continue;
        }
        positions.push(...a, ...b);
        reach.push(a, b);
      }
      if (!reach.length) continue;
      // its name: where the sky has it, as far as the middle one of its stars
      const [name, ra, dec, rank] = data.names[index];
      const far = reach.map((p) => p.length()).sort((p, q) => p - q);
      const ly = fromRaDec(ra * DEG, dec * DEG, new THREE.Vector3()).multiplyScalar(far[far.length >> 1]);
      const wide = reach.map((p) => p.distanceTo(ly)).sort((p, q) => p - q);
      named.push({ name, ly, rank, wide: wide[wide.length >> 1], style: CONSTELLATION_STYLES[rank - 1], at: new THREE.Vector3() });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.lines = new THREE.LineSegments(geometry, material);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = order;
    this.lines.raycast = () => {};
    this.all = named.sort((a, b) => a.rank - b.rank);
    this.names = new SkyNames([], prepare);
    // (a click on one: back to the Sun, to see it as it looks from there)
    this.names.found = (m) => ({ name: m.name, lat: Math.asin(m.ly.z / m.ly.length()), lon: Math.atan2(m.ly.y, m.ly.x) });
    this.group.add(this.lines, this.names.group);
  }

  /** Per frame, its group turned to the stars and stood at the viewer: seen from `eye` (light years), drawn at `scale` (world m a light year); `camera`; `height`, the view's (px). */
  update(eye, scale, camera, height) {
    const u = this.lines.material.uniforms;
    const left = 1 - THREE.MathUtils.smoothstep(Math.log10(Math.max(1, eye.length())), ...FADE_LY);
    u.eye.value.copy(eye);
    u.scale.value = scale;
    u.opacity.value = this.opacity * left;
    this.group.visible = left > 0.01;
    if (!this.group.visible) return;
    this.names.fader.dim = left;
    this.names.names = this.all.filter((m) => m.wide > NAMED_OVER * m.ly.distanceTo(eye));
    for (const m of this.all) {
      m.at.copy(m.ly).sub(eye).multiplyScalar(scale);
      m.sprite?.position.copy(m.at);
    }
    this.names.update(camera, height);
  }

  dispose() {
    this.names.names = this.all;
    this.names.dispose();
    this.lines.geometry.dispose();
    this.lines.material.dispose();
  }
}

/** (ra, dec) (degrees) -> the star there, where it really is (light years), or null. */
function starFinder({ at, mag }) {
  const bright = [];
  for (let i = 1; i < mag.length; i++) { // (the first's the Sun)
    const p = new THREE.Vector3().fromArray(at, 3 * i);
    const seen = mag[i] + 5 * Math.log10(p.length() / 32.61564);
    if (seen < NAKED_EYE) bright.push({ p, way: p.clone().normalize(), seen });
  }
  const found = new Map();
  const v = new THREE.Vector3();
  return (ra, dec) => {
    const key = `${ra},${dec}`;
    if (found.has(key)) return found.get(key);
    fromRaDec(ra * DEG, dec * DEG, v);
    let best = null;
    for (const s of bright) if (s.way.dot(v) > AT_STAR && !(s.seen >= best?.seen)) best = s;
    found.set(key, best?.p ?? null);
    return best?.p ?? null;
  };
}
