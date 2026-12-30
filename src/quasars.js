import * as THREE from 'three';
import { CosmicNames } from './cosmicNames.js';
import { CROWDING_GLSL, shareFrom, takeTurns } from './crowding.js';
import { SKY_LY } from './EarthPose.js';
import { redshift, REDSHIFT_GLSL, redshiftCode } from './redshift.js';
import { fromRaDec } from './sky.js';
import { theVoid } from './theVoid.js';

// Layers → Quasars, with Galaxies in Space: past the cosmic web (cosmicWeb.js), the quasars, galaxies whose central black holes blaze, out to
// nearly 30 billion light years: 300,000 of them, a point each, from public/data/quasars.bin (made by scripts/make-quasars.py from Quaia, Gaia's and WISE's).
//
// Where they are is about right, not exact: most of their redshifts are estimates, off by a few per cent and some by far more, so no
// clump in them means anything. They're where they'd be today, though seen as they were up to 13 billion years ago. None toward the
// Milky Way's disc: its dust hides them.
//
// Their axes: where a quasar's jets point is measured for few. AXES are those of the MOJAVE survey (radio telescopes across the Earth) whose
// jet's direction on the sky and tilt from our line of sight are both known, the tilt an estimate from how fast it seems to move and how much brighter that
// makes it. Nearly all point almost at us, as it's those that look brightest, so get studied. Drawn far longer than they are.

const DEG = Math.PI / 180;
const MPC = 3261564; // light years
const MOST = 10000; // Mpc (as the script's)
const RETRY_MS = 20000;
const LOAD_FROM = 6e8; // light years from the Sun: nearer, they aren't wanted yet
const COMES_IN = [9.1, 9.65]; // ...(log10) they do from here to here
const NAMED_FROM = 1e9;
const LEAST = 1.5e9; // light years: seen as from at least this far off, so that beside one the rest aren't all dark
const LIGHT = 0.85; // how strong the points are
const XR_SHARE = 0.5; // (of them drawn in XR; the file's in random order)
const TINT = [0.7, 0.83, 1];
const VIEW = 4e8; // light years: how far off one's flown to
const AXIS = 1e8; // light years: how long half an axis is drawn, however far off it is
const CROWDED = 6e9; // light years: from further, fewer are drawn (crowding.js)
/** Why it's empty each side of the Milky Way: where the web's own say so (cosmic-names.json), but further. */
const HIDDEN = [[266.4, -28.94], [86.4, 28.94]].map(([ra, dec]) => ({ name: 'Hidden behind the Milky Way', kind: 'hiddenFar', ly: fromRaDec(ra * DEG, dec * DEG, new THREE.Vector3()).multiplyScalar(1.2e10) }));

/** How much of them there is, `ly` light years from the Sun. */
export const quasarStrength = (ly) => THREE.MathUtils.smoothstep(Math.log10(Math.max(1, ly)), ...COMES_IN);

/** Redshifts by distance (Mpc: H0 70, matter 0.3), as the script's the other way: [Mpc, z] each. */
function redshifts() {
  const out = [[0, 0]];
  const step = 0.02;
  let d = 0;
  const pace = (z) => 299792.458 / 70 / Math.sqrt(0.3 * (1 + z) ** 3 + 0.7);
  for (let z = 0; z < 9; z += step) out.push([(d += pace(z + step / 2) * step), z + step]);
  return out;
}

const DECODE_AT_ONCE = 60000; // quasars a turn (the view would stop a moment for them all)
/** quasars.bin's: { at (light years, the stars' frame), light, speed (redshift.js's redshiftCode) }. */
async function decode(buffer) {
  const n = new Uint32Array(buffer, 0, 1)[0];
  const ra = new Uint16Array(buffer, 4, n);
  const dec = new Int16Array(buffer, 4 + 2 * n, n);
  const far = new Uint16Array(buffer, 4 + 4 * n, n);
  const bright = new Uint8Array(buffer, 4 + 6 * n, n);
  const at = new Float32Array(3 * n);
  const light = new Float32Array(n);
  const speed = new Float32Array(n);
  const table = redshifts();
  const codes = Float32Array.from({ length: 1024 }, (_, i) => {
    const mpc = (i / 1023) * MOST;
    const k = Math.max(1, table.findIndex(([d]) => d >= mpc));
    const [[a, from], [b, to]] = [table[k - 1], table[k]];
    return redshiftCode(from + ((to - from) * (mpc - a)) / (b - a));
  });
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    if (i % DECODE_AT_ONCE === DECODE_AT_ONCE - 1) await new Promise((resolve) => setTimeout(resolve, 12));
    fromRaDec((ra[i] / 65536) * 2 * Math.PI, (dec[i] / 32767) * (Math.PI / 2), v).multiplyScalar((far[i] / 65535) * MOST * MPC).toArray(at, 3 * i);
    light[i] = THREE.MathUtils.clamp(10 ** (0.16 * (bright[i] / 20 - 5.3)), 0.25, 3); // (1: a middling one, of magnitude -25.3; less apart than they are)
    speed[i] = codes[Math.round((far[i] / 65535) * 1023)];
  }
  return { at, light, speed };
}

let told = null;
/** A promise of quasars.json's: { named: the famous ones, and those with axes, as cosmicPlaces' (`quasar`: true on their `ly`), axes: [{ ly, toward }] }. */
export function quasarPlaces() {
  told ??= fetch(`${import.meta.env.BASE_URL}data/quasars.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then(({ named, axes }) => {
      const place = (name, ra, dec, far, kind, others) => {
        const ly = fromRaDec(ra * DEG, dec * DEG, new THREE.Vector3()).multiplyScalar(far);
        return { name, kind, others, ly: Object.assign(ly, { view: Math.min(VIEW, far / 3), quasar: true }) };
      };
      const famous = named.map(([name, ra, dec, , far, , others]) => place(name, ra, dec, far, 'quasar', others));
      const names = new Set(famous.map((q) => q.name));
      return {
        named: [...famous, ...axes.filter(([name]) => !names.has(name)).map(([name, ra, dec, far]) => place(name, ra, dec, far, 'jet', []))],
        axes: axes.map(([, ra, dec, far, toward]) => ({ ly: fromRaDec(ra * DEG, dec * DEG, new THREE.Vector3()).multiplyScalar(far), toward })),
      };
    })
    .catch((e) => {
      told = null; // (asked again next time)
      throw e;
    });
  return told;
}

const ADDED = { transparent: false, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor };
const uniforms = () => ({ eye: { value: new THREE.Vector3() }, scale: { value: 1 }, from: { value: 1 }, px: { value: 1 }, strength: { value: 1 }, share: { value: 1 }, redshift });

const pointMaterial = () =>
  new THREE.ShaderMaterial({
    name: 'Quasars',
    uniforms: uniforms(),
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
      attribute float speed;
      varying vec3 vColor;
      varying float vSize;
      void main() {
        vec3 to = position - eye;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(to * scale, 1.0);
        gl_Position.z = gl_Position.w * 0.999999; // (at infinity)
        float nearer = clamp(from / max(length(to), 1.0), 0.55, 1.8); // (not far apart, or the far ones would brighten as you leave)
        vSize = clamp(1.3 * nearer * (0.7 + 0.4 * light), 1.2, 7.0) * px;
        gl_PointSize = vSize;
        vColor = redshifted(vec3(${TINT.join(', ')}), speed) * strength * light * min(nearer, 1.5) * kept(share);
        if (vColor.b < 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // (not seen)
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vSize;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(vColor * (vSize < 2.5 ? 1.0 : pow(max(0.0, 1.0 - r), 1.5) * 2.2), 1.0); // (as shown, not linear: they're added up on the screen)
      }`,
    ...ADDED,
  });

const axisMaterial = () =>
  new THREE.ShaderMaterial({
    name: 'QuasarAxes',
    uniforms: uniforms(),
    vertexShader: /* glsl */ `
      uniform vec3 eye;
      uniform float scale;
      uniform float strength;
      attribute vec3 toward; // the way of the jet nearer us; the other's the opposite
      attribute float along; // 0 at the quasar, 1 at that jet's end, -1 at the other's
      varying vec3 vColor;
      void main() {
        vec3 to = position - eye;
        float half_ = ${AXIS.toExponential(1)};
        gl_Position = projectionMatrix * modelViewMatrix * vec4((to + toward * along * half_) * scale, 1.0);
        gl_Position.z = gl_Position.w * 0.999999;
        // (further off, fainter as they shorten: they'd crowd together)
        vColor = strength * min(1.0, 50.0 * half_ / length(to)) * (along > 0.5 ? vec3(0.12, 0.3, 0.42) : along < -0.5 ? vec3(0.1, 0.06, 0.2) : vec3(0.55, 0.85, 1.0));
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() { gl_FragColor = vec4(vColor, 1.0); }`,
    ...ADDED,
  });

export class Quasars {
  /** `prepare(sprite)`: a name's made to draw with the sky; `order`: the points' renderOrder. Its `group` goes in the StarCloud's (turned to the stars, at the viewer). */
  constructor(prepare, order) {
    this.prepare = prepare;
    this.order = order;
    this.group = new THREE.Group();
    this.group.name = 'quasars';
    this.group.visible = false;
    this.askAt = 0;
    this.points = null;
    this.axes = null;
    this.names = null;
    this.landmarks = []; // (the named ones' places, in the Sky's ball: zoomed toward near one, it's toward it)
    this.gone = false;
  }

  load() {
    if (performance.now() < this.askAt) return;
    this.askAt = Infinity;
    const points = fetch(`${import.meta.env.BASE_URL}data/quasars.bin`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.arrayBuffer();
      })
      .then(decode);
    Promise.all([points, quasarPlaces()])
      .then(([{ at, light, speed }, { named, axes }]) => {
        if (this.gone) return;
        const famous = named.map((q) => q.ly);
        // (the named ones aren't in the file: put in first, for XR's share to have them)
        const all = new THREE.BufferGeometry();
        const joined = (first, rest) => {
          const out = new Float32Array(first.length + rest.length);
          out.set(first);
          out.set(rest, first.length);
          return out;
        };
        const table = redshifts();
        all.setAttribute('position', new THREE.BufferAttribute(joined(famous.flatMap((ly) => ly.toArray()), at), 3));
        all.setAttribute('light', new THREE.BufferAttribute(joined(famous.map(() => 3), light), 1));
        all.setAttribute('speed', new THREE.BufferAttribute(joined(famous.map((ly) => redshiftCode((table.find(([d]) => d * MPC >= ly.length()) ?? table.at(-1))[1])), speed), 1));
        this.count = light.length + famous.length;
        takeTurns(all);
        this.points = new THREE.Points(all, pointMaterial());

        const lines = new THREE.BufferGeometry();
        lines.setAttribute('position', new THREE.Float32BufferAttribute(axes.flatMap(({ ly }) => [0, 1, 2, 3].flatMap(() => ly.toArray())), 3));
        lines.setAttribute('toward', new THREE.Float32BufferAttribute(axes.flatMap(({ toward }) => [0, 1, 2, 3].flatMap(() => toward)), 3));
        lines.setAttribute('along', new THREE.Float32BufferAttribute(axes.flatMap(() => [0, 1, 0, -1]), 1));
        this.axes = new THREE.LineSegments(lines, axisMaterial());
        for (const mesh of [this.points, this.axes]) {
          mesh.frustumCulled = false;
          mesh.renderOrder = this.order;
          mesh.raycast = () => {};
        }
        this.names = new CosmicNames([...named, ...HIDDEN], this.prepare, NAMED_FROM);
        this.landmarks = famous.map((ly) => ly.clone().divideScalar(SKY_LY));
        this.group.add(this.points, this.axes, this.names.group);
      })
      .catch((e) => {
        this.askAt = performance.now() + RETRY_MS;
        console.warn('[earth] the quasars unavailable:', e?.message ?? e);
      });
  }

  /** Per frame, as GalaxyCloud's update; `taken`: the boxes of names to keep clear of. */
  update(shown, xr, from, eye, scale, sun, camera, height, dpr, named, taken) {
    this.group.visible = shown && sun > LOAD_FROM && theVoid.deep < 1;
    if (!this.group.visible) return;
    this.load();
    if (!this.points) return;
    const strength = quasarStrength(sun) * (1 - theVoid.deep);
    this.points.visible = this.axes.visible = strength > 0.005;
    this.points.geometry.setDrawRange(0, Math.round((xr ? XR_SHARE : 1) * this.count));
    for (const { material } of [this.points, this.axes]) {
      const u = material.uniforms;
      u.eye.value.copy(eye);
      u.scale.value = scale;
      u.from.value = Math.max(from, LEAST);
      u.px.value = xr ? 0.7 * dpr : dpr;
      u.strength.value = strength;
      u.share.value = shareFrom(from, CROWDED);
    }
    this.points.material.uniforms.strength.value *= LIGHT * (xr ? 0.9 : 1);
    this.names.group.visible = named && this.names.see(eye, scale, sun);
    if (this.names.group.visible) this.names.update(camera, height, 0, { boxes: taken });
  }

  dispose() {
    this.gone = true;
    for (const mesh of [this.points, this.axes]) {
      mesh?.geometry.dispose();
      mesh?.material.dispose();
    }
    this.names?.dispose();
  }
}
