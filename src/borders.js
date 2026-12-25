import * as THREE from 'three';
import { BORDERS } from './sources.js';
import { WGS84_A } from './geo.js';
import { atmosphereUniforms } from './atmosphere.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, OVER_BLENDING, earthDepthUniforms } from './earthDepth.js';

// Layers → Country Borders: the lines between countries (Natural Earth's
// 1:10m countries: the arcs of their outlines two of them share, so no
// coastlines), lying on the ground: each point at the height of the ground
// drawn there (looked up from the tiles, a few thousand points a frame, those
// within sight first), so hills and mountains don't hide them, and drawn a
// little toward the eye (a share of its distance) so they stay over the
// ground between their points. Each segment's a strip a few pixels wide,
// facing the eye: a pale line with a dark edge, to show over any imagery.
// Under the clouds.

const POINTS_W = 1024; // the points' texture's width
const WIDTH_PX = 2.6; // a line's width, its dark edge included (CSS px)
const TOWARD_EYE = 0.004; // of the distance: drawn this much nearer
const REGROUND_PER_FRAME = 3000;

const vertexShader = /* glsl */ `
${EARTH_DEPTH_PARS}
uniform sampler2D points;
uniform mat4 ecefFromWorld;
uniform float widthPx;
uniform vec4 viewport;
attribute vec2 ends; // (its points' indices)
attribute vec2 corner; // (which end, 0 or 1; which side, -1 or 1)
varying float vSide;

const float A = ${WGS84_A.toFixed(1)};
const float E2 = 0.00669437999014;

vec3 pointAt(float i) {
  vec4 p = texelFetch(points, ivec2(int(mod(i, ${POINTS_W}.0)), int(i / ${POINTS_W}.0)), 0);
  float s = sin(p.x);
  float c = cos(p.x);
  float n = A / sqrt(1.0 - E2 * s * s);
  return vec3((n + p.z) * c * cos(p.y), (n + p.z) * c * sin(p.y), (n * (1.0 - E2) + p.z) * s);
}

vec3 towardEye(vec3 p, vec3 eye) {
  vec3 d = eye - p;
  return p + d * ${TOWARD_EYE};
}

void main() {
  vec3 eye = (ecefFromWorld * vec4(cameraPosition, 1.0)).xyz;
  vec3 a = towardEye(pointAt(ends.x), eye);
  vec3 b = towardEye(pointAt(ends.y), eye);
  vec4 ca = projectionMatrix * modelViewMatrix * vec4(a, 1.0);
  vec4 cb = projectionMatrix * modelViewMatrix * vec4(b, 1.0);
  vec4 here = corner.x < 0.5 ? ca : cb;
  vec2 d = (cb.xy / cb.w - ca.xy / ca.w) * viewport.zw;
  vec2 across = length(d) > 1e-6 ? normalize(vec2(-d.y, d.x)) : vec2(0.0);
  here.xy += across * corner.y * widthPx / viewport.zw * here.w;
  gl_Position = here;
  ${EARTH_DEPTH}
  vSide = corner.y;
}
`;

const fragmentShader = /* glsl */ `
varying float vSide;
void main() {
  float x = abs(vSide);
  // (a pale core, a dark edge, soft outside)
  vec3 color = mix(vec3(1.0, 0.93, 0.72), vec3(0.05, 0.05, 0.08), smoothstep(0.3, 0.55, x));
  float a = mix(0.95, 0.55, smoothstep(0.3, 0.55, x)) * (1.0 - smoothstep(0.75, 1.0, x));
  gl_FragColor = vec4(color, a);
  #include <colorspace_fragment>
}
`;

/** The borders' points ([lat, lon] rad, flat) and segments (pairs of their indices), from a TopoJSON topology. */
function bordersOf(topology) {
  const { scale, translate } = topology.transform;
  const owners = new Map(); // arc -> the countries whose outlines use it
  topology.objects.countries.geometries.forEach((geometry, g) => {
    const rings = geometry.type === 'Polygon' ? geometry.arcs : geometry.type === 'MultiPolygon' ? geometry.arcs.flat() : [];
    for (const ring of rings)
      for (const a of ring) {
        const i = a < 0 ? ~a : a;
        if (!owners.has(i)) owners.set(i, new Set());
        owners.get(i).add(g);
      }
  });
  const latLon = [];
  const segments = [];
  const DEG = Math.PI / 180;
  for (const [i, countries] of owners) {
    if (countries.size < 2) continue;
    let x = 0;
    let y = 0;
    topology.arcs[i].forEach(([dx, dy], k) => {
      x += dx;
      y += dy;
      const n = latLon.length / 2;
      latLon.push((y * scale[1] + translate[1]) * DEG, (x * scale[0] + translate[0]) * DEG);
      if (k > 0) segments.push(n - 1, n);
    });
  }
  return { latLon: new Float32Array(latLon), segments };
}

export class Borders {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'borders';
    this.cursor = 0;
    this.dirty = false;
    this.sinceUpload = 0;
    fetch(BORDERS.url, { credentials: 'omit' })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((topology) => {
        if (!this.gone) this.build(bordersOf(topology));
      })
      .catch((e) => console.warn('[earth] country borders unavailable:', e?.message ?? e));
  }

  build({ latLon, segments }) {
    const count = latLon.length / 2;
    this.count = count;
    this.latLon = latLon;
    const rows = Math.ceil(count / POINTS_W);
    this.pointData = new Float32Array(POINTS_W * rows * 4);
    for (let i = 0; i < count; i++) {
      this.pointData[i * 4] = latLon[i * 2];
      this.pointData[i * 4 + 1] = latLon[i * 2 + 1];
    }
    this.pointTexture = new THREE.DataTexture(this.pointData, POINTS_W, rows, THREE.RGBAFormat, THREE.FloatType);
    this.pointTexture.magFilter = this.pointTexture.minFilter = THREE.NearestFilter;
    this.pointTexture.needsUpdate = true;
    const n = segments.length / 2;
    const ends = new Float32Array(n * 4 * 2);
    const corner = new Float32Array(n * 4 * 2);
    const index = new Uint32Array(n * 6);
    for (let s = 0; s < n; s++) {
      for (let c = 0; c < 4; c++) {
        const k = (s * 4 + c) * 2;
        ends[k] = segments[s * 2];
        ends[k + 1] = segments[s * 2 + 1];
        corner[k] = c >> 1;
        corner[k + 1] = c & 1 ? 1 : -1;
      }
      const v = s * 4;
      index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], s * 6);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('ends', new THREE.BufferAttribute(ends, 2));
    geometry.setAttribute('corner', new THREE.BufferAttribute(corner, 2));
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 4 * 3), 3)); // (for three's vertex count)
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.material = new THREE.ShaderMaterial({
      name: 'Borders',
      vertexShader,
      fragmentShader,
      uniforms: {
        points: { value: this.pointTexture },
        ecefFromWorld: atmosphereUniforms.ecefFromWorld,
        widthPx: { value: WIDTH_PX },
        viewport: { value: new THREE.Vector4(0, 0, 1, 1) },
        ...earthDepthUniforms,
      },
      transparent: false, // (drawn with the Earth: see earthDepth.js)
      ...OVER_BLENDING,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.name = 'borders';
    mesh.frustumCulled = false;
    mesh.renderOrder = EARTH_ORDER.clouds - 5; // (over the ground, under the clouds)
    mesh.raycast = () => {};
    const viewport = new THREE.Vector4();
    mesh.onBeforeRender = (renderer) => {
      renderer.getCurrentViewport(viewport);
      this.material.uniforms.viewport.value.set(0, 0, viewport.z, viewport.w);
      this.material.uniforms.widthPx.value = WIDTH_PX * (renderer.xr.isPresenting ? 1.5 : renderer.getPixelRatio());
    };
    this.mesh = mesh;
    this.group.add(mesh);
  }

  /**
   * Per frame: `v` the viewer (Globe.update's); `heightAt(lat, lon)` the
   * ground's height there (m, or null): the points in sight put on the ground,
   * a few thousand a frame.
   */
  update(v, heightAt) {
    if (!this.mesh) return;
    const reach = Math.min(1.5, Math.acos(WGS84_A / (WGS84_A + Math.max(v.h, 1000))) * 1.2);
    const cosReach = Math.cos(reach);
    const cx = Math.cos(v.lat) * Math.cos(v.lon);
    const cy = Math.cos(v.lat) * Math.sin(v.lon);
    const cz = Math.sin(v.lat);
    const d = this.pointData;
    let looked = 0;
    // (round them all, as far as a pass of all the points in sight allows)
    for (let k = 0; k < this.count && looked < REGROUND_PER_FRAME; k++) {
      const i = (this.cursor + k) % this.count;
      const lat = this.latLon[i * 2];
      const lon = this.latLon[i * 2 + 1];
      const c = Math.cos(lat);
      if (c * Math.cos(lon) * cx + c * Math.sin(lon) * cy + Math.sin(lat) * cz < cosReach) continue;
      looked++;
      const h = Math.max(0, heightAt(lat, lon) ?? 0);
      if (Math.abs(h - d[i * 4 + 2]) > 1) {
        d[i * 4 + 2] = h;
        this.dirty = true;
      }
      if (looked === REGROUND_PER_FRAME) this.cursor = (i + 1) % this.count;
    }
    if (looked < REGROUND_PER_FRAME) this.cursor = 0;
    // (the texture sent again now and then, not every frame)
    if (this.dirty && ++this.sinceUpload >= 10) {
      this.pointTexture.needsUpdate = true;
      this.dirty = false;
      this.sinceUpload = 0;
    }
  }

  dispose() {
    this.gone = true;
    if (!this.mesh) return;
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.pointTexture.dispose();
  }
}
