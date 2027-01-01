import * as THREE from 'three';

// The Performance panel's Tile Loading: of the tiles this view has needed that weren't there yet, how
// many are now. Counted from nothing each time you move, turn or zoom, so nothing loaded for where you
// were is in it. Images that aren't tiles of the ground count as tiles do (ImageLoads): the clouds', now and a time-lapse's
// every frame, and the Sun's.

const TURN = { window: 1, xr: 5 }; // degrees turned that make another view (a head's never still)…
const MOVE = { window: 0.01, xr: 0.1 }; // ...or moved, of your height over the ground (zoomed too)
const FULL_MS = 1000; // everything loaded this long: what comes next is counted by itself
const _way = new THREE.Vector3();

/** Further than `by` from where `f` was: over the ground, or up or down by both the eye and its height (the ground itself rises and sinks a little as finer tiles come, and you with it). */
function moved(f, eye, height, by) {
  if (f.eye.distanceTo(eye) <= by) return false;
  return Math.abs(f.height - height) > by || f.eye.angleTo(eye) * eye.length() > by;
}

/** What images are at, each its own object, as a tile's: { state: 'loading', 'ready', or 'failed' (none, or not to be had) }. */
export class ImageLoads {
  constructor() {
    this.images = new Map();
  }
  /** The one for `key`, now at `state`. */
  at(key, state) {
    let image = this.images.get(key);
    if (!image) {
      if (this.images.size > 1000) this.images.clear();
      this.images.set(key, (image = { state }));
    }
    image.state = state;
    return image;
  }
}

export class ViewLoad {
  constructor() {
    this.from = null; // the view counted from: { body, eye, height, way, fov }
    this.missing = new Set(); // the tiles needed, not loaded yet
    this.done = 0;
    this.views = 0; // (counts begun)
    this.fullSince = null;
  }

  /**
   * Per frame: at `body`, the eye at `eye` (its frame), `height` over the ground, facing `way`; `needed`: the tiles
   * this view needs that aren't loaded ({ state }).
   */
  step({ body, eye, height, way, fov, xr }, needed, now) {
    const by = xr ? 'xr' : 'window';
    const f = this.from;
    if (!f || f.body !== body || f.fov !== fov || moved(f, eye, height, MOVE[by] * Math.max(height, 1e-12)) || f.way.angleTo(way) > TURN[by] * THREE.MathUtils.DEG2RAD) {
      this.from = { body, eye: eye.clone(), height, way: way.clone(), fov };
      this.views++;
      this.restart();
    }
    for (const tile of this.missing) {
      if (needed.has(tile)) continue;
      this.missing.delete(tile); // (loaded, or no longer needed)
      if (tile.state === 'ready' || tile.state === 'empty') this.done++;
    }
    for (const tile of needed) this.missing.add(tile);
    this.loading = this.missing.size;
    this.loaded = this.done;
    if (this.loading) this.fullSince = null;
    else if (now - (this.fullSince ??= now) > FULL_MS) this.restart();
  }

  restart() {
    this.missing.clear();
    this.done = 0;
    this.loaded = 0;
  }

  /** 0 to 1: 1 with nothing to load. */
  get share() {
    return this.loading ? this.loaded / (this.loaded + this.loading) : 1;
  }
}

/** Which way `camera` faces in the frame `inverse` (from the world) goes to. */
export const facing = (camera, inverse) => camera.getWorldDirection(_way).transformDirection(inverse);
