import * as THREE from 'three';
import { SKY } from './bodies.js';

// The Sky (bodies.js SKY) as what's underfoot for the controls, as a WorldGlobe (moonGlobe.js) is at
// another world: the wall of its ball of stars, where a ray meets it. What's seen there is SkyLayer.jsx's
// (the Sky Map's tiles, or the skybox; the constellations; the worlds and the Sun).

/** The Sky Map's tiles, for Performance: { drawn, ready, loading, deepest }, and those in view not loaded yet (`needed`, as of `at`, ms). Kept by skyMap.js. */
export const skyStats = { drawn: 0, ready: 0, loading: 0, deepest: null, needed: [], at: -Infinity };

export class SkyWorld {
  constructor() {
    this.body = SKY;
    this.root = new THREE.Group(); // (nothing of its own to draw)
    this.nearest = 1;
    this.viewer = null;
    this.stats = skyStats;
    this.active = false;
  }


  setOptions() {}
  setActive(on) {
    this.active = on;
  }
  dispose() {}
  heightAt() {
    return 0;
  }
  surfaceAt() {
    return 0;
  }

  update(camera, pose, viewportHeight) {
    const { lat, lon } = pose.beneath;
    this.viewer = { ecef: pose.eye.clone(), lat, lon, h: pose.skyDistance, scale: pose.scale, pixelsPerRadian: (viewportHeight / 2) * Math.abs(camera.projectionMatrix.elements[5] || 1) };
  }

  /** Where world ray `ray` meets the sky's wall: { world, ecef (the stars' frame), lat, lon }. */
  raycast(ray, pose) {
    const at = pose.skyAlong(ray.direction);
    return { ecef: at, world: pose.toWorld(at), lat: Math.asin(THREE.MathUtils.clamp(at.z, -1, 1)), lon: Math.atan2(at.y, at.x) };
  }
}
