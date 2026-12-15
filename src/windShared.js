import * as THREE from 'three';

// Map → Wind, as the shaders see it: shared by the layers of air (wind.js)
// and the ground (the 10 m wind drawn on it: tileMaterial.js).
//
// The wind's a 3D texture (see tileWorker.js wind): x round from 0 degrees
// east, y from the north pole, z its levels; RGBA east, north, up (m/s) and
// the air's temperature (°C).
//
// It's drawn as waves: thin wavy lines (ridges of 3D value noise, so no seams
// or poles) carried along by the wind. The pattern's moved along the wind for
// PERIOD_S, then started again where it was, two of them half a period apart,
// each fading out as it's started again (a flow map's two phases), so it
// flows without stretching; where in its period each place is is set by a
// coarser noise, so the restarts don't all happen at once. Its size goes with
// the viewer's height, in whole octaves (two blended), so it doesn't slide as
// you climb (wind.js sets it each frame). The air's as opaque as the wind's
// strong, coloured by its temperature.

export const PERIOD_S = 3;
export const WIND_NIGHT = 0.2; // the air's light at night (lit by the Sun as the ground is, but kept in sight)

const blank = new THREE.Data3DTexture(new Uint16Array(4), 1, 1, 1);
blank.type = THREE.HalfFloatType;
blank.needsUpdate = true;
/** No wind (a still, 0 °C texel). */
export const NO_WIND = blank;

// The waves' noise, read from a texture rather than hashed per pixel (much
// cheaper, on headsets above all): smooth 3D value noise with NOISE_CELLS
// cells a side, wrapping, stored at NOISE_TEXELS texels a cell (so the GPU's linear
// filter between texels doesn't show its corners).
const NOISE_CELLS = 32;
const NOISE_TEXELS = 4; // a cell
const NOISE_N = NOISE_CELLS * NOISE_TEXELS;
function noiseTexture() {
  const C = NOISE_CELLS;
  const lattice = new Float32Array(C ** 3);
  for (let z = 0; z < C; z++)
    for (let y = 0; y < C; y++)
      for (let x = 0; x < C; x++) {
        let h = Math.imul(x, 1597334673) ^ Math.imul(y, 3812015801) ^ Math.imul(z, 2798796415);
        h = Math.imul(h, 1597334677);
        h ^= h >>> 16;
        h = Math.imul(h, 2246822519);
        h ^= h >>> 13;
        lattice[(z * C + y) * C + x] = (h >>> 0) / 4294967295;
      }
  // each texel's centre: its cell (and the next, wrapping) and how far across, faded
  const cell = new Int32Array(NOISE_N);
  const next = new Int32Array(NOISE_N);
  const fade = new Float32Array(NOISE_N);
  for (let i = 0; i < NOISE_N; i++) {
    const x = (i + 0.5) / NOISE_TEXELS;
    const t = x - Math.floor(x);
    cell[i] = Math.floor(x) % C;
    next[i] = (cell[i] + 1) % C;
    fade[i] = t * t * (3 - 2 * t);
  }
  const data = new Uint8Array(NOISE_N ** 3);
  let o = 0;
  for (let k = 0; k < NOISE_N; k++) {
    const z0 = cell[k] * C * C, z1 = next[k] * C * C, sz = fade[k];
    for (let j = 0; j < NOISE_N; j++) {
      const y0 = cell[j] * C, y1 = next[j] * C, sy = fade[j];
      for (let i = 0; i < NOISE_N; i++, o++) {
        const x0 = cell[i], x1 = next[i], sx = fade[i];
        const a = lattice[z0 + y0 + x0] + (lattice[z0 + y0 + x1] - lattice[z0 + y0 + x0]) * sx;
        const b = lattice[z0 + y1 + x0] + (lattice[z0 + y1 + x1] - lattice[z0 + y1 + x0]) * sx;
        const c = lattice[z1 + y0 + x0] + (lattice[z1 + y0 + x1] - lattice[z1 + y0 + x0]) * sx;
        const d = lattice[z1 + y1 + x0] + (lattice[z1 + y1 + x1] - lattice[z1 + y1 + x0]) * sx;
        const lo = a + (b - a) * sy;
        const hi = c + (d - c) * sy;
        data[o] = Math.round((lo + (hi - lo) * sz) * 255);
      }
    }
  }
  return noise3D(data, NOISE_N);
}
function noise3D(data, n) {
  const texture = new THREE.Data3DTexture(data, n, n, n);
  texture.format = THREE.RedFormat;
  texture.type = THREE.UnsignedByteType;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
const NO_NOISE = noise3D(new Uint8Array([128]), 1);

/** Makes the waves' noise texture, the first time the wind's shown (it takes a moment). */
export function makeWindNoise() {
  if (windUniforms.windNoiseTex.value === NO_NOISE) windUniforms.windNoiseTex.value = noiseTexture();
}

export const windUniforms = {
  windField: { value: NO_WIND },
  windGrid: { value: new THREE.Vector2(1, 1) },
  windLevels: { value: 1 },
  windTime: { value: 0 },
  windFreq: { value: 1 }, // the finer of the pattern's two octaves, per km...
  windBlend: { value: 0 }, // ...and how much of twice that's shown (0 to 1)
  windDrift: { value: 0 }, // km the pattern travels a second per m/s of wind
  windGroundOn: { value: 0 }, // the 10 m wind on the ground, 0 to 1 (0: off)
  windNoiseTex: { value: NO_NOISE }, // (until makeWindNoise)
};

const f = (x) => x.toFixed(3);

/**
 * - windAt(uv, level): (east, north, up, °C) at uv (as cloudShared.js's: u east from -180 degrees, v south from the north pole)
 * - windWaves(pKm, flow, seed): the wave pattern at pKm (ECEF, km), `flow` the wind (ECEF, m/s): 0 to 1
 * - windLook(uv, level, ecef, seed): the air's colour (linear) and opacity there
 */
export const WIND_GLSL = /* glsl */ `
precision highp sampler3D;
uniform sampler3D windField;
uniform vec2 windGrid;
uniform float windLevels;
uniform float windTime;
uniform float windFreq;
uniform float windBlend;
uniform float windDrift;
uniform float windGroundOn;
uniform sampler3D windNoiseTex;
vec4 windAt(vec2 uv, float level) {
  float s = uv.x - 0.5 + 0.5 / windGrid.x;
  float t = (uv.y * (windGrid.y - 1.0) + 0.5) / windGrid.y;
  return texture(windField, vec3(s, t, (level + 0.5) / windLevels));
}
// smooth value noise, 0 to 1, a cell a unit (from the texture: see noiseTexture)
float windNoise(vec3 q) {
  return texture(windNoiseTex, fract(q / ${NOISE_CELLS}.0)).r;
}
// thin lines along the noise's middle value
float windRidge(vec3 q) {
  return pow(1.0 - abs(2.0 * windNoise(q) - 1.0), 6.0);
}
// one octave of the pattern, \`freq\` waves per km: its two phases, staggered by a noise of its own size
float windOctave(vec3 pKm, vec3 flow, float seed, float freq) {
  float total = 0.0;
  float stagger = windNoise(pKm * freq * 0.15 + seed);
  for (int i = 0; i < 2; i++) {
    float t = fract(windTime / ${f(PERIOD_S)} + 0.5 * float(i) + stagger);
    vec3 q = pKm - flow * (windDrift * t * ${f(PERIOD_S)}) + seed;
    total += (1.0 - abs(2.0 * t - 1.0)) * windRidge(q * freq);
  }
  return total;
}
// two octaves blended: each the same at its size whichever pair it's in, so nothing jumps as the pair moves on
// (an octave not shown isn't worked out: wind.js keeps the blend at 0 or 1 most of the way through each octave)
float windWaves(vec3 pKm, vec3 flow, float seed) {
  float waves = 0.0;
  if (windBlend < 1.0) waves += (1.0 - windBlend) * windOctave(pKm, flow, seed, windFreq);
  if (windBlend > 0.0) waves += windBlend * windOctave(pKm, flow, seed, windFreq * 2.0);
  return waves;
}
// the air's temperature (°C): light blue cold, grey mild, orange warm (sRGB)
vec3 windRamp(float c) {
  if (c < -20.0) return vec3(0.42, 0.68, 1.0);
  if (c < 4.0) return mix(vec3(0.42, 0.68, 1.0), vec3(0.66, 0.83, 1.0), (c + 20.0) / 24.0);
  if (c < 11.0) return mix(vec3(0.66, 0.83, 1.0), vec3(0.8, 0.8, 0.82), (c - 4.0) / 7.0);
  if (c < 16.0) return vec3(0.8, 0.8, 0.82);
  if (c < 24.0) return mix(vec3(0.8, 0.8, 0.82), vec3(1.0, 0.62, 0.3), (c - 16.0) / 8.0);
  return mix(vec3(1.0, 0.62, 0.3), vec3(1.0, 0.42, 0.12), clamp((c - 24.0) / 10.0, 0.0, 1.0));
}
// (rgb linear, a opacity) of the air at uv, \`level\`, ECEF \`ecef\` (m)
vec4 windLook(vec2 uv, float level, vec3 ecef, float seed) {
  vec4 w = windAt(uv, level);
  float speed = length(w.xy);
  vec3 color = pow(windRamp(w.w), vec3(2.2));
  float veil = smoothstep(1.0, 22.0, speed);
  if (veil < 0.003) return vec4(color, 0.0); // (calm: no waves to work out)
  vec3 up = normalize(ecef);
  vec3 east = normalize(vec3(-up.y, up.x, 0.0) + vec3(1e-6, 0.0, 0.0));
  vec3 north = cross(up, east);
  float waves = windWaves(ecef / 1000.0, east * w.x + north * w.y, seed);
  // a faint veil where it blows, the waves brighter in it
  return vec4(color, veil * (0.12 + 0.88 * waves));
}
`;
