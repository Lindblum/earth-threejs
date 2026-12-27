import * as THREE from 'three';
import { MAGNETIC } from './sources.js';
import { WGS84_A, geodeticToEcef } from './geo.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, OVER_BLENDING, earthDepthUniforms } from './earthDepth.js';

// Layers → Magnetic Field: the Earth's magnetic field as dashes in space, each lying the way a
// compass free to tilt would there, coloured by its strength.
//
// The field's IGRF-14's (sources.js MAGNETIC): the sum of spherical harmonics to degree 13 that the
// field made in the Earth's core is measured to be, brought to today by its yearly change. The
// solar wind squashes the field by day and draws it into a tail by night from a few radii out:
// that's not in it.
//
// From far out, the dashes are strung along field lines (traced through the field from its magnetic
// equator, LINES_L radii out, and up from the poles), head to tail, so its shape is seen. Low down,
// where those are far apart, a lattice of them round you instead, its spacing with your height (in
// octaves, so it's still as you move).

const R = WGS84_A;
const REFERENCE = 6371200; // m: IGRF's radius
const DEGREE = 13;

/** IGRF's coefficients file → { g, h } ([n][m], nT) at decimal year `year`. */
export function igrfAt(text, year) {
  const lines = text.split('\n').filter((l) => l && l[0] !== '#');
  const years = lines.find((l) => l.startsWith('g/h')).trim().split(/\s+/).slice(3);
  const last = years.length - 2; // (the last epoch's column; after it, the change a year)
  const g = Array.from({ length: DEGREE + 1 }, () => new Float64Array(DEGREE + 1));
  const h = Array.from({ length: DEGREE + 1 }, () => new Float64Array(DEGREE + 1));
  let read = 0;
  for (const line of lines) {
    const [kind, n, m, ...values] = line.trim().split(/\s+/);
    if ((kind !== 'g' && kind !== 'h') || +n > DEGREE) continue;
    (kind === 'g' ? g : h)[n][m] = +values[last] + +values[last + 1] * (year - +years[last]);
    read++;
  }
  if (read !== DEGREE * (DEGREE + 2)) throw new Error(`IGRF: ${read} coefficients`);
  return { g, h };
}

// Schmidt's semi-normalized Legendre functions' recursion factors
const DIAGONAL = [1, 1];
for (let n = 2; n <= DEGREE; n++) DIAGONAL[n] = Math.sqrt((2 * n - 1) / (2 * n));
const _P = Array.from({ length: DEGREE + 1 }, () => new Float64Array(DEGREE + 2));
const _D = Array.from({ length: DEGREE + 1 }, () => new Float64Array(DEGREE + 2));

/** The field (nT, ECEF) of `model` at ECEF (x, y, z) (m), into `out` ([x, y, z]); harmonics to `degree`. */
export function fieldAt(model, x, y, z, out, degree = DEGREE) {
  const r = Math.hypot(x, y, z);
  const c = z / r;
  const s = Math.max(1e-9, Math.hypot(x, y) / r); // (the angle from the north pole's cosine, sine)
  const cp = x / (r * s);
  const sp = y / (r * s);
  const P = _P;
  const D = _D; // (dP / dθ)
  P[0][0] = 1;
  D[0][0] = 0;
  let br = 0;
  let bt = 0;
  let bp = 0;
  const q = REFERENCE / r;
  let k = q * q;
  for (let n = 1; n <= degree; n++) {
    k *= q; // (q^(n + 2))
    let cm = 1;
    let sm = 0;
    for (let m = 0; m <= n; m++) {
      if (m === n) {
        P[n][n] = DIAGONAL[n] * s * P[n - 1][n - 1];
        D[n][n] = DIAGONAL[n] * (s * D[n - 1][n - 1] + c * P[n - 1][n - 1]);
      } else {
        const w = 1 / Math.sqrt(n * n - m * m);
        const a = (2 * n - 1) * w;
        const b = m <= n - 2 ? Math.sqrt((n - 1) * (n - 1) - m * m) * w : 0;
        P[n][m] = a * c * P[n - 1][m] - (b && b * P[n - 2][m]);
        D[n][m] = a * (c * D[n - 1][m] - s * P[n - 1][m]) - (b && b * D[n - 2][m]);
      }
      const g = model.g[n][m];
      const h = model.h[n][m];
      const along = g * cm + h * sm;
      br += (n + 1) * k * along * P[n][m];
      bt -= k * along * D[n][m];
      if (m) bp += (k * m * (g * sm - h * cm) * P[n][m]) / s;
      const next = cm * cp - sm * sp;
      sm = sm * cp + cm * sp;
      cm = next;
    }
  }
  const across = br * s + bt * c;
  out[0] = across * cp - bp * sp;
  out[1] = across * sp + bp * cp;
  out[2] = br * c - bt * s;
  return out;
}

const LINES_L = [1.3, 1.7, 2.3, 3.2, 4.6, 6.6, 9.3, 13.2]; // radii: how far out each ring of lines crosses the magnetic equator
const AROUND = { full: 24, light: 16 }; // lines a ring
const POLAR = [[0.5, 1], [18, 12]]; // round each pole, open lines: degrees off it, how many
const OUT = 15; // radii: an open line's end
const GAP = { full: 0.048, light: 0.09 }; // radii between dashes at the ground, more further out
const DASH = [0.14, 0.75]; // a dash's length, of the gap
const WIDTH_PX = 2.2; // its lines' width, their soft edge included (CSS px)
const LINES_KM = [700, 2000]; // the lines grow in between these heights...
const LATTICE_KM = [1400, 900]; // ...and the lattice shrinks away
const TRACE_MS = 4; // a frame, tracing the lines
const CELLS = { full: 11, light: 7 }; // the lattice: this many each way round you...
const LEVELS = [0.35, 1, 1.9]; // ...at these heights over the ground (× its spacing)
const SPACING = 0.18; // about this much of your height over the ground
const LEAST_M = 1; // the spacing at least
const GROW_S = 0.4;
const EYE = [0.3, 0.55]; // a dash this near the eye (of its height over the ground) shrinks away (nearer isn't drawn: earthDepth.js)

const vertexShader = /* glsl */ `
${EARTH_DEPTH_PARS}
attribute vec2 corner; // (which end of it, 0 or 1; which side, -1 or 1)
attribute vec3 at;
attribute vec4 dash; // the way it points, and its length (m)
attribute float strength; // nT
uniform float grown;
uniform vec3 middle; // the lattice's (it fades toward its edge), from \`at\`'s origin...
uniform float edge; // ...and how far that is (m; 0: no edge)
uniform mat4 ecefFromWorld;
uniform vec3 eyeFrom; // \`at\`'s origin (ECEF)
uniform vec2 eyeRange; // m
uniform vec4 viewport;
uniform float widthPx;
varying vec4 vColor;
varying float vSide;
vec3 strengthColor(float nT) {
  float t = clamp((log(nT) - 2.6) / (11.05 - 2.6), 0.0, 1.0); // 14 nT to 63,000
  vec3 weak = vec3(0.10, 0.16, 0.75);
  vec3 mid = vec3(0.62, 0.12, 0.85);
  vec3 strong = vec3(1.0, 0.30, 0.22);
  vec3 most = vec3(1.0, 0.82, 0.25);
  return t < 0.45 ? mix(weak, mid, t / 0.45) : t < 0.8 ? mix(mid, strong, (t - 0.45) / 0.35) : mix(strong, most, (t - 0.8) / 0.2);
}
void main() {
  vec3 eye = (ecefFromWorld * vec4(cameraPosition, 1.0)).xyz - eyeFrom;
  float shown = grown * smoothstep(eyeRange.x, eyeRange.y, distance(eye, at));
  if (edge > 0.0) shown *= 1.0 - smoothstep(0.5, 1.0, distance(at, middle) / edge);
  vec3 tip = at + dash.xyz * 0.5 * dash.w;
  vec3 from = at - dash.xyz * 0.5 * dash.w;
  vec4 a = projectionMatrix * modelViewMatrix * vec4(from, 1.0);
  vec4 b = projectionMatrix * modelViewMatrix * vec4(tip, 1.0);
  vec4 here = corner.x < 0.5 ? a : b;
  vec2 d = (b.xy / b.w - a.xy / a.w) * viewport.zw;
  vec2 side = length(d) > 1e-6 ? normalize(vec2(-d.y, d.x)) : vec2(1.0, 0.0);
  here.xy += side * corner.y * widthPx / viewport.zw * here.w;
  gl_Position = here;
  ${EARTH_DEPTH}
  if (shown < 0.01 || min(a.w, b.w) <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // (nothing)
  vSide = corner.y;
  vColor = vec4(strengthColor(strength), 0.9 * shown);
}
`;

const fragmentShader = /* glsl */ `
varying vec4 vColor;
varying float vSide;
void main() {
  gl_FragColor = vec4(vColor.rgb, vColor.a * (1.0 - smoothstep(0.45, 1.0, abs(vSide))));
  #include <colorspace_fragment>
}
`;

/** A dash: a strip. */
const CORNERS = new Float32Array([0, -1, 1, -1, 1, 1, 0, -1, 1, 1, 0, 1]);

/** Dashes: a mesh of up to `most`, filled with set(). */
class Dashes {
  constructor(most, name) {
    this.data = { at: new Float32Array(most * 3), dash: new Float32Array(most * 4), strength: new Float32Array(most) };
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(CORNERS.length * 1.5), 3)); // (three's own count of them; placed in the shader)
    geometry.setAttribute('corner', new THREE.BufferAttribute(CORNERS, 2));
    geometry.setAttribute('at', new THREE.InstancedBufferAttribute(this.data.at, 3));
    geometry.setAttribute('dash', new THREE.InstancedBufferAttribute(this.data.dash, 4));
    geometry.setAttribute('strength', new THREE.InstancedBufferAttribute(this.data.strength, 1));
    geometry.instanceCount = 0;
    this.uniforms = { grown: { value: 0 }, viewport: { value: new THREE.Vector4(0, 0, 1, 1) }, widthPx: { value: WIDTH_PX }, middle: { value: new THREE.Vector3() }, edge: { value: 0 }, eyeFrom: { value: new THREE.Vector3() }, eyeRange: { value: new THREE.Vector2(0, 1) } };
    this.mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ name, vertexShader, fragmentShader, uniforms: this.uniforms, ...OVER_BLENDING, depthWrite: false, side: THREE.DoubleSide }));
    Object.assign(this.uniforms, earthDepthUniforms);
    this.mesh.name = name;
    this.mesh.onBeforeRender = (renderer) => {
      renderer.getCurrentViewport(this.uniforms.viewport.value); // (this eye's)
      this.uniforms.widthPx.value = WIDTH_PX * (renderer.xr.isPresenting ? 1.4 : renderer.getPixelRatio());
    };
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = EARTH_ORDER.clouds - 1; // (after the ground; clouds and auroras in front go over them)
    this.mesh.raycast = () => {};
    this.mesh.visible = false;
    this.most = most;
    this.count = 0;
  }

  add(x, y, z, b, length) {
    if (this.count >= this.most) return;
    const i = this.count++;
    const f = Math.hypot(b[0], b[1], b[2]);
    this.data.at.set([x, y, z], i * 3);
    this.data.dash.set([b[0] / f, b[1] / f, b[2] / f, length], i * 4);
    this.data.strength[i] = f;
  }

  upload() {
    const { geometry } = this.mesh;
    geometry.instanceCount = this.count;
    for (const name of ['at', 'dash', 'strength']) geometry.attributes[name].needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

export class MagneticField {
  /** `light`: fewer dashes (headsets); `ecefFromWorld`: the uniform. */
  constructor(light, ecefFromWorld) {
    this.light = light;
    this.lines = new Dashes(48000, 'magnetic field lines');
    const across = 2 * (light ? CELLS.light : CELLS.full) + 1;
    this.lattice = new Dashes(across * across * LEVELS.length, 'magnetic field near');
    for (const a of [this.lines, this.lattice]) a.uniforms.ecefFromWorld = ecefFromWorld;
    this.group = new THREE.Group();
    this.group.name = 'magnetic field';
    this.group.add(this.lines.mesh, this.lattice.mesh);
    this.status = 'Loading…';
    this.load();
  }

  load() {
    fetch(MAGNETIC.url, { credentials: 'omit' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then((text) => {
        if (this.gone) return;
        const now = new Date();
        const start = Date.UTC(now.getUTCFullYear(), 0);
        const year = now.getUTCFullYear() + (now - start) / (Date.UTC(now.getUTCFullYear() + 1, 0) - start);
        this.model = igrfAt(text, year);
        this.tracing = this.trace();
        this.status = `IGRF-14, ${year.toFixed(1)}`;
      })
      .catch((e) => {
        if (this.gone) return;
        this.status = 'Unavailable';
        console.warn('[earth] magnetic field unavailable:', e?.message ?? e);
        this.timer = setTimeout(() => this.load(), MAGNETIC.retryS * 1000);
      });
  }

  /** The field lines traced and their dashes made, a line a step (a generator: update runs it a few ms a frame). */
  *trace() {
    const { model } = this;
    // the dipole's axis, toward the north magnetic pole, and two ways across it
    const axis = new THREE.Vector3(-model.g[1][1], -model.h[1][1], -model.g[1][0]).normalize();
    const u = new THREE.Vector3(0, 0, 1).cross(axis).normalize();
    const w = axis.clone().cross(u);
    const at = (away, turn) => axis.clone().multiplyScalar(Math.cos(away)).addScaledVector(u, Math.sin(away) * Math.cos(turn)).addScaledVector(w, Math.sin(away) * Math.sin(turn));
    const around = this.light ? AROUND.light : AROUND.full;
    for (let i = 0; i < LINES_L.length; i++)
      for (let k = 0; k < around; k++) {
        const from = at(Math.PI / 2, ((k + (i % 2) / 2) / around) * 2 * Math.PI).multiplyScalar(LINES_L[i] * R);
        this.string(from, 1, true);
        this.string(from, -1, false);
        yield;
      }
    for (const pole of [1, -1])
      for (const [off, n] of POLAR)
        for (let k = 0; k < n; k++) {
          // (northern lines come in: followed back from the ground, out)
          this.string(at((off * Math.PI) / 180, (k / n) * 2 * Math.PI).multiplyScalar(pole * 1.02 * R), -pole, true);
          yield;
        }
    this.lines.upload();
  }

  /** Arrows along the line through `from`, following the field (`way` 1) or back along it (-1), to the ground or OUT; `first`: one at `from` too. */
  string(from, way, first) {
    const p = from.clone();
    const b = [0, 0, 0];
    const mid = [0, 0, 0];
    const gapAt = (r) => (this.light ? GAP.light : GAP.full) * R * (r / R) ** 0.25;
    let since = first ? Infinity : 0;
    for (let i = 0; i < 4000; i++) {
      const r = p.length();
      if (r < R || r > OUT * R) return;
      const degree = r > 5 * R ? 3 : r > 2 * R ? 5 : DEGREE; // (the finer parts fall off fast)
      fieldAt(this.model, p.x, p.y, p.z, b, degree);
      const gap = gapAt(r);
      if (since >= gap * 0.999) {
        this.lines.add(p.x, p.y, p.z, b, gap * THREE.MathUtils.lerp(...DASH, THREE.MathUtils.clamp((Math.log(Math.hypot(...b)) - 2.6) / 8.2, 0, 1)));
        since = 0;
      }
      // a step along it: a third of the gap (far out, all of it), by its direction half way there
      const step = r > 3 * R ? gap : gap / 3;
      const k = (way * step) / 2 / Math.hypot(...b);
      fieldAt(this.model, p.x + b[0] * k, p.y + b[1] * k, p.z + b[2] * k, mid, degree);
      const l = (way * step) / Math.hypot(...mid);
      p.x += mid[0] * l;
      p.y += mid[1] * l;
      p.z += mid[2] * l;
      since += step;
    }
  }

  /** Per frame: `v` the viewer (Globe.update's), `ground` the ground's height under them (m). */
  update(v, ground) {
    if (!this.model) return;
    if (this.tracing) {
      const until = performance.now() + TRACE_MS;
      while (this.tracing && performance.now() < until) if (this.tracing.next().done) this.tracing = null;
    }
    const over = Math.max(1, v.h - ground);
    const km = over / 1000;
    const lines = this.tracing ? 0 : THREE.MathUtils.smoothstep(km, ...LINES_KM);
    const u = this.lines.uniforms;
    u.grown.value = lines;
    u.eyeRange.value.set(EYE[0] * over, EYE[1] * over);
    this.lines.mesh.visible = lines > 0;
    const near = 1 - THREE.MathUtils.smoothstep(km, LATTICE_KM[1], LATTICE_KM[0]);
    this.lattice.mesh.visible = near > 0;
    if (near > 0) this.lay(v, ground, over, near);
  }

  /** The lattice round the viewer: laid again as they come to another cell of it, or height. */
  lay(v, ground, over, near) {
    const { lattice } = this;
    const u = lattice.uniforms;
    // (its octave kept till the height's well into the next)
    const octave = Math.log2(Math.max(LEAST_M, SPACING * over));
    if (this.octave == null || Math.abs(octave - this.octave) > 0.7) {
      this.octave = Math.round(octave);
      this.grownAt = performance.now();
      this.cell = null;
    }
    const s = 2 ** this.octave;
    const floor = Math.round(ground / (s / 2)) * (s / 2);
    const rowStep = s / R;
    const row = Math.round(v.lat / rowStep);
    const columnsAt = (lat) => Math.max(3, Math.round((2 * Math.PI * Math.max(0, Math.cos(lat))) / rowStep));
    const cell = `${row} ${Math.round((v.lon / (2 * Math.PI)) * columnsAt(row * rowStep))} ${floor}`;
    if (cell !== this.cell) {
      this.cell = cell;
      const n = this.light ? CELLS.light : CELLS.full;
      const o = geodeticToEcef(v.lat, v.lon, ground);
      lattice.mesh.position.set(...o);
      lattice.mesh.updateMatrixWorld(true);
      u.eyeFrom.value.set(...o);
      lattice.count = 0;
      const p = [0, 0, 0];
      const b = [0, 0, 0];
      for (let j = -n; j <= n; j++) {
        const lat = (row + j) * rowStep;
        if (Math.abs(lat) > Math.PI / 2) continue;
        const columns = columnsAt(lat); // (each row's own, so it's the same row wherever it's seen from)
        const middle = Math.round((v.lon / (2 * Math.PI)) * columns);
        const wide = Math.min(n, Math.floor((columns - 1) / 2));
        for (let i = -wide; i <= wide; i++)
          for (const level of LEVELS) {
            geodeticToEcef(lat, ((middle + i) / columns) * 2 * Math.PI, floor + level * s, p);
            fieldAt(this.model, p[0], p[1], p[2], b);
            lattice.add(p[0] - o[0], p[1] - o[1], p[2] - o[2], b, 0.34 * s);
          }
      }
      lattice.upload();
      u.edge.value = n * s;
    }
    u.middle.value.set(...geodeticToEcef(v.lat, v.lon, ground)).sub(u.eyeFrom.value); // (under the viewer)
    const t = Math.min(1, (performance.now() - this.grownAt) / 1000 / GROW_S);
    u.grown.value = near * t * (2 - t);
    u.eyeRange.value.set(EYE[0] * over, EYE[1] * over);
  }

  /** How far from the Earth's middle the furthest arrow is (m). */
  get reach() {
    return this.lines.mesh.visible ? OUT * 1.05 * R : 0;
  }

  dispose() {
    this.gone = true;
    clearTimeout(this.timer);
    this.lines.dispose();
    this.lattice.dispose();
  }
}
