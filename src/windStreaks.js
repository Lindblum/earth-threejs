import * as THREE from 'three';
import { NO_STREAKS, R_KM, WIND_GLSL, streakUniforms, windUniforms } from './windShared.js';

// Layers → Wind's streaks: for each height, a map of streaks along the wind's
// streamlines (line integral convolution: at each point, noise averaged along
// the streamline through it, forward and back, so it varies across the
// streamlines and hardly along them), drawn on the GPU into a texture.
//
// A map's laid out round the point beneath the viewer, as the layers' grid is
// (radialGrid.js): u round, v out, its rings further apart further off (log
// distance), so it's fine near and coarse far. Its noise is the Earth's own
// (anchored to it, not to the map), its cells as big as the map's own
// texels there, and no smaller than CELL_OF_DISTANCE of how far the eye is:
// so the streaks are about as fine on screen everywhere, and drawn again
// (the viewer gone on, or new wind) they come out the same where they were.
// Cell sizes go in whole octaves (powers of two km, two blended), so they're
// the same wherever the same size is used.
//
// Second channel: the same, from other noise: a value of each streak's own,
// to set its brightness' phase (windShared.js windLook).
//
// A map's drawn again only when it needs to be (the viewer's gone on a share
// of its height, or climbed or come down, or the wind's new), one a frame.

const SIZE = { full: [1024, 1024], light: [512, 512] }; // texels: round, out
const STEPS = { full: 24, light: 14 }; // along the streamline each way
const CELL_OF_DISTANCE = { full: 0.008, light: 0.016 }; // the noise's cell, at least, a share of the eye's distance
const MIN_CELL_KM = 0.02;
const OCTAVES = [-6, 9]; // the noise cells' sizes: 2^this km (anchored to the Earth, in this range)
const GAIN = 3.5; // the averaged noise's contrast, brought back up
const STEP = 0.5; // a step along the streamline, in cells
const INNER_OF_HEIGHT = 0.002; // the map's innermost ring: this share of the viewer's height...
const INNER_KM = [0.01, 50]; // ...within this
const MOVED = 0.25; // drawn again when the viewer's gone this share of their height (or 0.5 km) off its middle...
const CLIMBED = 0.2; // ...or their height's changed by this share

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const fragmentShader = (size, steps, cellOfDistance) => /* glsl */ `
precision highp float;
uniform float level;
uniform vec3 up;
uniform vec3 east;
uniform vec3 north;
uniform vec2 range;
uniform float eyeKm;
uniform float levelKm;
uniform vec3 anchor[${OCTAVES[1] - OCTAVES[0] + 1}];
varying vec2 vUv;
${WIND_GLSL}
const float R = ${R_KM.toFixed(1)};
// the wind's uv at point p (unit, ECEF): as radialGrid.js's
vec2 uvOf(vec3 p) {
  float lon = atan(p.y, p.x);
  float lat = atan(p.z, length(p.xy) * (1.0 - 0.00669438));
  return vec2((lon + 3.14159265) / 6.2831853, (1.5707963 - lat) / 3.14159265);
}
// the two noises at rel (km from the map's middle), cells 2^k km and twice that, blended by b
vec2 noiseAt(vec3 rel, int k, float c, float b) {
  vec3 q0 = rel / c + anchor[k - ${OCTAVES[0]}];
  vec3 q1 = rel / (2.0 * c) + anchor[k + 1 - ${OCTAVES[0]}];
  return vec2(
    mix(windNoise(q0), windNoise(q1), b),
    mix(windNoise(q0 + 11.3), windNoise(q1 + 11.3), b)
  );
}
void main() {
  float d = range.x * exp(vUv.y * range.y);
  float around = vUv.x * 6.2831853;
  vec3 side = cos(around) * east + sin(around) * north;
  vec3 p = cos(d / R) * up + sin(d / R) * side;
  // the noise's cells: the map's texels there, or a share of the eye's distance
  float texel = max(d * 6.2831853 / ${size[0]}.0, d * range.y / ${size[1]}.0);
  float cell = max(max(2.0 * texel, ${cellOfDistance.toFixed(4)} * length(vec2(d, levelKm - eyeKm))), ${MIN_CELL_KM.toFixed(3)});
  float o = clamp(log2(cell), ${OCTAVES[0]}.0, ${OCTAVES[1] - 1}.0 - 0.001);
  int k = int(floor(o));
  float c = exp2(float(k));
  float b = o - float(k);
  float ds = cell * ${STEP.toFixed(2)} / R; // (radians)
  vec2 sum = noiseAt((p - up) * R, k, c, b);
  float total = 1.0;
  for (int s = 0; s < 2; s++) {
    float sense = s == 0 ? 1.0 : -1.0;
    vec3 q = p;
    for (int i = 1; i <= ${steps}; i++) {
      vec4 w = windAt(uvOf(q), level);
      vec3 e = normalize(vec3(-q.y, q.x, 0.0) + vec3(1e-6, 0.0, 0.0));
      vec3 n = cross(q, e);
      vec3 v = e * w.x + n * w.y;
      float speed = length(v);
      if (speed < 0.05) break;
      q = normalize(q + v * (sense * ds / speed));
      float weight = 0.5 + 0.5 * cos(3.14159265 * float(i) / ${steps + 1}.0);
      sum += weight * noiseAt((q - up) * R, k, c, b);
      total += weight;
    }
  }
  vec2 streak = clamp(0.5 + (sum / total - 0.5) * ${GAIN.toFixed(1)}, 0.0, 1.0);
  gl_FragColor = vec4(streak, 0.0, 1.0);
}`;

const _anchor = new THREE.Vector3();

export class WindStreaks {
  /** `levels`: how many (the wind texture's, 0 the 10 m wind's); `heightsM`: theirs; `light`: smaller maps (headsets). */
  constructor(renderer, levels, heightsM, light) {
    this.renderer = renderer;
    const size = light ? SIZE.light : SIZE.full;
    this.heightsKm = heightsM.map((h) => h / 1000);
    this.material = new THREE.ShaderMaterial({
      name: 'WindStreaks',
      vertexShader,
      fragmentShader: fragmentShader(size, light ? STEPS.light : STEPS.full, light ? CELL_OF_DISTANCE.light : CELL_OF_DISTANCE.full),
      uniforms: {
        ...windUniforms,
        level: { value: 0 },
        up: { value: new THREE.Vector3() },
        east: { value: new THREE.Vector3() },
        north: { value: new THREE.Vector3() },
        range: { value: new THREE.Vector2(1, 1) },
        eyeKm: { value: 0 },
        levelKm: { value: 0 },
        anchor: { value: Array.from({ length: OCTAVES[1] - OCTAVES[0] + 1 }, () => new THREE.Vector3()) },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.scene = new THREE.Scene();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
    this.camera = new THREE.OrthographicCamera();
    // a map a level: the 10 m wind's in windUniforms (the ground's), the rest their own
    this.maps = Array.from({ length: levels }, (_, i) => {
      const target = new THREE.WebGLRenderTarget(size[0], size[1], { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
      target.texture.wrapS = THREE.RepeatWrapping;
      const uniforms = i === 0 ? windUniforms : streakUniforms();
      return { target, uniforms, stale: true, at: new THREE.Vector3(), hKm: -1, drawn: false };
    });
  }

  /** The level's uniforms (for its layer's material). */
  uniforms(i) {
    const u = this.maps[i].uniforms;
    return { windStreakMap: u.windStreakMap, windStreakUp: u.windStreakUp, windStreakEast: u.windStreakEast, windStreakNorth: u.windStreakNorth, windStreakRange: u.windStreakRange };
  }

  /** New wind: all drawn again. */
  invalidate() {
    for (const map of this.maps) map.stale = true;
  }

  /** Per frame: `v` the viewer (Globe.update's: ecef, h), `reachKm` the layers' (radialGrid.js's); draws at most one map, the one most out of date. */
  update(v, reachKm) {
    const hKm = Math.max(0, v.h / 1000);
    const at = _anchor.copy(v.ecef).normalize();
    let worst = null;
    let worstBy = 1;
    for (const map of this.maps) {
      const moved = map.at.angleTo(at) * R_KM / Math.max(0.5, hKm);
      const climbed = Math.abs(hKm - map.hKm) / Math.max(0.5, map.hKm);
      const by = map.stale ? Infinity : Math.max(moved / MOVED, climbed / CLIMBED);
      if (by >= worstBy && (!worst || by > worstBy)) {
        worst = map;
        worstBy = by;
      }
    }
    if (worst) this.draw(this.maps.indexOf(worst), v, hKm, reachKm);
  }

  draw(i, v, hKm, reachKm) {
    const map = this.maps[i];
    const u = this.material.uniforms;
    // the frame: round the point beneath the viewer, east and north there
    const up = u.up.value.copy(v.ecef).normalize();
    const east = u.east.value.set(-up.y, up.x, 0);
    if (east.lengthSq() < 1e-12) east.set(1, 0, 0);
    east.normalize();
    u.north.value.crossVectors(up, east);
    const inner = THREE.MathUtils.clamp(hKm * INNER_OF_HEIGHT, ...INNER_KM);
    const outer = Math.min(Math.PI * R_KM * 0.98, Math.max(inner * 2, reachKm * 1.1));
    u.range.value.set(inner, Math.log(outer / inner));
    u.level.value = i;
    u.eyeKm.value = hKm;
    u.levelKm.value = this.heightsKm[i];
    // the noise anchored to the Earth: each octave's lattice where the map's middle is (in doubles here, so it's exact there)
    const middle = up.clone().multiplyScalar(R_KM);
    u.anchor.value.forEach((a, j) => {
      const c = 2 ** (OCTAVES[0] + j);
      const period = 32; // (the noise texture's cells: windShared.js NOISE_CELLS)
      a.set(mod(middle.x / c, period), mod(middle.y / c, period), mod(middle.z / c, period));
    });

    const renderer = this.renderer;
    const xr = renderer.xr.enabled;
    const before = renderer.getRenderTarget();
    renderer.xr.enabled = false;
    renderer.setRenderTarget(map.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(before);
    renderer.xr.enabled = xr;

    // the layer reads it in this frame
    const m = map.uniforms;
    m.windStreakMap.value = map.target.texture;
    m.windStreakUp.value.copy(up);
    m.windStreakEast.value.copy(east);
    m.windStreakNorth.value.copy(u.north.value);
    m.windStreakRange.value.copy(u.range.value);
    map.at.copy(up);
    map.hKm = hKm;
    map.stale = false;
  }

  dispose() {
    for (const map of this.maps) {
      map.target.dispose();
      if (map.uniforms === windUniforms) windUniforms.windStreakMap.value = NO_STREAKS;
    }
    this.material.dispose();
    this.scene.children[0].geometry.dispose();
  }
}

const mod = (x, m) => ((x % m) + m) % m;
