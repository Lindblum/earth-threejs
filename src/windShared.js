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

export const windUniforms = {
  windField: { value: NO_WIND },
  windGrid: { value: new THREE.Vector2(1, 1) },
  windLevels: { value: 1 },
  windTime: { value: 0 },
  windFreq: { value: 1 }, // the finer of the pattern's two octaves, per km...
  windBlend: { value: 0 }, // ...and how much of twice that's shown (0 to 1)
  windDrift: { value: 0 }, // km the pattern travels a second per m/s of wind
  windGroundOn: { value: 0 }, // the 10 m wind on the ground, 0 to 1 (0: off)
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
vec4 windAt(vec2 uv, float level) {
  float s = uv.x - 0.5 + 0.5 / windGrid.x;
  float t = (uv.y * (windGrid.y - 1.0) + 0.5) / windGrid.y;
  return texture(windField, vec3(s, t, (level + 0.5) / windLevels));
}
float windHash(ivec3 c) {
  uvec3 u = uvec3(c) * uvec3(1597334673u, 3812015801u, 2798796415u);
  uint h = (u.x ^ u.y ^ u.z) * 1597334677u;
  h ^= h >> 16;
  h *= 2246822519u;
  h ^= h >> 13;
  return float(h) * (1.0 / 4294967295.0);
}
float windNoise(vec3 q) {
  vec3 i = floor(q);
  vec3 f = q - i;
  vec3 s = f * f * (3.0 - 2.0 * f);
  ivec3 c = ivec3(i);
  float x00 = mix(windHash(c), windHash(c + ivec3(1, 0, 0)), s.x);
  float x10 = mix(windHash(c + ivec3(0, 1, 0)), windHash(c + ivec3(1, 1, 0)), s.x);
  float x01 = mix(windHash(c + ivec3(0, 0, 1)), windHash(c + ivec3(1, 0, 1)), s.x);
  float x11 = mix(windHash(c + ivec3(0, 1, 1)), windHash(c + ivec3(1, 1, 1)), s.x);
  return mix(mix(x00, x10, s.y), mix(x01, x11, s.y), s.z);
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
float windWaves(vec3 pKm, vec3 flow, float seed) {
  return mix(windOctave(pKm, flow, seed, windFreq), windOctave(pKm, flow, seed, windFreq * 2.0), windBlend);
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
  vec3 up = normalize(ecef);
  vec3 east = normalize(vec3(-up.y, up.x, 0.0) + vec3(1e-6, 0.0, 0.0));
  vec3 north = cross(up, east);
  float waves = windWaves(ecef / 1000.0, east * w.x + north * w.y, seed);
  // a faint veil where it blows, the waves brighter in it
  float a = smoothstep(1.0, 22.0, speed) * (0.12 + 0.88 * waves);
  return vec4(pow(windRamp(w.w), vec3(2.2)), a);
}
`;
