import * as THREE from 'three';
import { AURORA } from './sources.js';
import { ATMOSPHERE_GLSL, RG, atmosphereUniforms } from './atmosphere.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, earthDepthUniforms } from './earthDepth.js';
import { makeWindNoise, windUniforms } from './windShared.js';

// Layers → Auroras: the northern and southern lights as NOAA forecasts them for the next hour or so
// (sources.js AURORA: OVATION's chance of seeing them, 0 to 100, at each degree, from the solar wind
// measured upstream), as glowing air at the heights they're at: green from about 100 km, red above
// 200, a violet hem where they're strong.
//
// It's a ray-march through that layer, in one ball's shader: how bright each place is, is the
// forecast's, how it's broken into curtains made up (NOAA's grid's 100 km across): folds along the
// magnetic latitudes, wavering, with rays running up them. Fainter by day, from space (it's there,
// but far outshone), and not seen at all by day from the ground.

const BOTTOM = 92; // km: the layer...
const TOP = 340;
const STEPS = { full: 30, light: 16 };
const POLE = [80.8, -72.7]; // the north geomagnetic pole (2026), lat and lon: the ovals go round it, and its opposite
const DAY = 0.3; // by day, seen from space, this bright
const SOFT = 2; // degrees: the forecast's blurred over this far each way, three times (its oval ends sharply)
const GAIN = 0.35; // its brightness: a quiet night's a faint glow, a storm's bright
const NEAR = 2; // (from further out than this × the layer's top, its near side's drawn; else its far side)

const vertexShader = /* glsl */ `
${EARTH_DEPTH_PARS}
uniform float around;
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
  ${EARTH_DEPTH}
  // (its far side, seen from within: behind everything, however far it is, not past the far plane)
  if (around > 0.5) gl_Position.z = gl_Position.w * 0.999999;
}
`;

const pole = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - POLE[0]), 0);
const lon = THREE.MathUtils.degToRad(POLE[1]);
const axis = new THREE.Vector3(pole.z * Math.cos(lon), pole.z * Math.sin(lon), pole.y).normalize();
const side = new THREE.Vector3(0, 0, 1).cross(axis).normalize();
const third = axis.clone().cross(side);
const vec = (v) => `vec3(${v.x.toFixed(6)}, ${v.y.toFixed(6)}, ${v.z.toFixed(6)})`;

const fragmentShader = (steps) => /* glsl */ `
precision highp sampler3D;
uniform sampler2D chance;
uniform sampler3D windNoiseTex;
uniform float time;
uniform float shown;
uniform float byDay;
varying vec3 vWorld;
${ATMOSPHERE_GLSL}
float smoothNoise(vec3 q) { return textureLod(windNoiseTex, fract(q / 32.0), 0.0).r; }
// the forecast at unit vector d, 0 to 1
float chanceAt(vec3 d) {
  vec2 uv = vec2(atan(d.y, d.x) / 6.2831853 + 0.5 / 360.0, (degrees(asin(clamp(d.z, -1.0, 1.0))) + 90.5) / 181.0);
  return textureLod(chance, uv, 0.0).r;
}
// the curtains there: folds along the magnetic latitudes, 0 to 1 and a little over; rays: up them
float curtains(vec3 d, float near, out float rays) {
  vec3 m = vec3(dot(d, ${vec(side)}), dot(d, ${vec(third)}), dot(d, ${vec(axis)}));
  vec2 round = normalize(m.xy);
  float lat = asin(clamp(m.z, -1.0, 1.0)) * 57.29578;
  // (their folds swaying slowly, ripples running along them quicker)
  float bend = 2.8 * (smoothNoise(vec3(round * 7.0, time * 0.05)) - 0.5) + 1.2 * (smoothNoise(vec3(round * 27.0, time * 0.16 + 7.0)) - 0.5) + 0.3 * near * (smoothNoise(vec3(round * 90.0, time * 0.45 + 3.0)) - 0.5);
  float n = smoothNoise(vec3(round * 3.0 + 11.0, (lat + bend) * 0.6 + time * 0.02));
  float folds = exp(-pow((n - 0.5) / 0.17, 2.0)); // (soft-sided)
  // (counted round the oval, a whole number of the noise's 32 cells, so there's no seam)
  rays = smoothstep(0.2, 0.8, smoothNoise(vec3(atan(round.y, round.x) / 6.2831853 * 2624.0 + time * 0.5, time * 0.3, lat * 0.4)));
  // (and patches along them, brighter and fainter)
  float patches = 0.45 + 1.1 * smoothNoise(vec3(round * 9.0 + 5.0, time * 0.1 + lat * 0.1));
  return (0.12 + 1.1 * folds) * patches;
}
void main() {
  vec3 o = atmoCamera();
  vec3 d = normalize(atmoStretch((ecefFromWorld * vec4(vWorld, 1.0)).xyz) - o);
  float r = length(o);
  vec2 top = sphereHit(o, d, r, RG + ${TOP}.0);
  if (top.y <= 0.0) discard;
  float t0 = max(0.0, top.x);
  float t1 = top.y;
  vec2 bottom = sphereHit(o, d, r, RG + ${BOTTOM}.0);
  if (bottom.y > 0.0) {
    if (bottom.x > 0.0) {
      // down through it: the near side of the layer alone, but where the ray comes out again past the horizon
      t1 = bottom.x;
    } else t0 = max(t0, bottom.y); // (from under it)
  }
  if (sphereHit(o, d, r, RG).x > 0.0 && r < RG + ${BOTTOM}.0) discard; // (the ground)
  float ds = (t1 - t0) / ${steps}.0;
  if (ds <= 0.0) discard;
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 light = vec3(0.0);
  for (int i = 0; i < ${steps}; i++) {
    vec3 p = o + d * (t0 + (float(i) + jitter) * ds);
    float high = length(p);
    vec3 dir = p / high;
    float c = chanceAt(dir);
    if (c < 0.004) continue;
    float km = high - RG;
    float rays;
    float near = 1.0 - smoothstep(1500.0, 5000.0, t0 + float(i) * ds);
    float strength = 0.75 * c * smoothstep(0.0, 0.14, c) * (1.0 - smoothstep(220.0, ${TOP}.0, km)) * curtains(dir, near, rays);
    // (rays finer than a pixel, from far off: their average)
    rays = mix(0.5, rays, near);
    // fainter by day
    float mu = dot(dir, normalize(sunDirection));
    strength *= mix(1.0, byDay, overhead > 0.5 ? 1.0 : smoothstep(-0.2, 0.06, mu));
    float tall = 26.0 + 40.0 * rays; // (a ray reaches higher)
    float green = smoothstep(93.0, 118.0, km) * exp(-max(0.0, km - 107.0) / tall);
    float red = smoothstep(150.0, 230.0, km) * exp(-max(0.0, km - 230.0) / 45.0) * (0.25 + 0.75 * c);
    float hem = exp(-pow((km - 98.0) / 5.0, 2.0)) * smoothstep(0.25, 0.8, c);
    light += strength * (vec3(0.07, 1.0, 0.36) * green * (0.55 + 0.9 * rays) + vec3(1.0, 0.09, 0.16) * 0.2 * red + vec3(0.65, 0.22, 1.0) * 0.8 * hem);
  }
  light *= ds / 45.0 * ${GAIN} * shown;
  vec3 color = 1.0 - exp(-light);
  float a = max(color.r, max(color.g, color.b));
  if (a < 0.0002) discard;
  // glowing, and (over snow and cloud, too bright to show more on) covering a little
  gl_FragColor = vec4(color, 0.4 * a);
  #include <colorspace_fragment>
}
`;

const FADE_S = 1.2;

export class Aurora {
  /** `light`: a coarser march (headsets). */
  constructor(light) {
    makeWindNoise();
    this.blank = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat);
    this.blank.needsUpdate = true;
    this.uniforms = { chance: { value: this.blank }, time: { value: 0 }, shown: { value: 0 }, byDay: { value: DAY }, around: { value: 0 }, windNoiseTex: windUniforms.windNoiseTex, ...atmosphereUniforms, ...earthDepthUniforms };
    // (a ball just outside the layer's top: where to draw; the sums are the ray's own)
    const ball = new THREE.SphereGeometry((RG + TOP) * 1000 * 1.004, 96, 64);
    this.mesh = new THREE.Mesh(
      ball,
      new THREE.ShaderMaterial({
        name: 'Aurora',
        vertexShader,
        fragmentShader: fragmentShader(light ? STEPS.light : STEPS.full),
        uniforms: this.uniforms,
        // (drawn with the Earth: see earthDepth.js)
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
        depthWrite: false,
      }),
    );
    this.mesh.name = 'aurora';
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    this.mesh.visible = false;
    this.status = 'Loading…';
    this.load();
  }

  load() {
    fetch(AURORA.url, { credentials: 'omit' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((json) => {
        if (this.gone) return;
        this.take(json);
        this.timer = setTimeout(() => this.load(), AURORA.refreshS * 1000);
      })
      .catch((e) => {
        if (this.gone) return;
        if (!this.ready) this.status = 'Unavailable';
        console.warn('[earth] auroras unavailable:', e?.message ?? e);
        this.timer = setTimeout(() => this.load(), AURORA.retryS * 1000);
      });
  }

  /** OVATION's list ([longitude, latitude, chance]) as the texture, softened (its edges and squares would show). */
  take(json) {
    const raw = new Float32Array(360 * 181);
    let most = 0;
    for (const [x, y, c] of json.coordinates) {
      raw[(y + 90) * 360 + (((x % 360) + 360) % 360)] = c;
      most = Math.max(most, c);
    }
    const data = new Uint16Array(360 * 181); // (half floats: bytes' steps would show at the edges)
    let soft = raw;
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 0], [0, 1], [1, 0], [0, 1]]) {
      const from = soft;
      soft = new Float32Array(from.length);
      for (let y = 0; y < 181; y++)
        for (let x = 0; x < 360; x++) {
          let sum = 0;
          for (let i = -SOFT; i <= SOFT; i++) sum += from[Math.min(180, Math.max(0, y + i * dy)) * 360 + ((x + i * dx + 360) % 360)];
          soft[y * 360 + x] = sum / (2 * SOFT + 1);
        }
    }
    for (let i = 0; i < soft.length; i++) data[i] = THREE.DataUtils.toHalfFloat(soft[i] / 100);
    const texture = new THREE.DataTexture(data, 360, 181, THREE.RedFormat, THREE.HalfFloatType);
    texture.magFilter = texture.minFilter = THREE.LinearFilter;
    texture.wrapS = THREE.RepeatWrapping;
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
    this.uniforms.chance.value.dispose();
    this.uniforms.chance.value = texture;
    this.status = `forecast for ${String(json['Forecast Time']).slice(11, 16)} UTC, at most ${most}%`;
    if (!this.ready) this.since = performance.now();
    this.ready = true;
  }

  /** Per frame: `v` the viewer (Globe.update's). */
  update(v) {
    this.mesh.visible = Boolean(this.ready);
    if (!this.ready) return;
    const km = v.h / 1000;
    const u = this.uniforms;
    u.time.value = (performance.now() / 1000) % 36000;
    u.shown.value = Math.min(1, (performance.now() - this.since) / 1000 / FADE_S);
    u.byDay.value = DAY * THREE.MathUtils.smoothstep(km, 15, 90);
    const { material } = this.mesh;
    const outside = km > NEAR * TOP;
    u.around.value = outside ? 0 : 1;
    material.side = outside ? THREE.FrontSide : THREE.BackSide;
    // (between: its far side's behind the Earth, looking down, so the ray alone says what's in the way)
    material.depthTest = outside || km < BOTTOM;
    // from under, the clouds go over it; from above, it goes over them
    this.mesh.renderOrder = km < BOTTOM ? EARTH_ORDER.clouds - 2 : EARTH_ORDER.clear - 3;
  }

  /** How far past the horizon it's seen (m). */
  get reach() {
    return this.mesh.visible ? 2200e3 : 0;
  }

  dispose() {
    this.gone = true;
    clearTimeout(this.timer);
    this.uniforms.chance.value.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
