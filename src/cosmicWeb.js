import * as THREE from 'three';
import { CROWDING_GLSL, shareFrom, takeTurns } from './crowding.js';
import { REDSHIFT_GLSL, redshift, UNMEASURED } from './redshift.js';
import { fromRaDec } from './sky.js';

// Layers → Galaxies, far out: the cosmic web, 300,000 galaxies where their redshifts put them, a point each, from public/data/cosmic-web.bin (made by
// scripts/make-cosmic-web.py from NED's Local Volume Sample). It comes in as the nearest galaxies (galaxyCloud.js) shrink together.
//
// Where they are is as measured (clusters pulled back to round); how bright they're drawn isn't their own light but how crowded it is
// round them, or from outside the threads would be lost in a fog. None's made up: a gap's where little was surveyed (behind the
// Milky Way's dust; and past about 2 billion light years, all but a few fans of sky), or a true void.
//
// Closer in, the 1.17 million others with measured redshifts fade in among them (cosmic-web-more.bin, 9 MB: asked for only then, and only
// on a computer, windowed). From far out they'd only be a haze, thickest where the surveys looked hardest.

const MPC = 3261564; // light years
const MOST = 1000; // Mpc (as the script's)
const RETRY_MS = 20000;
const LOAD_FROM = 1e6; // light years from the Sun: nearer, it isn't wanted yet
const COMES_IN = [6.9, 7.9]; // ...(log10) it does from here to here
const LEAST = 3e7; // light years: seen as from at least this far off, so that beside one of them the rest aren't all dark
const MORE_IN = [8.95, 8.4]; // light years (log10) to what's looked at: the others are none at the first, all there by the second
const CROWDED = 1.15e9; // light years: from further, fewer are drawn (crowding.js)
const MORE_LIGHT = 0.8; // (beside the first ones')
const XR_SHARE = 0.5; // (of them drawn in XR; the file's in random order)
const OLD = [1, 0.78, 0.55]; // the red, old galaxies'
const YOUNG = [0.62, 0.75, 1];

/** How much of the web there is, `ly` light years from the Sun. */
export const webStrength = (ly) => THREE.MathUtils.smoothstep(Math.log10(Math.max(1, ly)), ...COMES_IN);

const DECODE_AT_ONCE = 60000; // galaxies a turn (the view would stop a moment for them all)
/** A file's galaxies: { at (light years, the stars' frame), light, tint, speed (redshift.js's speedCode) }. */
async function decode(buffer) {
  const n = new Uint32Array(buffer, 0, 1)[0];
  const ra = new Uint16Array(buffer, 4, n);
  const dec = new Int16Array(buffer, 4 + 2 * n, n);
  const far = new Uint16Array(buffer, 4 + 4 * n, n);
  const lit = new Uint8Array(buffer, 4 + 6 * n, n);
  const speed = buffer.byteLength >= 4 + 8 * n ? new Int8Array(buffer, 4 + 7 * n, n) : new Int8Array(n).fill(UNMEASURED); // (an older copy, still cached, hasn't it)
  const at = new Float32Array(3 * n);
  const light = new Float32Array(n);
  const tint = new Uint8Array(3 * n);
  const v = new THREE.Vector3();
  const [old, young] = [OLD, YOUNG].map((c) => c.map((k) => Math.round(255 * k)));
  for (let i = 0; i < n; i++) {
    if (i % DECODE_AT_ONCE === DECODE_AT_ONCE - 1) await new Promise((resolve) => setTimeout(resolve, 12));
    fromRaDec((ra[i] / 65536) * 2 * Math.PI, (dec[i] / 32767) * (Math.PI / 2), v).multiplyScalar((far[i] / 65535) * MOST * MPC).toArray(at, 3 * i);
    light[i] = 0.03 * 100 ** ((lit[i] & 127) / 127);
    tint.set(lit[i] & 128 ? old : young, 3 * i);
  }
  return { at, light, tint, speed: speed.slice() };
}

const material = () =>
  new THREE.ShaderMaterial({
    name: 'CosmicWeb',
    uniforms: { eye: { value: new THREE.Vector3() }, scale: { value: 1 }, from: { value: 1 }, px: { value: 1 }, strength: { value: 1 }, share: { value: 1 }, redshift },
    vertexShader: /* glsl */ `
      ${REDSHIFT_GLSL}
      ${CROWDING_GLSL}
      uniform float share;
      uniform vec3 eye; // light years from the Sun
      uniform float scale; // world m a light year
      uniform float from; // light years: how far off what's looked at is
      uniform float px;
      uniform float strength;
      attribute float light;
      attribute vec3 tint;
      attribute float speed;
      varying vec3 vColor;
      varying float vSize;
      void main() {
        vec3 to = position - eye;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(to * scale, 1.0);
        gl_Position.z = gl_Position.w * 0.999999; // (at infinity)
        float nearer = clamp(from / max(length(to), 1.0), 0.1, 2.0);
        vSize = clamp(1.5 * nearer * (0.85 + 0.15 * light), 1.2, 3.6) * px;
        gl_PointSize = vSize;
        vColor = redshifted(tint, speed) * strength * pow(light, 0.8) * min(nearer * nearer, 1.6) * kept(share);
        if (max(vColor.r, vColor.b) < 0.003) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // (not seen)
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vSize;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(vColor * (vSize < 2.5 ? 1.0 : max(0.0, 1.0 - r * r) * 1.5), 1.0); // (as shown, not linear: they're added up on the screen)
      }`,
    transparent: false,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });

export class CosmicWeb {
  /** Its `group` goes in GalaxyCloud's; `order`: its renderOrder. */
  constructor(order) {
    this.order = order;
    this.group = new THREE.Group();
    this.group.name = 'cosmicWeb';
    this.first = { file: 'cosmic-web.bin', points: null, askAt: 0 };
    this.more = matchMedia('(pointer: coarse)').matches ? null : { file: 'cosmic-web-more.bin', points: null, askAt: 0 }; // (not on phones and headsets)
    this.gone = false;
  }

  load(part) {
    if (performance.now() < part.askAt) return;
    part.askAt = Infinity;
    fetch(`${import.meta.env.BASE_URL}data/${part.file}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then(decode)
      .then(({ at, light, tint, speed }) => {
        if (this.gone) return;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(at, 3));
        geometry.setAttribute('light', new THREE.BufferAttribute(light, 1));
        geometry.setAttribute('tint', new THREE.BufferAttribute(tint, 3, true));
        geometry.setAttribute('speed', new THREE.BufferAttribute(speed, 1));
        part.count = light.length;
        takeTurns(geometry);
        part.points = new THREE.Points(geometry, material());
        part.points.frustumCulled = false;
        part.points.renderOrder = this.order;
        part.points.raycast = () => {};
        this.group.add(part.points);
      })
      .catch((e) => {
        part.askAt = performance.now() + RETRY_MS;
        console.warn('[earth] the cosmic web unavailable:', e?.message ?? e);
      });
  }

  /** Per frame: from `eye` (light years), at `scale` (world m a light year); `sun`, how far that is from the Sun; `from`, how far off what's looked at is taken to be; `dpr`; `xr`. */
  update(eye, scale, sun, from, dpr, xr) {
    if (sun > LOAD_FROM) this.load(this.first);
    const strength = webStrength(sun);
    this.group.visible = strength > 0.005;
    if (!this.group.visible) return;
    const off = Math.log10(Math.max(from, LEAST));
    const more = this.more && !xr ? 1 - THREE.MathUtils.smoothstep(off, MORE_IN[1], MORE_IN[0]) : 0;
    if (more > 0 && this.first.points) this.load(this.more);
    // (from further out, more of them lie on one another)
    const each = strength * THREE.MathUtils.lerp(0.75, 0.085, THREE.MathUtils.smoothstep(off, 7.7, 9.3)) * (xr ? 1.6 : 1);
    this.place(this.first, each, eye, scale, from, xr ? 0.7 * dpr : dpr, xr ? XR_SHARE : 1);
    if (this.more) this.place(this.more, each * more * MORE_LIGHT, eye, scale, from, dpr, 1);
  }

  place({ points, count }, strength, eye, scale, from, px, share) {
    if (!points) return;
    points.visible = strength > 0.001;
    if (!points.visible) return;
    points.geometry.setDrawRange(0, Math.round(share * count));
    const u = points.material.uniforms;
    u.eye.value.copy(eye);
    u.scale.value = scale;
    u.from.value = Math.max(from, LEAST);
    u.px.value = px;
    u.strength.value = strength;
    u.share.value = shareFrom(from, CROWDED);
  }

  dispose() {
    this.gone = true;
    for (const part of [this.first, this.more]) {
      part?.points?.geometry.dispose();
      part?.points?.material.dispose();
    }
  }
}
