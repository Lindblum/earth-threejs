import * as THREE from 'three';
import { RAIN } from './sources.js';
import { WGS84_A } from './geo.js';
import { ATMOSPHERE_GLSL, atmosphereUniforms } from './atmosphere.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, OVER_BLENDING, earthDepthUniforms } from './earthDepth.js';

// Layers → Precipitation: rain and snow falling now, as a haze from the ground
// up toward the clouds, from NOAA's GFS (its rate at the hour, whether it's
// snow, and the model's ground: see tileWorker.js rain).
//
// Drawn as thin shells, LAYERS_KM up, as the clouds are, but each a cap round
// the viewer out past the horizon (CAP: rings closer together toward the
// middle, so near the ground it lies close on it); each takes the haze
// of the air between it and the next, its light lost by the extinction
// measured in rain and snow (EXTINCTION: per km, from the rate), over the
// way the eye goes through it: looking down through rain, a veil; looking
// across it, much thicker, as rain far off is. The model's grid is 50 km, so
// its rate's broken up into cells (CELL_KM) and shafts (SHAFT_KM), the same
// in every shell, so seen from the side they hang as columns, drifting.
//
// It reaches up to TOP_KM over the model's ground, and fades out close above
// the ground drawn round the viewer (the clouds' capture of it: see
// groundCapture.js), so it meets hills without a hard line.

const LAYERS_KM = [0.1, 0.6, 1.1, 1.6, 2.1, 2.6, 3.1, 3.6];
const SPACING_KM = 0.5;
const TOP_KM = [2.2, 3.2]; // over the model's ground: thinning out between these
const MAX_MMH = 64; // (as the worker encodes the rate: log2(1 + mm/h) / log2(1 + this))
const GROUND_KM = 6; // (as it encodes the ground: 0 to 255 for 0 to this)
// light lost, per km, at R mm/h: k R^p (rain: Atlas's; snow, its water melted: far more, flakes being big and many)
const EXTINCTION = { rain: [0.25, 0.63], snow: [1.3, 0.7] };
const VEIL = 0.3; // of that, as a veil (drops scatter mostly forward: rain dims what's behind it less than its extinction)
const DOWN = 0.3; // looking straight down through it, this much of that (the cloud above's what shows)
const SHADE = { rain: 0.4, snow: 0.7 }; // the sunlight under the cloud it falls from
const GRAZING = 0.08; // the way through a shell at most 1 / this its thickness (looking along it)
const CELL_KM = 7;
const SHAFT_KM = 0.35;
const SHAFTS_FADE_KM = [15, 60]; // shafts faded out by this far off (they'd shimmer)
const NEAR_KM = [0.05, 0.5]; // a shell fades out this close round the eye
const AIR_STEPS = 4;
const CAP = { rings: 96, around: 192, past: 0.04 }; // past: rad beyond the viewer's horizon (the haze's own, 3.6 km up)
const COLOUR = { rain: [0.62, 0.66, 0.72], heavy: [0.42, 0.45, 0.5], snow: [0.9, 0.92, 0.95] };
const v3 = (c) => `vec3(${c.map((x) => x.toFixed(3)).join(', ')})`;

// position: (t, the ring: 0 in the middle to 1 at the edge; φ, round it)
const vertexShader = /* glsl */ `
${EARTH_DEPTH_PARS}
uniform mat3 capFrame; // (the viewer's east, north and up, in ECEF)
uniform float capAngle; // (rad: out to the edge)
uniform float layerKm;
varying vec3 vEcef;
varying vec3 vWorld;
const float A = ${WGS84_A.toFixed(1)};
const float E2 = 0.00669437999014;
void main() {
  float t = position.x;
  float theta = capAngle * t * t;
  vec3 dir = capFrame * vec3(sin(theta) * cos(position.y), sin(theta) * sin(position.y), cos(theta));
  float lon = atan(dir.y, dir.x);
  float lat = atan(dir.z, (1.0 - E2) * length(dir.xy)); // (the direction's geocentric latitude, made geodetic)
  // raised by how far its triangles' middles sag below the curve (so a shell low over the sea doesn't dip into it)
  float gap = max(2.0 * t * capAngle / ${CAP.rings}.0, 6.2831853 * sin(theta) / ${CAP.around}.0);
  float h = layerKm * 1000.0 + A * gap * gap / 4.0;
  float s = sin(lat);
  float n = A / sqrt(1.0 - E2 * s * s);
  vec3 p = vec3((n + h) * cos(lat) * cos(lon), (n + h) * cos(lat) * sin(lon), (n * (1.0 - E2) + h) * s);
  vEcef = p;
  vWorld = (modelMatrix * vec4(p, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  ${EARTH_DEPTH}
}
`;

/** A cap's grid: rings round its middle (see the vertex shader). */
function cap() {
  const { rings, around } = CAP;
  const positions = new Float32Array((1 + rings * (around + 1)) * 3);
  for (let r = 1, k = 3; r <= rings; r++)
    for (let a = 0; a <= around; a++, k += 3) {
      positions[k] = r / rings;
      positions[k + 1] = (a / around) * 2 * Math.PI;
    }
  const index = [];
  const at = (r, a) => (r === 0 ? 0 : 1 + (r - 1) * (around + 1) + a);
  for (let a = 0; a < around; a++) index.push(0, at(1, a), at(1, a + 1));
  for (let r = 1; r < rings; r++)
    for (let a = 0; a < around; a++) index.push(at(r, a), at(r + 1, a), at(r, a + 1), at(r, a + 1), at(r + 1, a), at(r + 1, a + 1));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(index);
  return geometry;
}

const fragmentShader = /* glsl */ `
uniform sampler2D map;
uniform vec2 grid;
uniform float time;
uniform sampler2D localGround;
uniform vec3 localCenter;
uniform vec3 localEast;
uniform vec3 localNorth;
uniform float localHalf;
uniform float localOn;
varying vec3 vEcef;
varying vec3 vWorld;
${ATMOSPHERE_GLSL}
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
void main() {
  // the model's cell: columns east from 0°, rows from the north pole to the south (both poles' rows)
  float lon = atan(vEcef.y, vEcef.x);
  float lat = atan(vEcef.z, 0.99330562 * length(vEcef.xy));
  vec4 m = texture2D(map, vec2(lon / 6.2831853 + 0.5 / grid.x, ((1.5707963 - lat) / 3.14159265 * (grid.y - 1.0) + 0.5) / grid.y));
  float mmh = exp2(m.r * ${Math.log2(1 + MAX_MMH).toFixed(4)}) - 1.0;
  if (mmh < 0.05) discard;
  vec3 up = normalize(vEcef);
  // broken into cells and shafts (where on the ground, so the same in every shell), drifting
  vec3 ground = up * 6371.0;
  vec3 drift = vec3(time * 0.004);
  float cells = noise(ground / ${CELL_KM.toFixed(1)} + drift * 0.1) * 0.65 + noise(ground / ${(CELL_KM / 2.7).toFixed(2)} - drift * 0.2) * 0.35;
  mmh *= mix(0.35, 1.5, smoothstep(0.2, 0.8, cells));
  vec3 p = atmoStretch(vEcef);
  float altitude = altitudeKm(p);
  // up to TOP_KM over the model's ground, and fading close above the ground drawn round the viewer
  float model = m.b * ${GROUND_KM.toFixed(1)};
  float top = 1.0 - smoothstep(model + ${TOP_KM[0].toFixed(2)}, model + ${TOP_KM[1].toFixed(2)}, altitude);
  vec2 at = 0.5 + 0.5 * vec2(dot(vEcef - localCenter, localEast), dot(vEcef - localCenter, localNorth)) / localHalf;
  vec4 local = texture2D(localGround, clamp(at, 0.0, 1.0));
  float edge = max(abs(at.x - 0.5), abs(at.y - 0.5));
  float drawn = localOn * smoothstep(0.5, 0.95, local.a) * (1.0 - smoothstep(0.4, 0.49, edge));
  float above = mix(1.0, smoothstep(0.02, 0.25, altitude - local.r / max(local.a, 1e-3)), drawn);
  // the eye's way: from here, through the air; and through the haze, as far as this shell's share of it goes
  vec3 toHere = mat3(ecefFromWorld) * (vWorld - cameraPosition) * (STRETCH / 1000.0);
  float distance = length(toHere);
  vec3 look = toHere / max(distance, 1e-9);
  float snow = m.g;
  vec2 k = mix(vec2(${EXTINCTION.rain[0].toFixed(3)}, ${EXTINCTION.rain[1].toFixed(3)}), vec2(${EXTINCTION.snow[0].toFixed(3)}, ${EXTINCTION.snow[1].toFixed(3)}), snow);
  float way = ${SPACING_KM.toFixed(2)} / max(abs(dot(look, up)), ${GRAZING.toFixed(3)});
  float a = (1.0 - exp(-k.x * pow(mmh, k.y) * way * ${VEIL.toFixed(2)})) * mix(1.0, ${DOWN.toFixed(2)}, abs(dot(look, up)));
  a *= smoothstep(0.05, 0.6, mmh); // (drizzle at the edges, faded in)
  // shafts, near enough to see
  float shafts = noise(ground / ${SHAFT_KM.toFixed(2)} + drift) * 0.7 + noise(ground / ${(SHAFT_KM / 2.3).toFixed(3)} - drift * 1.7) * 0.3;
  a *= mix(1.0, 0.25 + 1.5 * shafts, (1.0 - smoothstep(${SHAFTS_FADE_KM[0].toFixed(1)}, ${SHAFTS_FADE_KM[1].toFixed(1)}, distance)) * mix(0.8, 0.4, snow));
  a *= top * above * smoothstep(${NEAR_KM[0].toFixed(2)}, ${NEAR_KM[1].toFixed(2)}, distance);
  if (a < 0.002) discard;
  // grey, darker as it's heavier (under the storm), snow white; lit as the ground is
  vec3 colour = mix(mix(${v3(COLOUR.rain)}, ${v3(COLOUR.heavy)}, smoothstep(1.0, 20.0, mmh)), ${v3(COLOUR.snow)}, snow);
  vec3 L, T;
  atmosphere(atmoCamera(), look, distance, ${AIR_STEPS}, L, T);
  gl_FragColor = vec4(atmoOver(colour * mix(${SHADE.rain.toFixed(2)}, ${SHADE.snow.toFixed(2)}, snow) * sunlightAt(p, 0.0), L, T), min(a, 0.85));
  #include <colorspace_fragment>
}
`;

export class Rain {
  /** `ask(message)`: a tile worker job ({ id, promise }); `cancel(id)`; `localGround`: GroundCapture's uniforms; `light`: fewer shells and a coarser grid (headsets). */
  constructor(ask, cancel, localGround, light) {
    this.ask = ask;
    this.cancel = cancel;
    this.res = light ? '1p00' : '0p50';
    this.layers = light ? LAYERS_KM.filter((_, i) => i % 2 === 0) : LAYERS_KM;
    const spacing = SPACING_KM * (LAYERS_KM.length / this.layers.length);
    this.blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    this.blank.needsUpdate = true;
    this.shared = { map: { value: this.blank }, grid: { value: new THREE.Vector2(1, 1) }, time: { value: 0 }, capFrame: { value: new THREE.Matrix3() }, capAngle: { value: 1 } };
    const geometry = cap();
    this.group = new THREE.Group();
    this.group.name = 'rain';
    this.group.visible = false; // (until the data's in)
    this.materials = this.layers.map((km) => {
      const material = new THREE.ShaderMaterial({
        name: 'Rain',
        vertexShader,
        fragmentShader: fragmentShader.replace(`${SPACING_KM.toFixed(2)} / max(`, `${spacing.toFixed(2)} / max(`),
        uniforms: { ...this.shared, layerKm: { value: km }, ...atmosphereUniforms, ...localGround, ...earthDepthUniforms },
        transparent: false, // (drawn with the Earth: see earthDepth.js)
        ...OVER_BLENDING,
        depthWrite: false,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -8,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.raycast = () => {};
      this.group.add(mesh);
      return material;
    });
    this.status = 'Loading…';
    this.load();
    this.timer = setInterval(() => this.load(), RAIN.refreshS * 1000);
  }

  load() {
    if (this.job) return;
    this.job = this.ask({ type: 'rain', bucket: RAIN.bucket, res: this.res });
    this.job.promise.then(
      ({ ni, nj, data, run }) => {
        this.job = null;
        if (this.gone) return;
        const texture = new THREE.DataTexture(data, ni, nj);
        texture.magFilter = texture.minFilter = THREE.LinearFilter;
        texture.wrapS = THREE.RepeatWrapping;
        texture.needsUpdate = true;
        if (this.shared.map.value !== this.blank) this.shared.map.value.dispose();
        this.shared.map.value = texture;
        this.shared.grid.value.set(ni, nj);
        this.status = run;
        this.group.visible = true;
      },
      (e) => {
        this.job = null;
        if (this.gone || e?.name === 'AbortError') return;
        this.status = 'Unavailable';
        console.warn('[earth] precipitation unavailable:', e?.message ?? e);
      },
    );
  }

  /**
   * Per frame: `v` the viewer (Globe.update's). The shells drawn far to near
   * (after the clouds from under them, before them from above); returns how
   * far off the nearest shell is (m; Infinity if none showing).
   */
  update(v) {
    this.shared.time.value = performance.now() / 1000;
    // the caps: round the point under the viewer, out past their horizon
    const sl = Math.sin(v.lat);
    const cl = Math.cos(v.lat);
    const so = Math.sin(v.lon);
    const co = Math.cos(v.lon);
    this.shared.capFrame.value.set(-so, -sl * co, cl * co, co, -sl * so, cl * so, 0, cl, sl);
    this.shared.capAngle.value = Math.min(Math.PI / 2, Math.acos(WGS84_A / (WGS84_A + Math.max(0, v.h))) + CAP.past);
    const under = v.h < 4000;
    const order = this.layers.map((km, i) => i).sort((a, b) => Math.abs(v.h - this.layers[b] * 1000) - Math.abs(v.h - this.layers[a] * 1000));
    order.forEach((i, rank) => {
      const mesh = this.group.children[i];
      mesh.renderOrder = (under ? EARTH_ORDER.clouds + 10 : EARTH_ORDER.tiles + 2) + rank;
      this.materials[i].side = v.h > this.layers[i] * 1000 ? THREE.FrontSide : THREE.BackSide;
    });
    if (!this.group.visible) return Infinity;
    return Math.max(NEAR_KM[0] * 1000, Math.min(...this.layers.map((km) => Math.abs(v.h - km * 1000))));
  }

  dispose() {
    this.gone = true;
    clearInterval(this.timer);
    if (this.job) this.cancel(this.job.id);
    this.group.children[0]?.geometry.dispose();
    for (const mesh of this.group.children) mesh.material.dispose();
    if (this.shared.map.value !== this.blank) this.shared.map.value.dispose();
    this.blank.dispose();
  }
}
