import * as THREE from 'three';
import { SkyNames } from './constellations.js';
import { CosmicNames, cosmicPlaces } from './cosmicNames.js';
import { CosmicWeb } from './cosmicWeb.js';
import { SKY_LY } from './EarthPose.js';
import { REDSHIFT_GLSL, redshift, speedCode } from './redshift.js';
import { fromRaDec, J2000_FROM_GALACTIC } from './sky.js';
import { pointMaterial, skyLeft } from './starCloud.js';

// Layers → Galaxies, with Milky Way Stars in Space: past the Milky Way, the galaxies round it where they really are, a point each, from
// public/data/galaxies-near.json (made by scripts/make-near-galaxies.py from the Local Volume Database): each as bright as it would
// look from where you are, by the stars' own rule (starCloud.js). The biggest near us (SHAPES) are soft glows of their real size and tilt,
// turning to points as they shrink. Only galaxies found and measured are here: past 10 million light years, few but the bright ones' surroundings. Further out they
// go, and the cosmic web comes (cosmicWeb.js).

const DEG = Math.PI / 180;
const KPC = 3261.564; // light years
const LOOK = 0.8; // how strong the points are
const GOES = [7.7, 8.4]; // light years from the Sun (log10): from here to here they go, a knot in the middle of the web by then
/** The Milky Way itself, once it's small: at its centre. (starCloud.js's Galactic Centre) */
const HOME = { name: 'Milky Way', ly: new THREE.Vector3(26670, 0, 0).applyQuaternion(J2000_FROM_GALACTIC), mag: -20.9, speed: 0, wide: 50000, view: 220000 };

// What the near big ones are like: `disc`, its light's scale length and thickness (kpc); `tilt` from face-on, `along`, its long way's direction
// in the sky (east of north), `near`, the direction of the side nearer us (degrees); `bulge`, its size (kpc) and strength. Or a `cloud`: its spread (kpc) along
// the line of sight, `along`, and across that. Andromeda's: Courteau et al. 2011; Triangulum's: about, and which side's the nearer a guess;
// the Large Cloud's: Choi et al. 2018; the Small's, drawn out toward us: after Scowcroft et al. 2016.
const SHAPES = {
  'Andromeda Galaxy (M31)': { disc: [5.3, 0.6], tilt: 77, along: 38, near: 308, bulge: [1.1, 9], tint: ['#7f9dff', '#ffc27a'], wide: 20, view: 230000 },
  'Triangulum Galaxy (M33)': { disc: [1.9, 0.3], tilt: 54, along: 23, near: 293, bulge: [0.35, 1], tint: ['#7da4ff', '#ffdcae'], wide: 8, view: 85000 },
  'Large Magellanic Cloud': { disc: [1.4, 0.5], tilt: 26, along: 149, near: 59, bulge: [0.7, 0.6], tint: ['#8fadff', '#ffe0ba'], wide: 6, view: 50000 },
  'Small Magellanic Cloud': { cloud: [2.4, 1, 0.7], along: 45, tint: ['#8fadff', '#ffe0ba'], wide: 4, view: 40000 },
};
// a disc's light, falling off by its scale length, as three Gaussians: [how wide (scale lengths), how strong]
const DISC = [[0.42, 0.42], [1.15, 0.42], [2.3, 0.13]];
const PARTS = 4;
const REACH = 3.2; // (of the widest: nothing past it)

/** The way east and north are in the sky at direction `d`. */
function compass(d) {
  const east = new THREE.Vector3(-d.y, d.x, 0).normalize();
  return { east, north: new THREE.Vector3().crossVectors(d, east) };
}

/** A galaxy's glow: a box in its own frame (kpc), each pixel's line of sight through its Gaussians added up exactly. */
class Glow {
  constructor(shape, ly, speed, order) {
    const d = ly.clone().normalize();
    const { east, north } = compass(d);
    const toward = (deg) => north.clone().multiplyScalar(Math.cos(deg * DEG)).addScaledVector(east, Math.sin(deg * DEG));
    const long = toward(shape.along);
    const spreads = [];
    const lights = [];
    const [young, old] = shape.tint.map((c) => new THREE.Color(c));
    const frame = new THREE.Matrix4();
    if (shape.disc) {
      const [length, thick] = shape.disc;
      const near = toward(shape.near).multiplyScalar(Math.cos(shape.tilt * DEG)).addScaledVector(d, -Math.sin(shape.tilt * DEG)); // (in the disc, straight toward the nearer side)
      frame.makeBasis(long, near, new THREE.Vector3().crossVectors(long, near));
      for (const [wide, strong] of DISC) {
        spreads.push(new THREE.Vector3(wide * length, wide * length, thick));
        lights.push(new THREE.Vector3(...young.clone().lerp(old, wide < 0.5 ? 0.6 : 0.1).toArray()).multiplyScalar(strong / thick));
      }
      const [size, strong] = shape.bulge;
      spreads.push(new THREE.Vector3(size, size, 0.7 * size));
      lights.push(new THREE.Vector3(...old.toArray()).multiplyScalar((0.35 * strong) / size));
    } else {
      frame.makeBasis(d, long, new THREE.Vector3().crossVectors(d, long));
      const [deep, wide, high] = shape.cloud;
      for (const [by, strong] of [[1, 0.5], [0.45, 0.6]]) {
        spreads.push(new THREE.Vector3(deep, wide, high).multiplyScalar(by));
        lights.push(new THREE.Vector3(...young.clone().lerp(old, by < 1 ? 0.6 : 0.2).toArray()).multiplyScalar(strong / (by * wide)));
      }
    }
    while (spreads.length < PARTS) {
      spreads.push(new THREE.Vector3(1, 1, 1));
      lights.push(new THREE.Vector3());
    }
    const size = spreads.reduce((most, s) => most.max(s), new THREE.Vector3()).multiplyScalar(2 * REACH);
    this.ly = ly;
    this.wide = shape.wide * KPC;
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), glowMaterial(spreads, lights, speedCode(speed)));
    this.mesh.name = 'galaxyGlow';
    this.mesh.quaternion.setFromRotationMatrix(frame);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.raycast = () => {};
  }
}

const glowMaterial = (spreads, lights, speed) =>
  new THREE.ShaderMaterial({
    name: 'GalaxyGlow',
    uniforms: { spreads: { value: spreads }, lights: { value: lights }, strength: { value: 1 }, speed: { value: speed }, redshift },
    vertexShader: /* glsl */ `
      varying vec3 vAt; // kpc from its centre
      varying vec3 vEye;
      void main() {
        vAt = position;
        vEye = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz; // (each eye's own)
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position.z = gl_Position.w * 0.999999; // (at infinity)
      }`,
    fragmentShader: /* glsl */ `
      ${REDSHIFT_GLSL}
      uniform float speed;
      uniform vec3 spreads[${PARTS}];
      uniform vec3 lights[${PARTS}];
      uniform float strength;
      varying vec3 vAt;
      varying vec3 vEye;
      void main() {
        vec3 way = normalize(vAt - vEye);
        float to = -dot(vEye, way); // (from the point of the line nearest the centre: far off, the numbers stay small)
        vec3 at = vEye + way * to;
        vec3 light = vec3(0.0);
        for (int i = 0; i < ${PARTS}; i++) {
          vec3 w = way / spreads[i], p = at / spreads[i];
          float a = dot(w, w);
          float t = -dot(p, w) / a;
          vec3 c = p + w * t;
          float ahead = 0.5 + 0.5 * tanh(1.2 * clamp((to + t) * sqrt(0.5 * a), -4.0, 4.0)); // (how much of it isn't behind you)
          light += lights[i] * ahead * exp(-0.5 * dot(c, c)) * 2.5066 / sqrt(a);
        }
        gl_FragColor = vec4(1.0 - exp(-0.42 * light), 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb = max(vec3(0.0), gl_FragColor.rgb - 0.06) / 0.94; // (its faintest dark: no edge to the box)
        gl_FragColor.rgb = mix(gl_FragColor.rgb, max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)) * redshifted(vec3(1.0), speed), redshift);
        gl_FragColor.rgb *= strength; // (as shown, not linear: added on the screen)
      }`,
    side: THREE.BackSide, // (seen from inside it too)
    transparent: false,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });

const STYLES = {
  home: { font: '700 13px', color: '#ffe08a', mark: 'ring' },
  big: { font: '600 13px', color: '#e6d6ff', mark: 'ring' },
  dwarf: { font: '500 12px', color: '#bdb2dc', mark: 'ring' },
};
const NAMED = 45; // at most
const NAME_EVERY = 6; // (frames)
const NAMED_FROM = 30000; // light years from the Sun: nearer, the stars' names have it to themselves
const HOME_FROM = 150000; // ...and the Milky Way's own
/** How near one's flown to (light years): so it fills a good part of the view, a dwarf being little but a point. */
const viewOf = (half) => Math.min(30000, Math.max(3000, 12 * half));

class GalaxyNames extends SkyNames {
  constructor(all, prepare) {
    super([], prepare);
    this.group.name = 'galaxyNames';
    this.all = all;
    this.count = 0;
  }

  /** As starCloud.js's StarNames.see. */
  see(eye, scale, sun, limit, homeOnly) {
    if (this.count++ % NAME_EVERY === 0) {
      const wanted = [];
      for (const m of this.all) {
        const home = m.kind === 'home';
        m.first = home ? (sun > HOME_FROM ? -1000 : Infinity) : m.mag + 5 * Math.log10(Math.max(m.ly.distanceTo(eye), 1) / 32.61564);
        if (homeOnly && !home) continue;
        if (m.first < limit) wanted.push(m);
      }
      this.names = wanted.sort((a, b) => a.first - b.first).slice(0, NAMED);
    }
    for (const list of [this.names, this.shown, this.fader.fading]) {
      for (const m of list) {
        m.at.copy(m.ly).sub(eye).multiplyScalar(scale);
        m.sprite?.position.copy(m.at);
      }
    }
  }

  found(m) {
    return { name: m.name, lat: 0, lon: 0, star: Object.assign(m.ly.clone(), { view: m.view }) };
  }

  dispose() {
    this.names = this.all;
    super.dispose();
  }
}

let near = null;
/** A promise of the Milky Way and the galaxies near it: [{ name, ly (THREE.Vector3, light years), mag, speed (km/s away from us, or null), kind, view, shape (SHAPES') }], fetched once. */
export function nearGalaxies() {
  near ??= fetch(`${import.meta.env.BASE_URL}data/galaxies-near.json`)
    .then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    })
    .then(({ galaxies }) => [
      { ...HOME, kind: 'home' },
      ...galaxies.map(([name, ra, dec, ly, mag, half, speed]) => {
        const shape = SHAPES[name];
        return { name, ly: fromRaDec(ra * DEG, dec * DEG, new THREE.Vector3()).multiplyScalar(ly), mag, speed, kind: mag < -16.5 ? 'big' : 'dwarf', view: shape?.view ?? (mag < -18.5 ? 150000 : viewOf(half)), shape };
      }),
    ])
    .catch((e) => {
      near = null; // (asked again next time)
      throw e;
    });
  return near;
}

const RETRY_MS = 20000;
const _c = new THREE.Color();

export class GalaxyCloud {
  /** As StarCloud's: `prepare(sprite)`, `order`. Its `group` goes in the StarCloud's (turned to the stars, at the viewer). */
  constructor(prepare, order) {
    this.prepare = prepare;
    this.order = order;
    this.group = new THREE.Group();
    this.group.name = 'galaxyCloud';
    this.group.visible = false;
    this.web = new CosmicWeb(order);
    this.group.add(this.web.group);
    this.askAt = 0;
    this.points = null;
    this.names = null;
    this.farNames = null; // (the cosmic web's)
    this.glows = [];
    this.landmarks = []; // (the big ones' places, in the Sky's ball: EarthPose.zoomOut)
    this.gone = false;
  }

  load() {
    if (performance.now() < this.askAt) return;
    this.askAt = Infinity;
    Promise.all([nearGalaxies(), cosmicPlaces()])
      .then(([all, far]) => {
        if (this.gone) return;
        all.forEach(({ shape, ly, speed }, index) => shape && this.glows.push(Object.assign(new Glow(shape, ly, speed, this.order), { index })));
        this.home = { ly: HOME.ly, wide: HOME.wide, index: 0 };
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(all.flatMap((g) => g.ly.toArray()), 3));
        this.mag = new THREE.Float32BufferAttribute(all.map((g) => g.mag), 1);
        geometry.setAttribute('mag', this.mag);
        // (big ones warm, for their old stars; dwarfs paler)
        geometry.setAttribute('tint', new THREE.Float32BufferAttribute(all.flatMap((g) => _c.set(g.kind === 'dwarf' ? '#cfd8ff' : '#ffe7cb').toArray()), 3));
        geometry.setAttribute('speed', new THREE.BufferAttribute(new Int8Array(all.map((g) => speedCode(g.speed))), 1));
        this.points = new THREE.Points(geometry, pointMaterial());
        this.points.material.uniforms.away.value = 1;
        this.points.frustumCulled = false;
        this.points.renderOrder = this.order;
        this.points.raycast = () => {};
        this.all = all;
        this.landmarks = [...all.filter((g) => g.kind !== 'dwarf'), ...far.filter((g) => g.kind === 'cluster' || g.kind === 'super')].map((g) => g.ly.clone().divideScalar(SKY_LY));
        this.farNames = new CosmicNames(far, this.prepare);
        this.names = new GalaxyNames(all.map((g) => ({ ...g, style: STYLES[g.kind], at: new THREE.Vector3() })), this.prepare);
        this.group.add(...this.glows.map((g) => g.mesh), this.points, this.names.group, this.farNames.group);
      })
      .catch((e) => {
        this.askAt = performance.now() + RETRY_MS;
        console.warn('[earth] the galaxies unavailable:', e?.message ?? e);
      });
  }

  /**
   * Per frame: `shown`; `xr`; `from`, how far off what's looked at is (light years); from `eye` (light years), at `scale` (world m a light year); `sun`, how far that is from the Sun; `limit`, the faintest magnitude shown;
   * `camera`; `height`, the view's (px); `dpr`; `named`: their names too; `others`: names to keep clear of.
   */
  update(shown, xr, from, eye, scale, sun, limit, camera, height, dpr, named, others) {
    this.group.visible = shown;
    if (!shown) return;
    this.web.update(eye, scale, sun, from, dpr, xr);
    this.load();
    if (!this.points) return;
    const left = 1 - THREE.MathUtils.smoothstep(Math.log10(Math.max(1, sun)), ...GOES);
    const strength = LOOK * (1 - skyLeft(sun)) * left; // (they're in the Sky Map too)
    this.points.visible = left > 0;
    const u = this.points.material.uniforms;
    u.eye.value.copy(eye);
    u.scale.value = scale;
    u.limit.value = limit;
    u.px.value = dpr;
    u.strength.value = strength;
    const pxPerRad = (height / 2) * Math.abs(camera.projectionMatrix.elements[5] || 1);
    // a shape while it's big enough to be one, a point when it isn't
    for (const g of [this.home, ...this.glows]) {
      const px = (pxPerRad * g.wide) / Math.max(1, g.ly.distanceTo(eye));
      const small = 1 - THREE.MathUtils.smoothstep(px, 4 * dpr, 14 * dpr);
      const mag = small > 0.01 ? this.all[g.index].mag - 4.5 * Math.log10(small) : 99;
      if (Math.abs(this.mag.getX(g.index) - mag) > 0.01) {
        this.mag.setX(g.index, mag);
        this.mag.needsUpdate = true;
      }
      if (!g.mesh) continue;
      if (!left) {
        g.mesh.visible = false;
        continue;
      }
      g.mesh.visible = small < 0.99;
      g.mesh.material.uniforms.strength.value = strength * (1 - small);
      g.mesh.position.copy(g.ly).sub(eye).multiplyScalar(scale);
      g.mesh.scale.setScalar(scale * KPC);
    }
    this.names.group.visible = named && sun > NAMED_FROM;
    this.farNames.group.visible = named && this.farNames.see(eye, scale, sun);
    // (near, the web's before the small galaxies'; far off, only the Milky Way's left of theirs, and it's first)
    const taken = [...(others?.boxes ?? [])];
    for (const names of left < 0.5 ? [this.names, this.farNames] : [this.farNames, this.names]) {
      if (!names.group.visible) continue;
      if (names === this.names) names.see(eye, scale, sun, limit - 2.5, left < 0.5);
      names.update(camera, height, 0, { boxes: taken });
      taken.push(...names.boxes);
    }
  }

  dispose() {
    this.gone = true;
    this.web.dispose();
    for (const { mesh } of this.glows) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    this.points?.geometry.dispose();
    this.points?.material.dispose();
    this.names?.dispose();
    this.farNames?.dispose();
  }
}
