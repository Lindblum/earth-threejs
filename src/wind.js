import * as THREE from 'three';
import { WIND } from './sources.js';
import { WGS84_A } from './geo.js';
import { ATMOSPHERE_GLSL, atmosphereUniforms } from './atmosphere.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, OVER_BLENDING, earthDepthUniforms } from './earthDepth.js';
import { RADIAL_GLSL, followRadial, radialGrid, radialUniforms } from './radialGrid.js';
import { NO_WIND, WIND_GLSL, WIND_NIGHT, makeWindNoise, windUniforms } from './windShared.js';
import { WindStreaks } from './windStreaks.js';

// Layers → Wind: the wind as it blows now (NOAA's GFS forecast for this hour:
// see sources.js WIND and tileWorker.js wind), as see-through air with
// streaks along the wind and brightness running along them (see
// windShared.js and windStreaks.js), coloured by its temperature, as opaque
// as the wind's strong.
//
// Surface: the wind 10 m up, drawn on the ground itself (tileMaterial.js).
// All Heights: that, and a shell of air at each pressure level up to 200 hPa
// (about 12 km, the jet streams), at its standard height, each with its own
// wind: each a grid round the viewer (radialGrid.js), fine where you look, so
// it lies smoothly at its height and the ground doesn't come through it. A shell fades out where the ground comes up to it (the ground drawn
// round the viewer: groundCapture.js), and close round the eye.
//
// The brightness' size and speed go with the viewer's height: about FEATURES of
// them across the view's circle (as far as the horizon, low down at most
// NEAR_SPEED times the height), a 10 m/s wind carrying one its own size
// every CROSS_S seconds: about twice the height in km times the real speed,
// all of that SPEED times, so the motion's plain to see (not meant to be
// exact), never slower than real (low down), nor faster than MAX_SPEED times
// it (from far out).

const FEATURES = 24;
const CROSS_S = 5;
const SPEED = 2; // the speed set by the size, this much faster still (so it's plainly moving)
const MAX_SPEED = 10000; // × the real speed at most (from far out)
const NEAR_SPEED = 2.5;
const AREA_M = 400; // the circle's as from at least this high
const MAX_FREQ = 32; // the brightness no finer than 1/this km (the noise's precision, on the Earth's scale)
const SHELL_OPACITY = { full: 0.4, light: 0.5 }; // a shell at most (the streaks; a strong wind's veil much less); light: fewer shells, each a little denser
const NEAR_KM = [0.2, 1.5]; // a shell fades out as the eye comes within this
const GRID = { full: { rings: 160, spokes: 192 }, light: { rings: 96, spokes: 128 } }; // (each shell's: see radialGrid.js)
const LIGHT_LEVELS = ['10 m above ground', '850 mb', '700 mb', '500 mb', '250 mb']; // headsets: these of WIND.levels (low, middle, the jet streams)
const BLEND = [0.35, 0.65]; // two octaves shown together only over this part of each (the rest, one: half the work)
const TOP_KM = 12;

const vertexShader = (spokes) => /* glsl */ `
${EARTH_DEPTH_PARS}
${RADIAL_GLSL}
uniform float windHeightM;
varying vec2 vUv;
varying vec3 vEcef;
varying vec3 vWorld;
void main() {
  radialPoint(${spokes}.0, vUv);
  vEcef = radialEcef(vUv, windHeightM);
  vWorld = (modelMatrix * vec4(vEcef, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vEcef, 1.0);
  ${EARTH_DEPTH}
}
`;

const fragmentShader = (opacity) => /* glsl */ `
uniform float windLevel;
uniform sampler2D localGround;
uniform vec3 localCenter;
uniform vec3 localEast;
uniform vec3 localNorth;
uniform float localHalf;
uniform float localOn;
varying vec2 vUv;
varying vec3 vEcef;
varying vec3 vWorld;
${ATMOSPHERE_GLSL}
${WIND_GLSL}
void main() {
  // (what hides the shell first, so nothing more is worked out where it doesn't show)
  float a = ${opacity.toFixed(2)};
  // not where the ground comes up to it (round the viewer, where it's drawn)
  float lat = atan(vEcef.z, length(vEcef.xy) * (1.0 - 0.00669438));
  float altitude = length(vEcef) / 1000.0 - 6378.137 * (1.0 - 0.0033528 * sin(lat) * sin(lat));
  vec2 at = 0.5 + 0.5 * vec2(dot(vEcef - localCenter, localEast), dot(vEcef - localCenter, localNorth)) / localHalf;
  vec4 local = texture2D(localGround, clamp(at, 0.0, 1.0));
  float edge = max(abs(at.x - 0.5), abs(at.y - 0.5));
  float drawn = localOn * smoothstep(0.5, 0.95, local.a) * (1.0 - smoothstep(0.4, 0.49, edge));
  float groundKm = local.r / max(local.a, 1e-3);
  a *= mix(1.0, smoothstep(groundKm + 0.05, groundKm + 0.4, altitude), drawn);
  // ...nor round the eye
  float distance = length(mat3(ecefFromWorld) * (vWorld - cameraPosition)) / 1000.0;
  a *= smoothstep(${NEAR_KM[0].toFixed(2)}, ${NEAR_KM[1].toFixed(2)}, distance);
  if (a < 0.003) discard;
  vec4 look = windLook(vUv, windLevel, vEcef, windStreakAt(vEcef));
  a *= look.a;
  if (a < 0.003) discard;
  // lit by the Sun as the ground is (dim at night, not gone)
  vec3 light = max(sunlightAt(atmoStretch(vEcef), 0.02), vec3(${WIND_NIGHT.toFixed(2)}));
  gl_FragColor = vec4(look.rgb * light, a);
  #include <colorspace_fragment>
}
`;

export class Wind {
  /**
   * `mode`: 'surface' or 'all'; `ask(message)`: a tile worker job ({ id,
   * promise }); `cancel(id)`; `light`: fewer shells on a coarser grid, and coarser data (headsets);
   * `localGround`: the ground round the viewer's uniforms (GroundCapture's);
   * `renderer`: for the streak maps (windStreaks.js).
   */
  constructor(mode, ask, cancel, light, localGround, renderer) {
    this.mode = mode;
    makeWindNoise();
    this.ask = ask;
    this.cancel = cancel;
    this.light = light;
    this.renderer = renderer;
    this.localGround = localGround;
    this.allLevels = light ? WIND.levels.filter((l) => LIGHT_LEVELS.includes(l.name)) : WIND.levels;
    this.res = light ? '1p00' : '0p50';
    this.group = new THREE.Group();
    this.group.name = 'wind';
    const grid = light ? GRID.light : GRID.full;
    this.grid = radialGrid(grid.rings, grid.spokes); // (one, for every shell)
    this.shellVertex = vertexShader(grid.spokes);
    this.shellFragment = fragmentShader(light ? SHELL_OPACITY.light : SHELL_OPACITY.full);
    this.radial = radialUniforms();
    this.build(this.levelsFor(mode));
    this.status = 'Loading…';
    this.ready = false;
    this.load();
    this.timer = setInterval(() => this.load(), WIND.refreshS * 1000);
  }

  /** The levels `mode` shows: the 10 m wind's alone, or every height's. */
  levelsFor(mode) {
    return mode === 'all' ? this.allLevels : WIND.levels.slice(0, 1);
  }

  /**
   * Surface ↔ All Heights, without taking the wind away: the ground's wind stays as it is while the
   * other levels' data loads; then the layers come (or go) with it.
   */
  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode !== 'all') for (const mesh of this.shells) mesh.visible = false; // (gone at once; the rest when the data's in)
    if (this.job) {
      this.cancel(this.job.id);
      this.job = null;
    }
    this.load();
  }

  /** The streak maps and shells for `levels` (any before taken away). */
  build(levels) {
    for (const mesh of this.shells ?? []) {
      this.group.remove(mesh);
      mesh.material.dispose();
    }
    this.streaks?.dispose();
    this.levels = levels;
    this.heights = levels.map((l) => l.heightM ?? standardHeight(l.hPa));
    this.streaks = new WindStreaks(this.renderer, levels.length, this.heights, this.light);
    const localGround = this.localGround;
    const shellVertex = this.shellVertex;
    const shellFragment = this.shellFragment;
    // the shells: every level but the 10 m wind's (that's on the ground)
    this.shells = this.heights.slice(1).map((h, i) => {
      const material = new THREE.ShaderMaterial({
        name: 'Wind',
        vertexShader: shellVertex,
        fragmentShader: shellFragment,
        uniforms: { windLevel: { value: i + 1 }, windHeightM: { value: h }, ...this.radial, ...atmosphereUniforms, ...windUniforms, ...this.streaks.uniforms(i + 1), ...localGround, ...earthDepthUniforms },
        transparent: false, // (drawn with the Earth: see earthDepth.js)
        ...OVER_BLENDING,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.grid, material);
      mesh.frustumCulled = false; // (placed in the shader)
      mesh.name = `wind ${this.levels[i + 1].name}`;
      mesh.raycast = () => {};
      mesh.visible = false; // (until the data's in)
      mesh.userData.heightM = h;
      this.group.add(mesh);
      return mesh;
    });
  }

  load() {
    if (this.job) return;
    const levels = this.levelsFor(this.mode);
    const job = (this.job = this.ask({ type: 'wind', bucket: WIND.bucket, res: this.res, levels, vertical: this.mode === 'all' }));
    job.promise.then(
      (data) => {
        if (this.job !== job) return; // (a mode since changed: its own load's on the way)
        this.job = null;
        if (this.gone) return;
        if (levels !== this.levels) this.build(levels); // (the new mode's layers, with its data)
        const texture = new THREE.Data3DTexture(data.texture, data.ni, data.nj, data.levels);
        texture.type = THREE.HalfFloatType;
        texture.format = THREE.RGBAFormat;
        texture.magFilter = texture.minFilter = THREE.LinearFilter;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = texture.wrapR = THREE.ClampToEdgeWrapping;
        texture.unpackAlignment = 1;
        texture.needsUpdate = true;
        const u = windUniforms;
        if (u.windField.value !== NO_WIND) u.windField.value.dispose();
        u.windField.value = texture;
        u.windGrid.value.set(data.ni, data.nj);
        u.windLevels.value = data.levels;
        this.streaks.invalidate();
        this.status = data.run;
        this.ready = true;
      },
      (e) => {
        if (this.job !== job) return;
        this.job = null;
        if (e?.name === 'AbortError') return;
        this.status = 'Unavailable';
        console.warn('[earth] wind unavailable:', e?.message ?? e);
      },
    );
  }

  /** Per frame: `v` the viewer (Globe.update's: h (m)). */
  update(v) {
    const u = windUniforms;
    u.windGroundOn.value = this.ready ? 1 : 0;
    if (!this.ready) return;
    u.windTime.value = (performance.now() / 1000) % 3600;
    // the brightness' size: a share of the view's circle, in whole octaves blended (so they don't slide as the height changes)
    const high = Math.max(v.h, AREA_M);
    const reach = Math.min(1.4, Math.acos(WGS84_A / (WGS84_A + high)) * 1.1);
    const radiusKm = Math.min(reach * WGS84_A, NEAR_SPEED * high) / 1000;
    const octave = Math.min(Math.log2(MAX_FREQ), Math.log2(FEATURES / radiusKm));
    const whole = Math.floor(octave);
    u.windFreq.value = 2 ** whole;
    u.windBlend.value = THREE.MathUtils.smoothstep(octave - whole, ...BLEND);
    // ...and speed: a 10 m/s wind carries a wave its own size every CROSS_S
    u.windDrift.value = THREE.MathUtils.clamp((SPEED * radiusKm) / FEATURES / (10 * CROSS_S), 0.001, 0.001 * MAX_SPEED); // (0.001: the real speed, km a second per m/s)
    followRadial(this.radial, v, TOP_KM);
    this.streaks.update(v, this.radial.surfReachKm.value);
    // the shells: from above, drawn upward; from below, downward (the nearer over the further)
    this.shells.forEach((mesh, i) => {
      mesh.visible = this.mode === 'all';
      mesh.material.side = v.h > mesh.userData.heightM ? THREE.FrontSide : THREE.BackSide;
      mesh.renderOrder = EARTH_ORDER.clouds + 20 + (v.h > mesh.userData.heightM ? i : 2 * this.shells.length - i);
    });
  }

  /** The nearest shell (m from the viewer's height), or Infinity. */
  nearest(v) {
    if (!this.ready || !this.shells.length) return Infinity;
    return Math.max(NEAR_KM[0] * 1000, Math.min(...this.shells.map((m) => Math.abs(v.h - m.userData.heightM))));
  }

  dispose() {
    this.gone = true;
    clearInterval(this.timer);
    if (this.job) this.cancel(this.job.id);
    for (const mesh of this.shells) mesh.material.dispose();
    this.grid.dispose();
    this.streaks.dispose();
    const u = windUniforms;
    if (u.windField.value !== NO_WIND) u.windField.value.dispose();
    u.windField.value = NO_WIND;
    u.windGroundOn.value = 0;
  }
}

/** The standard atmosphere's height (m) at `hPa` (as the tile worker's standardAir). */
function standardHeight(hPa) {
  const p = hPa * 100;
  const z = (288.15 / 0.0065) * (1 - (p / 101325) ** (1 / 5.25588));
  if (z <= 11000) return z;
  return 11000 + (-Math.log(p / 22632.1) * 287.053 * 216.65) / 9.80665;
}
