import * as THREE from 'three';
import { WIND } from './sources.js';
import { WGS84_A } from './geo.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, OVER_BLENDING, earthDepthUniforms } from './earthDepth.js';

// Map → Wind: the wind as it blows now (NOAA's GFS forecast for this hour:
// see sources.js WIND and tileWorker.js wind), as streaks drifting with it,
// as earth.nullschool.net draws it, but on the globe and in depth.
//
// Surface: the wind 10 m up, the streaks lying just over the ground. All
// Heights: the 10 m wind and seven pressure levels up to 200 hPa (about
// 12 km, the jet streams), the streaks spread through that depth, each
// moving with the wind at its own height (between two levels, a mix of the
// two) and rising and sinking with the air (its vertical speed exaggerated,
// as the horizontal is, or it'd never show).
//
// The streaks are drawn round the viewer: in a circle on the ground about as
// far as the horizon (AREA), so there are as many on screen however high you
// are. Each has a home in it, and goes round and round: it sets off from
// there with the wind, its tail growing behind it, fading in, and after its
// few seconds (LIFE_S) fades out and starts from home again, so it draws the
// same stretch of the wind over and over, longer as the wind's faster. A home
// that the circle's moved off is given up for one in it. Their speed is scaled to the circle: a 10 m/s
// wind crosses its radius in CROSS_S seconds (low down, the radius taken as
// NEAR_SPEED times the height, the horizon's being so much further). The heads move here, each
// frame; each streak's tail is traced back through the wind (a 3D texture
// of it) in the vertex shader, so it curves as the air does. Each segment's a
// strip a couple of pixels wide, facing the eye; its colour says how warm
// the air is there (GFS's temperature: light blue cold, grey mild, pink
// warm; see the fragment shader's ramp).

const STATE_W = 256; // the heads' texture's width
const COUNT = { surface: 16384, all: 24576 }; // streaks (halved on headsets)
const TRAIL = 6; // points along a streak
const TRAIL_S = 5.6; // seconds of motion a streak's length shows
const LIFE_S = [8, 12]; // from home and back
const FADE_S = 1.5; // in and out
const CROSS_S = 160; // seconds a 10 m/s wind takes to cross the circle's radius
const AREA = { surface: 400, all: 3000 }; // m: the circle's as the horizon's from at least this high
const NEAR_SPEED = 2.5; // ...and the speed's as if the circle were at most this many times the height
const TOP_M = 12500; // All Heights: streaks up to here
const VERTICAL = 100; // at most: the air's rising, exaggerated this many times
const WIDTH_PX = 1.2; // a streak's width (CSS px)
const OPACITY = 0.5; // at most (the head; the tail fades)
const STRIDE = 4; // each streak moved every this many frames (by the time since), a share each frame: they move a fraction of a pixel a frame

const vertexShader = /* glsl */ `
precision highp sampler3D;
${EARTH_DEPTH_PARS}
uniform sampler2D heads;
uniform sampler3D wind;
uniform vec2 grid; // (columns, rows)
uniform float levelCount;
uniform float levelHeights[${WIND.levels.length}];
uniform float stepS;
uniform float speedScale;
uniform float verticalScale;
uniform float widthPx;
uniform vec4 viewport;
attribute float particle;
attribute float step;
attribute float side;
varying float vAlpha;
varying float vTemp;
varying float vSide;

const float A = ${WGS84_A.toFixed(1)};
const float E2 = 0.00669437999014;

vec3 ecef(vec3 p) {
  float s = sin(p.y);
  float c = cos(p.y);
  float n = A / sqrt(1.0 - E2 * s * s);
  return vec3((n + p.z) * c * cos(p.x), (n + p.z) * c * sin(p.x), (n * (1.0 - E2) + p.z) * s);
}

float levelOf(float z) {
  if (levelCount < 1.5) return 0.0;
  for (int i = 0; i < ${WIND.levels.length - 1}; i++) {
    if (float(i) >= levelCount - 1.0) break;
    if (z < levelHeights[i + 1]) return float(i) + clamp((z - levelHeights[i]) / (levelHeights[i + 1] - levelHeights[i]), 0.0, 1.0);
  }
  return levelCount - 1.0;
}

// (east, north, up: m/s; the temperature, °C)
vec4 windAt(vec3 p) {
  float s = p.x / ${(2 * Math.PI).toFixed(8)} + 0.5 / grid.x;
  float t = ((1.5707963 - p.y) / 3.14159265 * (grid.y - 1.0) + 0.5) / grid.y;
  return texture(wind, vec3(s, t, (levelOf(p.z) + 0.5) / levelCount));
}

// a step back along the wind, this many seconds of it: (longitude, latitude, height)
vec3 back(vec3 p, float seconds) {
  vec3 w = windAt(p).xyz;
  float d = seconds * speedScale / A;
  return vec3(p.x - w.x * d / max(cos(p.y), 0.05), p.y - w.y * d, p.z - w.z * seconds * verticalScale);
}

void main() {
  vec4 head = texelFetch(heads, ivec2(int(mod(particle, ${STATE_W}.0)), int(particle / ${STATE_W}.0)), 0);
  // (w: the tail's length, a share of TRAIL_S, in thousandths; and the fade, the fraction)
  float seconds = stepS * floor(head.w) / 1000.0;
  float fade = fract(head.w);
  vec3 p = head.xyz;
  vec3 before = p;
  for (int i = 0; i < ${TRAIL - 1}; i++) {
    if (float(i) >= step) break;
    before = p;
    p = back(p, seconds);
  }
  vec3 after = step < ${TRAIL - 1}.0 ? back(p, seconds) : p;
  vec4 here = projectionMatrix * modelViewMatrix * vec4(ecef(p), 1.0);
  vec4 a = projectionMatrix * modelViewMatrix * vec4(ecef(after), 1.0);
  vec4 b = projectionMatrix * modelViewMatrix * vec4(ecef(before), 1.0);
  // the strip's width, across its direction on screen
  vec2 d = (a.xy / a.w - b.xy / b.w) * viewport.zw;
  vec2 across = length(d) > 1e-6 ? normalize(vec2(-d.y, d.x)) : vec2(0.0);
  here.xy += across * side * widthPx / viewport.zw * here.w;
  gl_Position = here;
  ${EARTH_DEPTH}
  vTemp = windAt(p).w;
  vAlpha = fade * pow(1.0 - step / ${TRAIL - 1}.0, 1.2);
  vSide = side;
}
`;

const fragmentShader = /* glsl */ `
varying float vAlpha;
varying float vTemp;
varying float vSide;
// the air's temperature (°C): light blue cold, grey mild, pink warm
vec3 ramp(float c) {
  if (c < -20.0) return vec3(0.42, 0.68, 1.0);
  if (c < 4.0) return mix(vec3(0.42, 0.68, 1.0), vec3(0.66, 0.83, 1.0), (c + 20.0) / 24.0);
  if (c < 11.0) return mix(vec3(0.66, 0.83, 1.0), vec3(0.8, 0.8, 0.82), (c - 4.0) / 7.0);
  if (c < 16.0) return vec3(0.8, 0.8, 0.82);
  if (c < 24.0) return mix(vec3(0.8, 0.8, 0.82), vec3(1.0, 0.5, 0.74), (c - 16.0) / 8.0);
  return mix(vec3(1.0, 0.5, 0.74), vec3(1.0, 0.32, 0.6), clamp((c - 24.0) / 10.0, 0.0, 1.0));
}
void main() {
  float edge = 1.0 - smoothstep(0.4, 1.0, abs(vSide)); // (soft edges)
  float a = vAlpha * edge * ${OPACITY};
  if (a < 0.01) discard;
  gl_FragColor = vec4(pow(ramp(vTemp), vec3(2.2)), a); // (the ramp in sRGB, made linear: the output turns it back)
  #include <colorspace_fragment>
}
`;

/** The streaks' strips: each particle's TRAIL points, two vertices each (one per side). */
function strips(count) {
  const n = count * TRAIL * 2;
  const particle = new Float32Array(n);
  const step = new Float32Array(n);
  const side = new Float32Array(n);
  for (let p = 0, k = 0; p < count; p++)
    for (let s = 0; s < TRAIL; s++)
      for (const sd of [-1, 1]) {
        particle[k] = p;
        step[k] = s;
        side[k] = sd;
        k++;
      }
  const index = new Uint32Array(count * (TRAIL - 1) * 6);
  let i = 0;
  for (let p = 0; p < count; p++)
    for (let s = 0; s < TRAIL - 1; s++) {
      const a = (p * TRAIL + s) * 2;
      index.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i);
      i += 6;
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('particle', new THREE.BufferAttribute(particle, 1));
  geometry.setAttribute('step', new THREE.BufferAttribute(step, 1));
  geometry.setAttribute('side', new THREE.BufferAttribute(side, 1));
  // (three wants a position to count the vertices by)
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

const _viewport = new THREE.Vector4();

export class Wind {
  /**
   * `mode`: 'surface' or 'all'; `ask(message)`: a tile worker job ({ id,
   * promise }); `cancel(id)`; `light`: fewer streaks and a coarser grid (headsets).
   */
  constructor(mode, ask, cancel, light) {
    this.mode = mode;
    this.ask = ask;
    this.cancel = cancel;
    this.levels = mode === 'all' ? WIND.levels : WIND.levels.slice(0, 1);
    this.count = COUNT[mode] / (light ? 2 : 1);
    this.res = light ? '1p00' : '0p50';
    this.heights = this.levels.map((l) => l.heightM ?? standardHeight(l.hPa));
    const rows = this.count / STATE_W;
    this.headData = new Float32Array(this.count * 4);
    this.headTexture = new THREE.DataTexture(this.headData, STATE_W, rows, THREE.RGBAFormat, THREE.FloatType);
    this.headTexture.magFilter = this.headTexture.minFilter = THREE.NearestFilter;
    this.headTexture.needsUpdate = true;
    this.lon = new Float32Array(this.count);
    this.lat = new Float32Array(this.count);
    this.z = new Float32Array(this.count); // m above the sea (All Heights) or the ground (Surface)
    this.ground = new Float32Array(this.count);
    this.age = new Float32Array(this.count);
    this.life = new Float32Array(this.count).fill(-1); // (< 0: not started)
    this.home = new Float32Array(this.count * 3); // where each sets off from: lon, lat, z
    this.phase = 0; // the share of the streaks moved this frame
    this.since = new Float32Array(STRIDE); // s since each share was moved
    this.groundCursor = 0;
    const blank = new THREE.Data3DTexture(new Uint16Array(4), 1, 1, 1);
    blank.type = THREE.HalfFloatType;
    blank.needsUpdate = true;
    this.material = new THREE.ShaderMaterial({
      name: 'Wind',
      vertexShader,
      fragmentShader,
      uniforms: {
        heads: { value: this.headTexture },
        wind: { value: blank },
        grid: { value: new THREE.Vector2(1, 1) },
        levelCount: { value: this.levels.length },
        levelHeights: { value: [...this.heights, ...new Array(WIND.levels.length - this.heights.length).fill(1e9)] },
        stepS: { value: TRAIL_S / (TRAIL - 1) },
        speedScale: { value: 1 },
        verticalScale: { value: 1 },
        widthPx: { value: WIDTH_PX },
        viewport: { value: new THREE.Vector4(0, 0, 1, 1) },
        ...earthDepthUniforms,
      },
      transparent: false, // (drawn with the Earth: see earthDepth.js)
      ...OVER_BLENDING,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.blank = blank;
    this.mesh = new THREE.Mesh(strips(this.count), this.material);
    this.mesh.name = 'wind';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = EARTH_ORDER.clouds + 20; // (over the clouds)
    this.mesh.raycast = () => {};
    this.mesh.visible = false; // (until the data's in)
    this.mesh.onBeforeRender = (renderer) => {
      renderer.getCurrentViewport(_viewport);
      this.material.uniforms.viewport.value.set(0, 0, _viewport.z, _viewport.w);
      this.material.uniforms.widthPx.value = WIDTH_PX * (renderer.xr.isPresenting ? 1.5 : renderer.getPixelRatio());
    };
    this.group = new THREE.Group();
    this.group.name = 'wind';
    this.group.add(this.mesh);
    this.data = null;
    this.status = 'Loading…';
    this.load();
    this.timer = setInterval(() => this.load(), WIND.refreshS * 1000);
  }

  load() {
    if (this.job) return;
    this.job = this.ask({ type: 'wind', bucket: WIND.bucket, res: this.res, levels: this.levels, vertical: this.mode === 'all' });
    this.job.promise.then(
      (data) => {
        this.job = null;
        if (this.gone) return;
        const texture = new THREE.Data3DTexture(data.texture, data.ni, data.nj, data.levels);
        texture.type = THREE.HalfFloatType;
        texture.format = THREE.RGBAFormat;
        texture.magFilter = texture.minFilter = THREE.LinearFilter;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = texture.wrapR = THREE.ClampToEdgeWrapping;
        texture.unpackAlignment = 1;
        texture.needsUpdate = true;
        this.material.uniforms.wind.value.dispose();
        this.material.uniforms.wind.value = texture;
        this.material.uniforms.grid.value.set(data.ni, data.nj);
        // (for the streaks' heads, each cell's levels side by side, u, v, w each: reading the 25 MB grid
        // at thousands of scattered points a frame, as three arrays level after level missed the cache at every read)
        const n = data.ni * data.nj;
        const levels = data.levels;
        const cells = new Float32Array(n * levels * 3);
        for (let k = 0; k < levels; k++)
          for (let i = 0; i < n; i++) {
            const o = (i * levels + k) * 3;
            cells[o] = data.u[k * n + i];
            cells[o + 1] = data.v[k * n + i];
            cells[o + 2] = data.w[k * n + i];
          }
        this.data = { ni: data.ni, nj: data.nj, levels, cells };
        this.status = data.run;
        this.mesh.visible = true;
      },
      (e) => {
        this.job = null;
        if (e?.name === 'AbortError') return;
        this.status = 'Unavailable';
        console.warn('[earth] wind unavailable:', e?.message ?? e);
      },
    );
  }

  /** The wind (m/s: [east, north, up]) at (lon, lat) (rad) and height z (m), from the grid, into `out`. */
  sample(lon, lat, z, out) {
    const { ni, nj, levels, cells } = this.data;
    const fx = (((lon / (2 * Math.PI)) % 1) + 1) % 1 * ni;
    const fy = Math.min(nj - 1.001, Math.max(0, ((Math.PI / 2 - lat) / Math.PI) * (nj - 1)));
    const x0 = Math.floor(fx) % ni;
    const x1 = (x0 + 1) % ni;
    const y0 = Math.floor(fy);
    const tx = fx - Math.floor(fx);
    const ty = fy - y0;
    // its level, and the next up
    const h = this.heights;
    let k = 0;
    let tk = 0;
    if (h.length > 1) {
      while (k < h.length - 2 && z >= h[k + 1]) k++;
      tk = Math.min(1, Math.max(0, (z - h[k]) / (h[k + 1] - h[k])));
    }
    // the four cells round it, each weighted, at both levels
    const k1 = tk > 0 ? k + 1 : k;
    out[0] = out[1] = out[2] = 0;
    for (let c = 0; c < 4; c++) {
      const cell = (y0 + (c >> 1)) * ni + (c & 1 ? x1 : x0);
      const wt = (c & 1 ? tx : 1 - tx) * (c >> 1 ? ty : 1 - ty);
      const a = (cell * levels + k) * 3;
      const b = (cell * levels + k1) * 3;
      out[0] += wt * (cells[a] * (1 - tk) + cells[b] * tk);
      out[1] += wt * (cells[a + 1] * (1 - tk) + cells[b + 1] * tk);
      out[2] += wt * (cells[a + 2] * (1 - tk) + cells[b + 2] * tk);
    }
    if (h.length < 2) out[2] = 0;
    return out;
  }

  /** A streak started afresh, somewhere in the circle round (cLat, cLon) (rad), `reach` rad across. */
  spawn(i, cLat, cLon, reach, heightAt) {
    // (evenly over the cap: its cosine evenly between cos(reach) and 1)
    const cosT = 1 - Math.random() * (1 - Math.cos(reach));
    const sinT = Math.sqrt(1 - cosT * cosT);
    const phi = Math.random() * 2 * Math.PI;
    // round the pole, then turned to the centre
    const x0 = sinT * Math.cos(phi);
    const y0 = sinT * Math.sin(phi);
    const z0 = cosT;
    const sl = Math.sin(cLat);
    const cl = Math.cos(cLat);
    // (rotate about y by 90° - lat, then about z by lon)
    const x1 = x0 * sl + z0 * cl;
    const z1 = -x0 * cl + z0 * sl;
    const lon = cLon + Math.atan2(y0, x1);
    const lat = Math.asin(Math.max(-1, Math.min(1, z1)));
    this.lon[i] = lon;
    this.lat[i] = lat;
    const ground = Math.max(0, heightAt(lat, lon) ?? 0);
    this.ground[i] = ground;
    this.z[i] = this.mode === 'all' ? ground + 50 + Math.random() * Math.max(0, TOP_M - ground) : 0;
    this.age[i] = 0;
    this.life[i] = LIFE_S[0] + Math.random() * (LIFE_S[1] - LIFE_S[0]);
    this.home.set([lon, lat, this.z[i]], i * 3);
  }

  /** Per frame: `v` the viewer (Globe.update's), `dt` (s), `heightAt(lat, lon)` the ground's height there (m, or null). */
  update(v, dt, heightAt) {
    if (!this.data) return;
    for (let s = 0; s < STRIDE; s++) this.since[s] += Math.min(dt, 0.1);
    const phase = this.phase;
    this.phase = (phase + 1) % STRIDE;
    dt = this.since[phase];
    this.since[phase] = 0;
    const all = this.mode === 'all';
    const high = Math.max(v.h, AREA[this.mode]);
    const reach = Math.min(1.4, Math.acos(WGS84_A / (WGS84_A + high)) * 1.1);
    // (the speed: as the circle, but no more than a few times the height, so close by the streaks aren't a valley long)
    const radiusM = Math.min(reach * WGS84_A, NEAR_SPEED * high);
    const speedScale = radiusM / (10 * CROSS_S);
    const verticalScale = Math.min(VERTICAL, speedScale);
    this.material.uniforms.speedScale.value = speedScale;
    this.material.uniforms.verticalScale.value = verticalScale;
    // (Surface: the streaks this far over the ground, so it doesn't hide them)
    const lift = Math.min(3000, Math.max(30, v.h * 0.02));
    const cosReach = Math.cos(reach);
    const cx = Math.cos(v.lat) * Math.cos(v.lon);
    const cy = Math.cos(v.lat) * Math.sin(v.lon);
    const cz = Math.sin(v.lat);
    // the ground under a share of them each frame (it's slow to look up)
    const regrounds = Math.ceil(this.count / 30);
    for (let r = 0; r < regrounds; r++) {
      const i = (this.groundCursor + r) % this.count;
      if (this.life[i] >= 0) this.ground[i] = Math.max(0, heightAt(this.lat[i], this.lon[i]) ?? 0);
    }
    this.groundCursor = (this.groundCursor + regrounds) % this.count;
    const wv = [0, 0, 0];
    const d = this.headData;
    for (let i = phase; i < this.count; i += STRIDE) {
      if (this.life[i] < 0) {
        // (a share each frame at first, so they don't all go round together)
        if (Math.random() < 0.05) this.spawn(i, v.lat, v.lon, reach, heightAt);
        else {
          d[i * 4 + 3] = 0;
          continue;
        }
      } else if (this.age[i] > this.life[i] || (all && this.z[i] > TOP_M)) {
        // round again: from home, or a new home if the circle's moved off it
        const h = this.home;
        const cosHome = Math.cos(h[i * 3 + 1]);
        const home = cosHome * Math.cos(h[i * 3]) * cx + cosHome * Math.sin(h[i * 3]) * cy + Math.sin(h[i * 3 + 1]) * cz >= cosReach;
        if (home) {
          this.lon[i] = h[i * 3];
          this.lat[i] = h[i * 3 + 1];
          this.z[i] = h[i * 3 + 2];
          this.age[i] = 0;
        } else this.spawn(i, v.lat, v.lon, reach, heightAt);
      }
      let lat = this.lat[i];
      let lon = this.lon[i];
      this.sample(lon, lat, this.z[i], wv);
      const step = (dt * speedScale) / WGS84_A;
      lat += wv[1] * step;
      lon += (wv[0] * step) / Math.max(Math.cos(lat), 0.05);
      if (lat > Math.PI / 2 || lat < -Math.PI / 2) {
        this.age[i] = this.life[i] + 1; // (over a pole: home again next time)
        d[i * 4 + 3] = 0;
        continue;
      }
      this.lat[i] = lat;
      this.lon[i] = lon;
      if (all) this.z[i] = Math.max(this.ground[i] + 50, this.z[i] + wv[2] * dt * verticalScale);
      this.age[i] += dt;
      const a = this.age[i];
      const fade = Math.min(1, a / FADE_S, (this.life[i] - a) / FADE_S);
      d[i * 4] = lon;
      d[i * 4 + 1] = lat;
      d[i * 4 + 2] = all ? this.z[i] : this.ground[i] + lift;
      // (its tail as long as it's been going, up to TRAIL_S: in thousandths; its fade, the fraction)
      d[i * 4 + 3] = Math.round(Math.min(1, a / TRAIL_S) * 1000) + Math.min(0.999, Math.max(0, fade));
    }
    this.headTexture.needsUpdate = true;
  }

  dispose() {
    this.gone = true;
    clearInterval(this.timer);
    if (this.job) this.cancel(this.job.id);
    this.mesh.geometry.dispose();
    this.material.uniforms.wind.value.dispose();
    this.material.dispose();
    this.headTexture.dispose();
  }
}

/** The standard atmosphere's height (m) at `hPa` (as the tile worker's standardAir). */
function standardHeight(hPa) {
  const p = hPa * 100;
  const z = (288.15 / 0.0065) * (1 - (p / 101325) ** (1 / 5.25588));
  if (z <= 11000) return z;
  return 11000 + (-Math.log(p / 22632.1) * 287.053 * 216.65) / 9.80665;
}
