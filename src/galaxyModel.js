import * as THREE from 'three';
import { J2000_FROM_GALACTIC } from './sky.js';
import { skyLeft } from './starCloud.js';
import { redshift } from './redshift.js';

// Layers → Milky Way Model, with Milky Way Stars in Space: the whole Milky Way as a soft glow, for the most of it no survey has
// star by star. It's a model, not a map, from measurements:
//   - the arms: Reid et al. 2019 (https://arxiv.org/abs/1910.03357, table 2), log spirals fitted to young stars' radio
//     parallaxes, over the stretch each was fitted on (`from`, `to`: the stars', and round to where we look along the arm, at -60°). Past that, the far side above all, they're carried on
//     as spirals of about the same pitch: a guess.
//   - the disc (2.6 kpc in scale, 0.3 thick), and the bar (5 kpc either way, its near end 30° from the Sun's side) and
//     its bulge: Bland-Hawthorn & Gerhard 2016 (https://arxiv.org/abs/1602.07702).
// The clumps in it are noise. A picture of it from above (`plan`), once made, is given its thickness in the shader, which
// adds up its light, less the dust's shade, along each pixel's line of sight: so it's right from anywhere, inside it too.

const DEG = Math.PI / 180;
const KPC = 3261.564; // light years
const CENTRE = 8.177; // kpc from the Sun (starCloud.js's Galactic Centre, 26,670 light years)
const EDGE = 17; // kpc: nothing further from the centre
const THICK = 2; // kpc: nor from its plane
const PLAN = 512; // px across
const STEPS = { window: 44, xr: 24 };
const GRAIN = { window: 1, xr: 3 }; // levels (of 256): a headset's picture is smoothed, and cut to levels again, on its way to the eyes: a grain of one is lost there, and the bands are back
const GAIN = [0.22, 1.1]; // how bright it's taken for: in the disc, and well outside it
const _at = new THREE.Vector3();
const _toGalactic = J2000_FROM_GALACTIC.clone().invert();

// { kink: the azimuth from the Sun's side, the way it turns (degrees) and the radius (kpc) the two spirals meet at; pitch either side (degrees); width (kpc) }.
// `inTo`, `outTo`: carried on in to, and out to, these radii (kpc), at pitch `on`. `young`, `old`: how strong in young stars, and in old (mostly in two arms)
const ARMS = [
  { name: '3-kpc', from: -60, to: 60, kink: [15, 3.52], pitch: [-4.2, -4.2], width: 0.18, inTo: 9, outTo: 0, on: 4.2, young: 0.3, old: 0.15 },
  { name: 'Norma', from: -60, to: 54, kink: [18, 4.46], pitch: [-1, 19.5], width: 0.2, inTo: 3.3, outTo: 10.5, on: 12.4, young: 0.8, old: 0.25 }, // (on round to meet the Outer)
  { name: 'Scutum-Centaurus', from: -60, to: 104, kink: [23, 4.91], pitch: [14.1, 12.1], width: 0.23, inTo: 3.6, outTo: 15.5, on: 10, young: 1, old: 0.8 },
  { name: 'Sagittarius-Carina', from: -60, to: 97, kink: [24, 6.04], pitch: [17.1, 1], width: 0.27, inTo: 4, outTo: 15, on: 10, young: 0.9, old: 0.2 },
  { name: 'Local', from: -8, to: 34, kink: [9, 8.26], pitch: [11.4, 11.4], width: 0.31, inTo: 7.4, outTo: 9, on: 11.4, young: 0.55, old: 0.15 },
  { name: 'Perseus', from: -23, to: 115, kink: [40, 8.87], pitch: [10.3, 8.7], width: 0.35, inTo: 4, outTo: 15.5, on: 10, young: 1, old: 0.8 },
  { name: 'Outer', from: -16, to: 71, kink: [18, 12.24], pitch: [3, 9.4], width: 0.5, inTo: 10.5, outTo: 15.5, on: 9.4, young: 0.7, old: 0.2 },
];
const tan = (d) => Math.tan(d * DEG);

/** An arm as { at(azimuth, unwound, degrees) -> its radius (kpc), least, most (its azimuths) }. */
export function spiral({ from, to, kink: [turn, radius], pitch: [out, inward], inTo, outTo, on }) {
  const fitted = (b) => radius * Math.exp(-(b - turn) * DEG * tan(b < turn ? out : inward));
  const [outer, inner] = [fitted(from), fitted(to)];
  return {
    at: (b) => (b < from ? outer * Math.exp((from - b) * DEG * tan(on)) : b > to ? inner * Math.exp(-(b - to) * DEG * tan(on)) : fitted(b)),
    least: from - Math.max(0, Math.log(outTo / outer) / tan(on)) / DEG,
    most: to + Math.max(0, Math.log(inner / inTo) / tan(on)) / DEG,
  };
}

const smooth = THREE.MathUtils.smoothstep;
/** Value noise, 0 to 1, over a lattice. */
function noise(x, y) {
  const hash = (i, j) => {
    const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [smooth(x - i, 0, 1), smooth(y - j, 0, 1)];
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(hash(i, j), hash(i + 1, j), u), THREE.MathUtils.lerp(hash(i, j + 1), hash(i + 1, j + 1), u), v);
}
const clumps = (x, y) => 0.5 * noise(x, y) + 0.3 * noise(2.1 * x + 7, 2.1 * y + 3) + 0.2 * noise(4.3 * x + 1, 4.3 * y + 9);

/** The Galaxy from above, the Sun toward -x and the way it turns there +y: old stars, young, dust, glowing gas (each the root of it, in half floats: 256 levels showed as bands). */
function* drawPlan() {
  const arms = ARMS.map((arm) => ({ ...arm, ...spiral(arm) }));
  const data = new Uint16Array(4 * PLAN * PLAN);
  for (let j = 0; j < PLAN; j++) {
    if (j % 8 === 7) yield;
    for (let i = 0; i < PLAN; i++) {
      const x = ((i + 0.5) / PLAN) * 2 * EDGE - EDGE;
      const y = ((j + 0.5) / PLAN) * 2 * EDGE - EDGE;
      const r = Math.hypot(x, y);
      if (r > EDGE) continue;
      const azimuth = Math.atan2(y, -x) / DEG;
      let young = 0;
      let old = 0;
      let lanes = 0;
      for (const arm of arms) {
        for (let b = azimuth + 360 * Math.ceil((arm.least - azimuth) / 360); b <= arm.most; b += 360) {
          const off = r - arm.at(b);
          const width = arm.width * (0.75 + r / 20);
          if (Math.abs(off) > 5 * width) continue;
          const ends = smooth(b, arm.least, arm.least + 25) * (1 - smooth(b, arm.most - 25, arm.most));
          young += ends * arm.young * Math.exp(-0.5 * (off / width) ** 2);
          old += ends * arm.old * Math.exp(-0.5 * (off / (1.9 * width)) ** 2);
          lanes += ends * arm.young * Math.exp(-0.5 * ((off + 0.9 * width) / (0.6 * width)) ** 2); // (along their inner edges)
        }
      }
      const fade = 1 - smooth(r, 12, EDGE);
      const disc = Math.exp(-(r - 4) / 2.6) * fade;
      const hole = smooth(r, 2, 4.5); // (little young, and little gas, about the bar)
      const c = clumps(1.6 * x, 1.6 * y);
      const fine = clumps(4 * x + 40, 4 * y + 11);
      const along = Math.exp(-(r - 5) / 4.5) * fade * hole;
      const out = [
        0.3 * disc * (0.6 + 0.9 * old) * (0.85 + 0.3 * c),
        0.55 * along * (0.07 + young) * (0.35 + 1.3 * c) * (0.6 + 0.8 * fine),
        0.5 * along * (0.16 + lanes + 0.25 * young) * (0.4 + 1.2 * fine),
        0.8 * along * young * smooth(fine, 0.6, 0.85),
      ];
      out.forEach((v, k) => (data[4 * (j * PLAN + i) + k] = THREE.DataUtils.toHalfFloat(Math.sqrt(Math.min(1, v)))));
    }
  }
  const texture = new THREE.DataTexture(data, PLAN, PLAN, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const PLAN_MS = 4; // so much of it drawn a frame, ahead of its being needed

const material = () =>
  new THREE.ShaderMaterial({
    name: 'GalaxyModel',
    uniforms: { plan: { value: null }, strength: { value: 1 }, gain: { value: 1 }, steps: { value: STEPS.window }, grainOf: { value: GRAIN.window }, turn: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vAt; // kpc from the centre, z out of the plane
      varying vec3 vEye;
      void main() {
        vAt = position;
        vEye = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz; // (each eye's own)
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position.z = gl_Position.w * 0.999999; // (at infinity)
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D plan;
      uniform float strength;
      uniform float gain;
      uniform int steps;
      uniform float grainOf;
      uniform float turn; // (the grain's, another each frame in XR: the eye evens it out)
      varying vec3 vAt;
      varying vec3 vEye;
      const vec2 BAR = vec2(${(-Math.cos(30 * DEG)).toFixed(4)}, ${Math.sin(30 * DEG).toFixed(4)});

      float grain(vec2 p) { // 0 to 1, a different one each pixel
        vec3 q = fract((p + turn).xyx * vec3(0.1031, 0.1030, 0.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }

      void main() {
        vec3 way = normalize(vAt - vEye);
        // the stretch of the line in the disc's box
        vec3 inv = 1.0 / (way + vec3(lessThan(abs(way), vec3(1e-6))) * 1e-6);
        vec3 size = vec3(${EDGE.toFixed(1)}, ${EDGE.toFixed(1)}, ${THICK.toFixed(1)});
        vec3 a = (-size - vEye) * inv, b = (size - vEye) * inv;
        vec3 lo = min(a, b), hi = max(a, b);
        float t0 = max(max(max(lo.x, lo.y), lo.z), 0.0), t1 = min(min(hi.x, hi.y), hi.z);
        if (t1 <= t0) discard;
        // looked at more closely the nearer the plane, where it's thin
        float mid = clamp(-vEye.z * inv.z, t0, t1);
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float before = sqrt(mid - t0), span = before + sqrt(t1 - mid); // (every step on the line, either side of there)
        vec3 light = vec3(0.0);
        vec3 through = vec3(1.0);
        for (int i = 0; i < steps; i++) {
          float u = (float(i) + jitter) / float(steps) * span - before;
          float t = mid + u * abs(u);
          float dt = 2.0 * abs(u) * span / float(steps);
          vec3 p = vEye + way * t;
          float r = length(p.xy);
          float z = abs(p.z);
          vec4 m = texture2D(plan, p.xy / ${(2 * EDGE).toFixed(1)} + 0.5);
          m *= m * step(r, ${EDGE.toFixed(1)});
          float up = 1.0 / cosh(z / 0.3);
          // the bar, long and thin, and the bulge about its middle
          vec2 q = vec2(dot(p.xy, BAR), dot(p.xy, vec2(-BAR.y, BAR.x)));
          float bulge = 5.0 * exp(-length(vec3(q / vec2(0.8, 0.5), p.z / 0.4))) * (1.0 - smoothstep(1.0, ${THICK.toFixed(1)}, z)); // (none left at the box's top: it was cut off in a line)
          float bar = 0.55 * exp(-0.5 * (q.y * q.y / 0.3 + p.z * p.z / 0.06)) * (1.0 - smoothstep(3.4, 5.2, abs(q.x)));
          vec3 shines = vec3(1.0, 0.80, 0.58) * m.r * up * up + vec3(1.0, 0.72, 0.45) * (bulge + bar)
            + vec3(0.50, 0.70, 1.0) * m.g * exp(-z / 0.12) + vec3(1.0, 0.30, 0.42) * m.a * exp(-z / 0.1);
          vec3 dust = vec3(0.7, 1.0, 1.4) * 3.5 * m.b * exp(-z / 0.12) * dt + 1e-5;
          vec3 past = exp(-dust);
          light += through * shines * dt * (1.0 - past) / dust; // (the step's own light behind its own dust too)
          through *= past;
        }
        gl_FragColor = vec4(1.0 - exp(-gain * light), 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb = max(vec3(0.0), gl_FragColor.rgb - 0.1) / 0.9; // (its faintest dark, as an eye would have it, not a grey fog)
        gl_FragColor.rgb *= strength; // (as shown, not linear: added to the stars on the screen)
        // the screen's 256 levels are far enough apart in the dark to show as bands: a grain of a level or more hides them
        vec3 g = vec3(grain(gl_FragCoord.xy), grain(gl_FragCoord.xy + 57.3), grain(gl_FragCoord.xy + 113.9)) + vec3(grain(gl_FragCoord.xy + 171.1), grain(gl_FragCoord.xy + 229.7), grain(gl_FragCoord.xy + 283.3)) - 1.0;
        gl_FragColor.rgb += g * min(vec3(grainOf), 255.0 * gl_FragColor.rgb) / 255.0;
      }`,
    side: THREE.BackSide, // (seen from inside it too)
    transparent: false,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });

/** How strong it is, `ly` light years from the Sun: it comes in as the Sky Map goes, its glow taking over from the Milky Way's there. */
export const galaxyStrength = (ly) => 0.9 * (1 - skyLeft(ly));

export class GalaxyModel {
  constructor(order) {
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2 * EDGE, 2 * EDGE, 2 * THICK), material());
    this.mesh.name = 'galaxyModel';
    this.mesh.quaternion.copy(J2000_FROM_GALACTIC);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.raycast = () => {};
    this.mesh.visible = false;
    this.centre = new THREE.Vector3(CENTRE * KPC, 0, 0).applyQuaternion(J2000_FROM_GALACTIC); // (light years, the stars' frame)
  }

  /** A little of the plan drawn, for so long (ms) at most: called each frame ahead of its being seen, so nothing stops then. True once it's done. */
  prepare(ms = PLAN_MS) {
    const u = this.mesh.material.uniforms;
    if (u.plan.value) return true;
    this.drawing ??= drawPlan();
    const until = performance.now() + ms;
    do {
      const { done, value } = this.drawing.next();
      if (done) u.plan.value = value;
    } while (!u.plan.value && performance.now() < until);
    return Boolean(u.plan.value);
  }

  /** Per frame, in a group turned to the stars and stood at the viewer: `shown`; from `eye` (light years), at `scale` (world m a light year); `xr`. */
  update(shown, eye, scale, xr) {
    const { mesh } = this;
    const u = mesh.material.uniforms;
    u.strength.value = galaxyStrength(eye.length()) * (1 - 0.8 * redshift.value); // (it has no speeds measured: Redshift is the stars')
    mesh.visible = shown && u.strength.value > 0.005;
    if (!mesh.visible) return;
    this.prepare(Infinity);
    // (eyes used to the dark outside it, less so the deeper in)
    _at.copy(eye).sub(this.centre).divideScalar(KPC).applyQuaternion(_toGalactic);
    u.gain.value = THREE.MathUtils.lerp(...GAIN, smooth(Math.max(Math.abs(_at.z), Math.hypot(_at.x, _at.y) - 0.7 * EDGE), 0.5, 14));
    u.steps.value = xr ? STEPS.xr : STEPS.window;
    u.grainOf.value = xr ? GRAIN.xr : GRAIN.window;
    u.turn.value = xr ? (u.turn.value + 61.7) % 977 : 0;
    mesh.position.copy(this.centre).sub(eye).multiplyScalar(scale);
    mesh.scale.setScalar(scale * KPC);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.uniforms.plan.value?.dispose();
    this.mesh.material.dispose();
  }
}
