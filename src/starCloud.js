import * as THREE from 'three';
import { SkyNames } from './constellations.js';
import { SKY_LY } from './EarthPose.js';
import { CROWDING_GLSL, shareFrom, takeTurns } from './crowding.js';
import { REDSHIFT_GLSL, redshift, UNMEASURED } from './redshift.js';
import { fromRaDec } from './sky.js';

// Layers → Milky Way Stars, in Space: the Milky Way's stars where they really are, a point each, from public/data/stars-3d.bin
// (made by scripts/make-star-cloud.py): AT-HYG's near us, a random sample of Gaia's giants out to where it can tell
// how far they are, and beyond them the Cepheids and the globular clusters. No survey has the whole Galaxy: past
// its centre there's little but those.
//
// From the Sun they lie over the Sky Map's own; going away from it (EarthPose `out`) they part, the Sky Map
// fading (`skyLeft`). Each star's as bright as it would look from where you are, the faintest shown (`limitFrom`)
// fainter the further out, as eyes get used to the dark: else the whole Galaxy, seen from outside, would be black.

const DEG = Math.PI / 180;
const MAX_LOG2 = 18; // (as the script's)
const RETRY_MS = 20000;
const PC = 3.261564; // light years
const SUN = { mag: 4.83, colour: 0.82 };
const AHEAD = 3; // world m: what you're going round (the Sun, or a star flown to) is drawn this far off, for the 3D views
const RADIUS = 1e5; // (as SkyLayer.jsx's, from the Sun)

/** How much of the Sky Map is left, `ly` light years from the Sun: 1 there, none by 4, the nearest star's distance (the 3D stars part from its own, and each would be seen twice). */
export const skyLeft = (ly) => 1 - THREE.MathUtils.smoothstep(Math.log10(Math.max(ly, 1e-3)), -1, 0.6);
/** The faintest magnitude shown there. */
export const limitFrom = (ly) => 6.5 + 4.2 * Math.log10(Math.max(1, ly / 300));

/** How far out that's taken for: from the Sun, but less by something you've gone up to. */
export const seenFrom = (pose) => Math.min(pose.sunDistance, Math.max(pose.orbitDistance, 0.1 * pose.sunDistance));
/** Out among them, world m a light year. */
export const starScale = (pose) => AHEAD / Math.max(pose.orbitDistance, 1e-3);
// Leaving the Galaxy, over its Model, they fade further: by this much, from here to here (light years from the Sun, log10)
const LEAVING = { by: 0.85, from: [3.6, 4.7] };
// Out of the Galaxy, all of them together are a point, too bright by far: gone by there
const GONE = [5.3, 6];
const CROWDED = 2500; // light years: from further, fewer are drawn (crowding.js)
/** How bright they're drawn: less the more of them there are together, and less still over the Milky Way Model (they're mostly those near the Sun, and would drown it). */
const strengthFrom = (ly, model) => {
  const far = Math.log10(Math.max(1, ly));
  const { smoothstep } = THREE.MathUtils;
  return (1 - (model ? 0.93 : 0.8) * smoothstep(far, 2.4, 4.8)) * (model ? 1 - LEAVING.by * smoothstep(far, ...LEAVING.from) : 1);
};

/** A star's colour (linear), by Gaia's BP-RP: blue-white to orange, stronger than an eye would have it. */
const STOPS = [[-0.5, '#8fb0ff'], [0.2, '#c3d3ff'], [0.8, '#fff6ec'], [1.4, '#ffd9a8'], [2.2, '#ffb273'], [3.5, '#ff8a4c']].map(([at, c]) => [at, new THREE.Color(c)]);
const _c = new THREE.Color();
function colourOf(bpRp) {
  const i = Math.max(1, STOPS.findIndex(([at]) => at >= bpRp) === -1 ? STOPS.length - 1 : STOPS.findIndex(([at]) => at >= bpRp));
  const [[a, from], [b, to]] = [STOPS[i - 1], STOPS[i]];
  return _c.lerpColors(from, to, THREE.MathUtils.clamp((bpRp - a) / (b - a), 0, 1));
}

/** stars-3d.bin's stars, and the Sun first: { at (light years, the stars' frame), mag (absolute), colour, speed (redshift.js's speedCode) }. */
function decode(buffer) {
  const n = new Uint32Array(buffer, 0, 1)[0];
  const ra = new Uint16Array(buffer, 4, n);
  const dec = new Int16Array(buffer, 4 + 2 * n, n);
  const far = new Uint16Array(buffer, 4 + 4 * n, n);
  const seen = new Uint8Array(buffer, 4 + 6 * n, n);
  const tint = new Uint8Array(buffer, 4 + 7 * n, n);
  const at = new Float32Array(3 * (n + 1));
  const speed = new Int8Array(n + 1).fill(UNMEASURED);
  speed[0] = 0;
  if (buffer.byteLength >= 4 + 9 * n) speed.set(new Int8Array(buffer, 4 + 8 * n, n), 1); // (an older copy, still cached, hasn't it)
  const mag = new Float32Array(n + 1);
  const colour = new Uint8Array(3 * (n + 1));
  const colours = Array.from({ length: 256 }, (_, i) => colourOf(i / 42 - 0.5).toArray().map((v) => Math.round(v * 255)));
  mag[0] = SUN.mag;
  colour.set(colourOf(SUN.colour).toArray().map((v) => Math.round(v * 255)));
  const v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const ly = 2 ** ((far[i] / 65535) * MAX_LOG2);
    fromRaDec((ra[i] / 65536) * 2 * Math.PI, (dec[i] / 32767) * (Math.PI / 2), v).multiplyScalar(ly).toArray(at, 3 * (i + 1));
    mag[i + 1] = seen[i] / 12 - 2 - 5 * Math.log10(ly / PC / 10);
    colour.set(colours[tint[i]], 3 * (i + 1));
  }
  return { at, mag, colour, speed };
}

/** Points as bright as they'd look from `eye`: the stars', and the galaxies' (galaxyCloud.js). */
export const pointMaterial = () =>
  new THREE.ShaderMaterial({
    name: 'StarCloud',
    uniforms: { eye: { value: new THREE.Vector3() }, aside: { value: new THREE.Vector3() }, away: { value: 0 }, scale: { value: 1 }, limit: { value: 6.5 }, px: { value: 1 }, strength: { value: 1 }, share: { value: 1 }, redshift },
    vertexShader: /* glsl */ `
      ${REDSHIFT_GLSL}
      ${CROWDING_GLSL}
      uniform float share;
      uniform vec3 eye; // light years from the Sun
      uniform vec3 aside; // not away from it: where you are in the sky's ball (its wall at 1)
      uniform float away;
      uniform float scale; // world m a light year
      uniform float limit;
      uniform float px;
      uniform float strength;
      attribute float mag;
      attribute vec3 tint;
      attribute float speed;
      varying vec3 vColor;
      varying float vSize;
      varying float vLight;
      void main() {
        vec3 to = position - eye;
        float ly = length(to);
        // (magnitudes brighter than the faintest shown)
        float over = limit - (mag + 5.0 * log(max(ly, 1e-4) / ${(10 * PC).toFixed(5)}) / 2.302585);
        vec3 at = away > 0.5 ? to * scale : (ly > 0.0 ? to / ly - aside : vec3(0.0)) * ${RADIUS.toFixed(1)};
        gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 1.0);
        gl_Position.z = gl_Position.w * 0.999999; // (at infinity)
        float size = clamp(1.4 + 0.55 * max(over, 0.0), 1.4, 16.0) * px;
        gl_PointSize = size;
        vSize = size;
        vColor = redshift > 0.0 ? pow(redshifted(pow(tint, vec3(1.0 / 2.2)), speed), vec3(2.2)) : tint;
        vLight = strength * clamp(0.14 * pow(1.75, over), 0.0, 1.0) * (share < 0.999 ? kept(share) : 1.0);
        if (over < -2.0 || ly < 1e-5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // (not seen)
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vSize;
      varying float vLight;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float light = vSize < 2.5 ? 1.0 : pow(max(0.0, 1.0 - r), 1.4) * 1.6;
        gl_FragColor = vec4(vColor, 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb *= vLight * min(light, 1.0); // (as shown, not linear: they're added up on the screen)
      }`,
    transparent: false,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });

const STYLES = {
  star: { font: '600 12.5px', color: '#ffffff', mark: 'gap' },
  cluster: { font: '500 12px', color: '#ffe49a', mark: 'ring' },
  centre: { font: '600 13px', color: '#ffb3c1', mark: 'ring' },
};
const NAMED = 60; // at most
const NAME_EVERY = 6; // (frames)
const NAMED_WITHIN = 400000; // light years from the Sun: further, they'd all be on one another

/** The names of the stars you're among: the brightest from where you are (and the Sun's, always), placed where they're drawn. */
class StarNames extends SkyNames {
  constructor(rows, prepare) {
    super([], prepare);
    this.group.name = 'starNames';
    const all = rows.map(([name, ra, dec, ly, mag, kind]) => ({ name, ly: fromRaDec(ra * DEG, dec * DEG, new THREE.Vector3()).multiplyScalar(ly), mag, kind, style: STYLES[kind], at: new THREE.Vector3() }));
    this.all = [{ name: 'Sun', ly: new THREE.Vector3(), mag: SUN.mag, kind: 'sun', style: { font: '700 13px', color: '#ffe08a', mark: 'ring' }, at: new THREE.Vector3() }, ...all];
    this.count = 0;
  }

  /** Per frame, before `update`: seen from `eye` (light years), drawn at `scale`; `ly`, how far from the Sun; those brighter than `limit`. */
  see(eye, scale, ly, limit) {
    if (this.count++ % NAME_EVERY === 0) {
      const wanted = [];
      for (const m of this.all) {
        const d = m.ly.distanceTo(eye);
        const seen = m.mag + 5 * Math.log10(Math.max(d, 1e-4) / PC / 10);
        m.first = m.kind === 'sun' ? -1000 : m.kind === 'centre' ? (ly > 1500 ? -999 : Infinity) : seen;
        if (m.kind === 'cluster' && ly < 3000) m.first = Infinity; // (from near the Sun: the Location Markers' own)
        if (m.first < limit) wanted.push(m);
      }
      wanted.sort((a, b) => a.first - b.first);
      this.names = wanted.slice(0, NAMED);
    }
    for (const list of [this.names, this.shown, this.fader.fading]) {
      for (const m of list) {
        m.at.copy(m.ly).sub(eye).multiplyScalar(scale);
        m.sprite?.position.copy(m.at);
      }
    }
  }

  found(m) {
    return { name: m.name, lat: 0, lon: 0, star: m.ly.clone() };
  }

  housekeep() {} // (few enough to keep)
  dispose() {
    this.names = this.all;
    super.dispose();
  }
}

export class StarCloud {
  /** `prepare(sprite)`: a name's made to draw with the sky; `order`: the points' renderOrder. */
  constructor(prepare, order) {
    this.prepare = prepare;
    this.group = new THREE.Group();
    this.group.name = 'starCloud';
    this.group.visible = false;
    this.order = order;
    this.points = null;
    this.names = null;
    this.stars = null;
    this.askAt = 0;
    this.gone = false;
  }

  load() {
    if (performance.now() < this.askAt) return;
    this.askAt = Infinity;
    const get = (file, as) =>
      fetch(`${import.meta.env.BASE_URL}data/${file}`).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r[as]();
      });
    Promise.all([get('stars-3d.bin', 'arrayBuffer'), get('stars-3d-names.json', 'json')])
      .then(([buffer, { names }]) => {
        if (this.gone) return;
        const { at, mag, colour, speed } = decode(buffer);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(at, 3));
        geometry.setAttribute('mag', new THREE.BufferAttribute(mag, 1));
        geometry.setAttribute('tint', new THREE.BufferAttribute(colour, 3, true));
        geometry.setAttribute('speed', new THREE.BufferAttribute(speed, 1));
        takeTurns(geometry);
        this.points = new THREE.Points(geometry, pointMaterial());
        this.points.frustumCulled = false;
        this.points.renderOrder = this.order;
        this.points.raycast = () => {};
        this.stars = { at, mag }; // (light years, absolute: for the constellations' figures)
        this.names = new StarNames(names, this.prepare);
        this.group.add(this.points, this.names.group);
      })
      .catch((e) => {
        this.askAt = performance.now() + RETRY_MS;
        console.warn('[earth] the 3D stars unavailable:', e?.message ?? e);
      });
  }

  /** Per frame, the group turned to the stars and stood at the viewer: `pose`; `camera`; `height`, the view's (px); `named`: their names too (Location Markers); `others`: names to keep clear of; `model`: the Milky Way Model shows. */
  update(pose, camera, height, dpr, named, others, model) {
    this.load();
    if (!this.points) return;
    const u = this.points.material.uniforms;
    const ly = seenFrom(pose);
    u.eye.value.copy(pose.eye).multiplyScalar(pose.out ? SKY_LY : 0);
    u.aside.value.copy(pose.eye);
    u.away.value = pose.out ? 1 : 0;
    const scale = pose.out ? starScale(pose) : 1;
    u.scale.value = scale;
    u.limit.value = limitFrom(ly);
    u.px.value = dpr;
    u.share.value = pose.out ? shareFrom(ly, CROWDED) : 1;
    u.strength.value = pose.out ? THREE.MathUtils.lerp(strengthFrom(ly, model), strengthFrom(ly, false), model ? 0.4 * redshift.value : 0) * THREE.MathUtils.lerp(0.35, 1, THREE.MathUtils.smoothstep(Math.log10(Math.max(pose.sunDistance, 1e-3)), -1.3, 0)) : THREE.MathUtils.smoothstep(pose.skyDistance, 0.1, 0.8); // (magnified, the Sky Map's own are finer)
    // (Redshift: brighter, the Milky Way Model giving way to them, or their colours would be lost in it)
    // (^ coming in as they part from the Sky Map's own)
    if (pose.out) u.strength.value *= 1 - THREE.MathUtils.smoothstep(Math.log10(Math.max(1, pose.sunDistance)), ...GONE);
    this.points.visible = u.strength.value > 0.002;
    this.names.group.visible = named && pose.out && pose.sunDistance < NAMED_WITHIN;
    if (this.names.group.visible) {
      this.names.see(u.eye.value, scale, pose.sunDistance, limitFrom(ly) - 3.5);
      this.names.update(camera, height, 0, others);
    }
  }

  dispose() {
    this.gone = true;
    this.points?.geometry.dispose();
    this.points?.material.dispose();
    this.names?.dispose();
  }
}
