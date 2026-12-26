import * as THREE from 'three';
import { BODIES } from './bodies.js';
import { overhead } from './lighting.js';

// The giant planets' rings, in their planet's equator: Saturn's from Cassini
// (its natural-colour sweeps of the lit and the unlit side, about 6 km a
// pixel, and its stellar occultations' optical depth, a sample a km), Uranus's
// from Voyager 2's radio occultations (0.5 km), Neptune's and Jupiter's from
// the PDS's tables of them: public/data/rings, made by scripts/make-rings.py.
//
// Each planet's profile is one long row of samples along the radius (how
// bright, and how much light gets through straight up), folded into a texture
// 4096 wide, its halvings (each the mean of two) folded in after it: the
// shader reads the two halvings nearest a pixel's reach along the radius, so
// the rings keep every km close up and don't shimmer from afar.
//
// Drawn as a flat ring without the depth buffer: each pixel works out for
// itself whether the planet's in front of it (an ellipsoid), and whether it's
// in the planet's shadow. Saturn's cast theirs on it (RING_SHADOW_GLSL, in the
// planet's own shader). Two ways to be placed (SkyLayer.jsx): with the planet
// in the sky, or, when you're at the planet, round its globe.
//
// Saturn's show as photographed. The other three's are too dark or thin to be
// seen by eye, so they're brightened (`gain`, and `lift` < 1: the faint ones
// more), as the spacecraft's pictures of them are. Jupiter's least: truly some
// millionths as bright as the planet, here a wisp, showing best (its dust)
// with the Sun behind it. Left out: Saturn's thinnest
// (the E, G and Phoebe rings) and the Uranian Nu and Mu.

const WIDTH = 4096;
const SEGMENTS = 256;

/** inner (km), step (km a sample), count, as make-rings.py's; dust: how much brighter with the Sun behind them (fine dust scatters forward). */
export const RINGS = {
  saturn: { inner: 66900, step: 1, count: 73801, unlit: true, tint: [1, 1, 1], gain: 1.15, unlitGain: 0.45, lift: 1, dust: 0, shadow: true },
  uranus: { inner: 37000, step: 0.5, count: 29000, tint: [0.86, 0.88, 0.92], gain: 0.6, unlitGain: 0.35, lift: 0.75, dust: 1 },
  neptune: { inner: 40500, step: 1, count: 23000, tint: [1, 0.86, 0.74], gain: 0.3, unlitGain: 0.3, lift: 0.5, dust: 2, arcs: true },
  jupiter: { inner: 92000, step: 16, count: 8375, tint: [1, 0.8, 0.62], gain: 0.008, unlitGain: 0.008, lift: 0.9, dust: 8 },
};
export const RINGED = Object.keys(RINGS);

/** Where `id`'s rings begin and end (m from its centre), or null. */
export const ringSpan = (id) => (RINGS[id] ? [RINGS[id].inner * 1000, (RINGS[id].inner + RINGS[id].step * RINGS[id].count) * 1000] : null);

// Neptune's arcs in its Adams ring, as Voyager 2 found them (Porco 1991; the PDS's spacings): the first's inertial longitude
// at the epoch, carried on at their mean motion. (After decades that's good to some tens of degrees; the leading two have since faded.)
const ARCS = { radius: 62933, epoch: 2447757.0, lon: 251.88, rate: 820.112, spin: [249.978, 541.1397757], at: [[0, 9.6], [10.7, 3], [13.5, 4], [25.5, 4.1], [32.8, 1]] };
/** Their first's longitude in Neptune's own frame, now (rad). */
function arcLongitude(now) {
  const jd = now / 86400000 + 2440587.5;
  const deg = ARCS.lon + ARCS.rate * (jd - ARCS.epoch) - (ARCS.spin[0] + ARCS.spin[1] * (jd - 2451545));
  return (THREE.MathUtils.euclideanModulo(deg, 360) * Math.PI) / 180;
}

const SAMPLE_GLSL = /* glsl */ `
uniform vec4 ringLayout; // (inner km, km a sample, samples (a power of two), the coarsest halving)
uniform float ringRadiusKm; // (the planet's: positions are in its radii)
/** Texel \`i\` of halving \`level\` (each folded in after the last). */
vec4 ringTexel(highp sampler2D map, float level, float i) {
  int n = int(ringLayout.z);
  int l = int(level);
  int at = 2 * n - ((2 * n) >> l) + clamp(int(i), 0, (n >> l) - 1);
  return texelFetch(map, ivec2(at % ${WIDTH}, at / ${WIDTH}), 0);
}
vec4 ringLevel(highp sampler2D map, float level, float x) {
  float u = (x + 0.5) / exp2(level) - 0.5;
  float i = floor(u);
  return mix(ringTexel(map, level, i), ringTexel(map, level, i + 1.0), u - i);
}
/** The profile at \`km\` from the centre, over \`reach\` km. */
vec4 ringSample(highp sampler2D map, float km, float reach) {
  float x = (km - ringLayout.x) / ringLayout.y;
  float lod = clamp(log2(max(reach / ringLayout.y, 1.0)), 0.0, ringLayout.w - 1.0);
  float l = floor(lod);
  return mix(ringLevel(map, l, x), ringLevel(map, l + 1.0, x), lod - l);
}`;

/** For a planet's fragment shader: ringShade(p, sun), the share of the Sun's light its rings let through to point `p` (its own frame, in its radii; `sun` a unit vector there). */
export const RING_SHADOW_GLSL = /* glsl */ `
uniform highp sampler2D ringLit;
uniform float ringReady;
uniform float ringEnd;
${SAMPLE_GLSL}
float ringShade(vec3 p, vec3 sun) {
  float t = -p.z / (abs(sun.z) < 1e-4 ? 1e-4 : sun.z);
  float km = length(p.xy + t * sun.xy) * ringRadiusKm;
  float reach = fwidth(km);
  if (ringReady < 0.5 || t <= 0.0 || km < ringLayout.x || km > ringEnd) return 1.0;
  return pow(max(ringSample(ringLit, km, reach).a, 1e-4), 1.0 / max(abs(sun.z), 0.02));
}`;

const toLinear = new Float32Array(256).map((_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
const toSrgb = (v) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

/** A picture's bytes (RGBA), as they are. */
async function pixels(name) {
  const r = await fetch(`${import.meta.env.BASE_URL}data/rings/${name}.png`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const bitmap = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

/** The profile (`colour`'s bytes, `through`'s as alpha) and its halvings, folded into one texture. */
function foldedTexture(colour, through, count, n) {
  const rows = Math.ceil((2 * n) / WIDTH);
  const data = new Uint8Array(WIDTH * rows * 4);
  let level = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const k = i * 4;
    const inside = i < count;
    for (let c = 0; c < 3; c++) level[k + c] = inside ? toLinear[colour[k + c]] : 0;
    level[k + 3] = inside ? through[k] / 255 : 1;
  }
  let at = 0;
  for (let size = n; size >= 1; size >>= 1) {
    for (let i = 0; i < size * 4; i++) data[at++] = i % 4 === 3 ? Math.round(level[i] * 255) : toSrgb(level[i]);
    const half = new Float32Array((size >> 1) * 4);
    for (let i = 0; i < size >> 1; i++) for (let c = 0; c < 4; c++) half[i * 4 + c] = (level[i * 8 + c] + level[i * 8 + 4 + c]) / 2;
    level = half;
  }
  const texture = new THREE.DataTexture(data, WIDTH, rows, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true; // (read texel by texel: no filtering, no mipmaps)
  return texture;
}

const made = new Map(); // planet id -> its uniforms, shared by its rings and its own shadowed shaders

/** `id`'s rings' uniforms (their textures filled in once loadRings has them). */
export function ringUniforms(id) {
  let u = made.get(id);
  if (!u) {
    const { inner, step, count } = RINGS[id];
    const n = 2 ** Math.ceil(Math.log2(count));
    u = {
      ringLit: { value: null },
      ringUnlit: { value: null },
      ringReady: { value: 0 },
      ringEnd: { value: inner + step * (count - 1) },
      ringLayout: { value: new THREE.Vector4(inner, step, n, Math.log2(n)) },
      ringRadiusKm: { value: BODIES[id].radius / 1000 },
    };
    made.set(id, u);
  }
  return u;
}

const asked = new Set();
/** Loads `id`'s rings, the first time they're wanted. */
export function loadRings(id) {
  if (asked.has(id)) return;
  asked.add(id);
  const u = ringUniforms(id);
  const { count, unlit } = RINGS[id];
  const n = u.ringLayout.value.z;
  Promise.all([pixels(`${id}-lit`), pixels(`${id}-through`), unlit ? pixels(`${id}-unlit`) : null])
    .then(([lit, through, dark]) => {
      u.ringLit.value = foldedTexture(lit, through, count, n);
      u.ringUnlit.value = dark ? foldedTexture(dark, through, count, n) : u.ringLit.value;
      u.ringReady.value = 1;
    })
    .catch((e) => {
      console.warn(`[earth] ${id}'s rings failed:`, e?.message ?? e);
      setTimeout(() => asked.delete(id), 10000); // (asked again)
    });
}

/** `id`'s rings: a flat ring in its own frame (z its north pole), in its radii. Placed by placeRings. */
export function ringsMesh(id) {
  const r = RINGS[id];
  const R = BODIES[id].radius / 1000;
  // (the outer edge's straight pieces kept outside the last ring; the inner's inside the first)
  const inner = (r.inner / R) * Math.cos(Math.PI / SEGMENTS);
  const outer = (r.inner + r.step * r.count) / R / Math.cos(Math.PI / SEGMENTS);
  const material = new THREE.ShaderMaterial({
    name: `Rings-${id}`,
    uniforms: {
      ...ringUniforms(id),
      toLocal: { value: new THREE.Matrix4() },
      overhead,
      sunLocal: { value: new THREE.Vector3(1, 0, 0) },
      squash: { value: 1 / (1 - (BODIES[id].flattening ?? 0)) },
      tint: { value: new THREE.Vector3(...r.tint) },
      look: { value: new THREE.Vector4(r.gain, r.unlitGain, r.lift, r.dust) },
      arcsFrom: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vP;
      void main() {
        vP = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position.z = gl_Position.w * 0.999999;
      }`,
    fragmentShader: /* glsl */ `
      uniform highp sampler2D ringLit;
      uniform highp sampler2D ringUnlit;
      uniform float ringEnd;
      uniform mat4 toLocal;
      uniform vec3 sunLocal;
      uniform float overhead; // 1: Layers → Lighting: Overhead: both sides lit, no shadow
      uniform float squash; // (the planet's flattening, undone along z)
      uniform vec3 tint;
      uniform vec4 look; // (gain, the unlit side's, lift, dust)
      uniform float arcsFrom;
      varying vec3 vP;
      ${SAMPLE_GLSL}
      /** How near the way from \`p\` along \`d\` (to its end, or on for ever) comes to the planet's centre (1: its surface). */
      float passes(vec3 p, vec3 d, float end) {
        p.z *= squash;
        d.z *= squash;
        float t = clamp(-dot(p, d) / dot(d, d), 0.0, end);
        return length(p + t * d);
      }
      void main() {
        float km = length(vP.xy) * ringRadiusKm;
        float reach = max(fwidth(km), 1e-3);
        if (km < ringLayout.x || km > ringEnd) discard;
        vec3 eye = (toLocal * vec4(cameraPosition, 1.0)).xyz;
        vec3 toEye = eye - vP;
        if (passes(vP, toEye, 1.0) < 1.0) discard; // (behind the planet)
        bool lit = overhead > 0.5 || eye.z * sunLocal.z > 0.0;
        vec4 s = ringSample(ringLit, km, reach);
        vec3 c = lit ? s.rgb : ringSample(ringUnlit, km, reach).rgb;
        c = tint * pow(c, vec3(look.z)) * (lit ? look.x : look.y);
        vec3 away = normalize(toEye);
        c *= 1.0 + (1.0 - overhead) * look.w * pow(max(-dot(away, sunLocal), 0.0), 6.0);
        ${
          r.arcs
            ? `if (abs(km - ${ARCS.radius}.0) < max(60.0, reach * 1.5)) {
          float lon = degrees(atan(vP.y, vP.x) - arcsFrom);
          ${ARCS.at.map(([at, wide]) => `c *= 1.0 + 2.5 * (1.0 - smoothstep(0.8, 1.2, abs(mod(lon - ${at.toFixed(1)} + 180.0, 360.0) - 180.0) / ${(wide / 2).toFixed(2)}));`).join('\n          ')}
        }`
            : ''
        }
        c *= max(overhead, smoothstep(0.997, 1.003, passes(vP, sunLocal, 1e6))); // (the planet's shadow)
        float through = pow(max(s.a, 1e-4), 1.0 / max(abs(away.z), 0.01));
        gl_FragColor = vec4(c, 1.0 - through); // (what the ring sends, over what comes through it)
        #include <colorspace_fragment>
      }`,
    side: THREE.DoubleSide,
    transparent: false, // (in the opaque list, by renderOrder, as the sky's other things)
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(new THREE.RingGeometry(inner, outer, SEGMENTS, 1), material);
  mesh.name = `rings-${id}`;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.raycast = () => {};
  mesh.userData.id = id;
  return mesh;
}

/** Puts `mesh` (a child of the scene itself) where its planet is: `matrix`, from the planet's frame in its radii into the world; `sun`: the Sun's direction in the planet's frame. */
export function placeRings(mesh, matrix, sun) {
  const u = mesh.material.uniforms;
  mesh.matrix.copy(matrix);
  mesh.matrixWorldNeedsUpdate = true;
  u.toLocal.value.copy(matrix).invert();
  u.sunLocal.value.copy(sun);
  if (RINGS[mesh.userData.id].arcs) u.arcsFrom.value = arcLongitude(Date.now());
}
