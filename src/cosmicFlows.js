import * as THREE from 'three';
import { CROWDING_GLSL } from './crowding.js';
import { J2000_FROM_GALACTIC } from './sky.js';

// Layers → Cosmic Flows, with Galaxies in Space: the way galaxies stream, over and above being carried apart as space grows: out of the
// voids, along the web's threads, toward the great crowds of them. Lines from public/data/cosmic-flows.bin (made by
// scripts/make-cosmic-flows.py from Carrick et al. 2015's velocities: worked out from where the galaxies are, not measured one by one;
// smoothed over 20 million light years; out to about 900 million light years, less sure the further).
//
// Glints run along them the way it goes, the faster the longer, its colour the speed. Sped up beyond measure: at 600 km/s a galaxy's gone some 25 million light years in all the time there's been.

const MPC = 3261564; // light years
const MOST = 300; // Mpc (as the script's)
const RETRY_MS = 20000;
const LOAD_FROM = 1e6; // light years from the Sun: nearer, they aren't wanted yet
const COMES_IN = [7.2, 7.9]; // ...(log10) they do from here to here
const LEAST = 6e7; // light years: seen as from at least this far off, so that beside one the rest aren't all dark
const CROWDED = 4.5e8; // light years: from further, fewer are drawn (crowding.js)
const XR_SHARE = 0.5; // (of them drawn in XR)
const EDGE = [7e8, 8.8e8]; // light years from the Sun: they fade out from here to here, where the map ends
const GLINT = 3; // how long a glint and the gap behind it are, in the file's "when" (Mpc per 100 km/s): 39 million light years at 400 km/s
const GLINT_S = 5; // ...and how long one takes to go that far
const WIDTH_PX = 1.7;
const LIGHT = 0.75;

const material = () =>
  new THREE.ShaderMaterial({
    name: 'CosmicFlows',
    uniforms: { eye: { value: new THREE.Vector3() }, scale: { value: 1 }, from: { value: 1 }, strength: { value: 1 }, share: { value: 1 }, time: { value: 0 }, viewport: { value: new THREE.Vector4(0, 0, 1, 1) }, widthPx: { value: WIDTH_PX } },
    vertexShader: /* glsl */ `
      ${CROWDING_GLSL}
      uniform vec3 eye; // light years from the Sun, galactic axes
      uniform float scale; // world m a light year
      uniform float from; // light years: how far off what's looked at is
      uniform float strength;
      uniform float share;
      uniform vec4 viewport;
      uniform float widthPx;
      attribute vec2 corner; // which end, which side
      attribute vec4 a; // this end (light years), and when it's passed
      attribute vec4 b;
      attribute vec4 more; // each end's speed (km/s), how much of it there is (the line's own ends fade)
      varying vec3 vColor;
      varying float vWhen;
      varying float vSide;
      vec3 colourOf(float speed) {
        float s = clamp((speed - 100.0) / 600.0, 0.0, 1.0);
        return s < 0.5 ? mix(vec3(0.24, 0.3, 0.95), vec3(0.2, 0.85, 0.75), s * 2.0) : mix(vec3(0.2, 0.85, 0.75), vec3(1.0, 0.8, 0.3), s * 2.0 - 1.0);
      }
      void main() {
        vec3 to = mix(a.xyz, b.xyz, corner.x) - eye;
        vec4 p = projectionMatrix * modelViewMatrix * vec4((a.xyz - eye) * scale, 1.0);
        vec4 q = projectionMatrix * modelViewMatrix * vec4((b.xyz - eye) * scale, 1.0);
        float nearer = clamp(from / max(length(to), 1.0), 0.0, 1.0);
        float light = strength * mix(0.12, 1.0, nearer) * mix(more.z, more.w, corner.x) * kept(share) * (1.0 - smoothstep(${EDGE.map((ly) => ly.toExponential(1)).join(', ')}, length(to + eye)));
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        if (min(p.w, q.w) <= 0.0 || light < 0.004) return; // (behind you, or not seen)
        vec2 along = (q.xy / q.w - p.xy / p.w) * viewport.zw;
        vec2 aside = length(along) > 1e-4 ? normalize(vec2(-along.y, along.x)) : vec2(1.0, 0.0);
        gl_Position = corner.x > 0.5 ? q : p;
        gl_Position.xy += aside * corner.y * widthPx / viewport.zw * gl_Position.w;
        gl_Position.z = gl_Position.w * 0.999999; // (at infinity)
        vColor = colourOf(mix(more.x, more.y, corner.x)) * light;
        vWhen = mix(a.w, b.w, corner.x);
        vSide = corner.y;
      }`,
    fragmentShader: /* glsl */ `
      uniform float time;
      varying vec3 vColor;
      varying float vWhen;
      varying float vSide;
      void main() {
        float on = fract(vWhen / ${GLINT.toFixed(1)} - time);
        float glint = on * on * on * smoothstep(1.0, 0.94, on); // (its head first)
        gl_FragColor = vec4(vColor * (0.2 + glint) * (1.0 - vSide * vSide * 0.6), 1.0); // (as shown, not linear: they're added up on the screen)
      }`,
    transparent: false,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });

/** cosmic-flows.bin's lines, a quad each stretch of them. */
function decode(buffer) {
  const [lines, points] = new Uint32Array(buffer, 0, 2);
  const at = new Int16Array(buffer, 8, 3 * points);
  const when = new Uint16Array(buffer, 8 + 6 * points, points);
  const counts = new Uint16Array(buffer, 8 + 8 * points, lines);
  const speed = new Uint8Array(buffer, 8 + 8 * points + 2 * lines, points);
  const n = points - lines;
  const [a, b, more] = [0, 1, 2].map(() => new Float32Array(4 * n));
  const turn = new Uint16Array(n);
  const perUnit = (MOST * MPC) / 32767;
  let p = 0;
  let k = 0;
  for (let line = 0; line < lines; line++) {
    const last = p + counts[line] - 1;
    const begins = ((line * 0.61803) % 1) * GLINT; // (not all in step)
    for (; p < last; p++, k++) {
      for (const [out, i] of [[a, p], [b, p + 1]]) out.set([at[i] * perUnit, at[points + i] * perUnit, at[2 * points + i] * perUnit, begins + when[i] / 100], 4 * k);
      const left = (i) => Math.min(1, (i - (last - counts[line] + 1)) / 2, (last - i) / 2);
      more.set([speed[p] * 5, speed[p + 1] * 5, left(p), left(p + 1)], 4 * k);
      turn[k] = Math.imul(line, 0x9e3779b1) >>> 16; // (a line goes whole)
    }
    p++;
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3)); // (three wants one)
  geometry.setAttribute('corner', new THREE.Float32BufferAttribute([0, -1, 1, -1, 0, 1, 1, 1], 2));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  for (const [name, data] of [['a', a], ['b', b], ['more', more]]) geometry.setAttribute(name, new THREE.InstancedBufferAttribute(data, 4));
  geometry.setAttribute('turn', new THREE.InstancedBufferAttribute(turn, 1, true));
  return { geometry, count: n };
}

const _turn = J2000_FROM_GALACTIC.clone().invert();

export class CosmicFlows {
  /** Its `group` goes in the StarCloud's (turned to the stars, at the viewer); `order`: its renderOrder. */
  constructor(order) {
    this.order = order;
    this.group = new THREE.Group();
    this.group.name = 'cosmicFlows';
    this.group.quaternion.copy(J2000_FROM_GALACTIC);
    this.group.visible = false;
    this.askAt = 0;
    this.mesh = null;
  }

  load() {
    if (performance.now() < this.askAt) return;
    this.askAt = Infinity;
    fetch(`${import.meta.env.BASE_URL}data/cosmic-flows.bin`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then((buffer) => {
        if (this.gone) return;
        const { geometry, count } = decode(buffer);
        this.count = count;
        this.mesh = new THREE.Mesh(geometry, material());
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = this.order;
        this.mesh.raycast = () => {};
        const u = this.mesh.material.uniforms;
        this.mesh.onBeforeRender = (renderer) => {
          renderer.getCurrentViewport(u.viewport.value); // (this eye's)
          u.widthPx.value = WIDTH_PX * (renderer.xr.isPresenting ? 1.3 : renderer.getPixelRatio());
        };
        this.group.add(this.mesh);
      })
      .catch((e) => {
        this.askAt = performance.now() + RETRY_MS;
        console.warn('[earth] the cosmic flows unavailable:', e?.message ?? e);
      });
  }

  /** Per frame: `shown`; `xr`; `from`, how far off what's looked at is (light years); from `eye` (light years), at `scale` (world m a light year); `sun`, how far that is from the Sun. */
  update(shown, xr, from, eye, scale, sun) {
    const strength = LIGHT * THREE.MathUtils.smoothstep(Math.log10(Math.max(1, sun)), ...COMES_IN);
    this.group.visible = shown && sun > LOAD_FROM;
    if (!this.group.visible) return;
    this.load();
    if (!this.mesh) return;
    this.mesh.visible = strength > 0.005;
    this.mesh.geometry.instanceCount = Math.round((xr ? XR_SHARE : 1) * this.count);
    const u = this.mesh.material.uniforms;
    u.eye.value.copy(eye).applyQuaternion(_turn);
    u.scale.value = scale;
    u.from.value = Math.max(from, LEAST);
    u.strength.value = strength;
    u.share.value = 1 / Math.hypot(1, from / CROWDED); // (lines shorten as they crowd: by the distance, not its square)
    u.time.value = (performance.now() / 1000 / GLINT_S) % 1;
  }

  dispose() {
    this.gone = true;
    this.mesh?.geometry.dispose();
    this.mesh?.material.dispose();
  }
}
