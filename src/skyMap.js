import * as THREE from 'three';
import { fetchTile } from './tileCache.js';
import { skyStats } from './skyWorld.js';
import { TileStatus } from './tileStatus.js';
import { isWide } from './wideView.js';

// Layers → Sky Map: a survey of the whole sky (sources.js SKY_MAPS) as the stars behind everything, in
// place of the skybox: HiPS tiles, live from the observatories. A HiPS cuts the sky as HEALPix does:
// 12 diamonds of equal size (order 0), each into four, and those into four (order 1, 2, …), tile `pix`
// of an order in its "nested" numbering, so a tile's children are 4 × pix + 0 to 3. In a tile's picture
// its rows go with HEALPix's x (north-east) and its columns with y (north-west).
//
// Each tile's a mesh of its patch of the sphere, at infinity. Tiles in view split while a pixel of
// their picture would show bigger than DETAIL_PX; every loaded tile of the ones wanted is drawn, the
// coarser first and the finer over them, fading in, so there are no holes while they load (the
// skybox under them all).

const GRID = 16; // a tile's mesh: this many cells a side (an order 0 tile is 60 degrees across)
const DETAIL_PX = 1.2;
const MAX_INFLIGHT = 8;
const FADE_S = 0.4;
const KEEP_S = 20; // a tile unwanted this long is let go
const RETRY_S = 10;
const CAP = 2 / 3; // the poles' caps (beyond this z): tiles there are skewed, their pixels drawn out this much longer
const CAP_STRETCH = 2;
const PIXEL = Math.sqrt(Math.PI / 3); // rad: an order 0 tile's side, as if square

// each of the 12 diamonds' place: its ring from the north, and its longitude (in eighths of a turn)
const RING = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4];
const AROUND = [1, 3, 5, 7, 0, 2, 4, 6, 1, 3, 5, 7];

/** The direction at (x, y) (0 to 1, north-east and north-west) in diamond `face`, into `out` (a unit vector, z the pole). */
export function healpixDirection(face, x, y, out) {
  const ring = RING[face] - x - y;
  let z;
  let n = 1;
  if (ring < 1) {
    n = ring;
    z = 1 - (n * n) / 3;
  } else if (ring > 3) {
    n = 4 - ring;
    z = (n * n) / 3 - 1;
  } else z = ((2 - ring) * 2) / 3;
  const phi = n > 1e-9 ? ((AROUND[face] * n + x - y) / n) * (Math.PI / 4) : 0;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return out.set(r * Math.cos(phi), r * Math.sin(phi), z);
}

/** Where tile `pix` of `order` lies: { face, x, y (its corner in the diamond), size }. */
export function healpixTile(order, pix) {
  let x = 0;
  let y = 0;
  const inFace = pix % 4 ** order;
  for (let k = 0; k < order; k++) {
    const two = Math.floor(inFace / 4 ** k) % 4;
    x += (two & 1) * 2 ** k;
    y += (two >> 1) * 2 ** k;
  }
  const size = 1 / 2 ** order;
  return { face: Math.floor(pix / 4 ** order), x: x * size, y: y * size, size };
}

let sharedUv = null;
let sharedIndex = null;
function shared() {
  if (sharedUv) return;
  const uv = [];
  const index = [];
  for (let i = 0; i <= GRID; i++)
    for (let j = 0; j <= GRID; j++) {
      uv.push(j / GRID, i / GRID); // (i along x: the picture's rows; j along y: its columns)
      if (i < GRID && j < GRID) {
        const a = i * (GRID + 1) + j;
        index.push(a, a + 1, a + GRID + 1, a + 1, a + GRID + 2, a + GRID + 1);
      }
    }
  sharedUv = new THREE.Float32BufferAttribute(uv, 2);
  sharedIndex = new THREE.Uint16BufferAttribute(index, 1);
}

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position.z = gl_Position.w * 0.999999; // (at infinity)
  }`;
const fragmentShader = /* glsl */ `
  uniform sampler2D map;
  uniform float fade;
  uniform float left; // (of its brightness: see starCloud.js skyLeft)
  uniform vec2 level; // (its darkest, taken as black; then its brightness times this)
  varying vec2 vUv;
  #ifdef HEAT
  // a grey map as temperatures, in Planck's colours: blue the coolest, cream, red the warmest (sRGB, made linear)
  vec3 heat(float v) {
    vec3 c = mix(vec3(0.0, 0.0, 1.0), vec3(0.0, 0.87, 1.0), smoothstep(0.0, 0.3, v));
    c = mix(c, vec3(1.0, 0.93, 0.85), smoothstep(0.3, 0.5, v));
    c = mix(c, vec3(1.0, 0.71, 0.0), smoothstep(0.5, 0.66, v));
    c = mix(c, vec3(1.0, 0.29, 0.0), smoothstep(0.66, 0.82, v));
    c = mix(c, vec3(0.39, 0.0, 0.0), smoothstep(0.82, 1.0, v));
    return pow(c, vec3(2.2)) * 0.6; // (dimmer than white paper: it's a sky)
  }
  #endif
  void main() {
    vec4 t = texture2D(map, vUv);
    #ifdef HEAT
    t.rgb = heat(pow(t.r, 1.0 / 2.2)); // (its grey as stored)
    #endif
    gl_FragColor = vec4(max(t.rgb - level.x, 0.0) * level.y * left, fade * t.a);
    #include <colorspace_fragment>
    #ifdef BACKDROP
    // (faint, its shades would show as bands: a grain, half a step either way)
    gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
    #endif
  }`;

const _m = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();

/** How near the Sky's wall (at 1) is worth going with `map` (one of SKY_MAPS): its finest pixels a few of the screen's. */
export const nearestFor = (map) => THREE.MathUtils.clamp((map.url ? PIXEL / 2 ** map.maxOrder / map.tilePx : (2 * Math.PI) / SKYBOX_PX) / 0.0045, 5e-4, 0.3);
const SKYBOX_PX = 4000; // the skybox's picture, across

const BACKDROP_ORDER = 2; // (192 tiles, their pixels a quarter of a degree)

export class SkyMap {
  /**
   * `map`: one of SKY_MAPS; `radius`: the sphere's (world m); `renderOrder`: its coarsest tiles' (the finer up to 0.5 more). `backdrop`: its
   * light's added to what's there, not put over it (Layers → CMB Brightness), so at one order only: two over each other would be twice as bright.
   */
  constructor(renderer, map, radius, renderOrder, backdrop = false) {
    this.backdrop = backdrop;
    this.renderer = renderer;
    this.map = map;
    this.radius = radius;
    this.renderOrder = renderOrder;
    this.group = new THREE.Group();
    this.group.name = 'skyMap';
    this.nodes = new Map(); // "order/pix" -> { order, pix, centre, angle, state, mesh, wantedAt, … }
    this.inflight = 0;
    this.left = { value: 1 }; // how much of its brightness is left (the tiles' uniform)
    this.last = performance.now() / 1000;
    this.frame = 0;
    this.status = null;
    // (a tile's outline, for Tile Status: its picture's columns across, its rows down)
    this.shape = {
      inside: true,
      point: ({ at }, u, v, lift, out) => healpixDirection(at.face, at.x + v * at.size, at.y + u * at.size, _c).multiplyScalar(radius).toArray(out),
      width: (node) => (PIXEL / 2 ** node.order) * radius,
    };
  }

  /** Layers → Tile Status: an outline round each tile (tileStatus.js), over the map, or none. */
  setStatus(on) {
    if (on === Boolean(this.status)) return;
    if (on) {
      this.status = new TileStatus(this.renderOrder + 0.6, true);
      this.group.add(this.status.mesh);
    } else {
      this.group.remove(this.status.mesh);
      this.status.dispose();
      this.status = null;
    }
  }

  node(order, pix) {
    const key = `${order}/${pix}`;
    let node = this.nodes.get(key);
    if (!node) {
      const at = healpixTile(order, pix);
      const centre = healpixDirection(at.face, at.x + at.size / 2, at.y + at.size / 2, new THREE.Vector3());
      let angle = 0;
      for (const [i, j] of [[0, 0], [0, 1], [1, 0], [1, 1]]) angle = Math.max(angle, healpixDirection(at.face, at.x + i * at.size, at.y + j * at.size, _c).angleTo(centre));
      this.nodes.set(key, (node = { key, order, z: order, pix, at, centre, angle, state: 'idle', mesh: null, fade: 0, wantedAt: 0 }));
    }
    return node;
  }

  /** Per frame, the group placed round the viewer and turned to the stars: `camera`, `pxPerRad`, `detail` (Layers → Detail). */
  update(camera, pxPerRad, detail = 1) {
    this.frame++;
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, now - this.last);
    this.last = now;
    this.group.updateWorldMatrix(true, false);
    _frustum.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.group.getWorldQuaternion(_q);
    const limit = DETAIL_PX / detail;
    const wanted = [];
    // where you are in the sky's ball (its frame, its wall at 1): in its middle, or nearer the stars (in Space)
    const eye = this.group.worldToLocal(camera.getWorldPosition(new THREE.Vector3())).divideScalar(this.radius);
    const out = eye.length();
    /** Whether tile `node`'s part in view is all drawn, by it or by finer ones (then a coarser one under it needn't be). */
    const visit = (node) => {
      if (!this.inView(node)) return true;
      node.wantedAt = now;
      node.under = false;
      wanted.push(node);
      const aside = out > 1e-6 ? Math.max(0, Math.acos(THREE.MathUtils.clamp(node.centre.dot(eye) / out, -1, 1)) - node.angle) : 0;
      const distance = Math.sqrt(Math.max(1e-10, 1 + out * out - 2 * out * Math.cos(aside))); // (to its nearest)
      const texelPx = (PIXEL / 2 ** node.order / this.map.tilePx / distance) * pxPerRad * (Math.abs(node.centre.z) > CAP ? CAP_STRETCH : 1);
      if (node.order < this.map.maxOrder && texelPx > limit) {
        let all = true;
        for (let i = 0; i < 4; i++) if (!visit(this.node(node.order + 1, node.pix * 4 + i))) all = false;
        node.under = all;
        if (!all) node.refining = this.frame; // (finer ones on their way)
      }
      return node.under || (node.state === 'ready' && node.fade === 1);
    };
    if (this.backdrop) {
      for (let i = 0; i < 12 * 4 ** BACKDROP_ORDER; i++) {
        const node = this.node(BACKDROP_ORDER, i);
        if (!this.inView(node)) continue;
        node.wantedAt = now;
        wanted.push(node);
      }
    } else for (let i = 0; i < 12; i++) visit(this.node(0, i));
    // (the coarsest first: the whole sky soon, then finer)
    wanted.sort((a, b) => a.order - b.order);
    for (const node of wanted) {
      if (this.inflight >= MAX_INFLIGHT) break;
      if (node.state === 'idle' || (node.state === 'failed' && now >= node.retryAt)) this.load(node);
    }
    const stats = { drawn: 0, ready: 0, loading: this.inflight, deepest: null, needed: wanted.filter((n) => n.state === 'idle' || n.state === 'loading'), at: performance.now() };
    for (const node of this.nodes.values()) {
      if (node.mesh) {
        node.mesh.visible = node.wantedAt === now && !node.under;
        stats.ready++;
        if (node.mesh.visible) {
          stats.drawn++;
          stats.deepest = Math.max(stats.deepest ?? 0, node.order);
        }
        node.fade = Math.min(1, node.fade + dt / FADE_S);
        node.mesh.material.uniforms.fade.value = node.fade;
      }
      if (now - node.wantedAt > KEEP_S) {
        this.unload(node);
        this.nodes.delete(node.key);
      }
    }
    if (this.backdrop) return;
    Object.assign(skyStats, stats);
    if (this.status) {
      const drawn = wanted.filter((n) => n.mesh?.visible);
      this.status.begin(eye.clone().multiplyScalar(this.radius));
      this.status.addGround(drawn, this.frame, 0, this.map.maxOrder, this.shape, wanted.filter((n) => n.state === 'loading'), 0.5 * (1 - Math.min(out, 0.9999)) * this.radius); // (no outline thicker than a tile half as wide as the stars are far would have)
      this.status.end();
    }
  }

  inView(node) {
    if (isWide()) return true; // (it may see all round)
    _c.copy(node.centre).applyQuaternion(_q).multiplyScalar(this.radius);
    _c.add(this.group.getWorldPosition(new THREE.Vector3()));
    const reach = 2 * Math.sin(node.angle / 2) * this.radius * 1.05;
    // (the frustum's four sides: near and far don't matter to what's at infinity)
    for (let i = 0; i < 4; i++) if (_frustum.planes[i].distanceToPoint(_c) < -reach) return false;
    return true;
  }

  async load(node) {
    node.state = 'loading';
    node.abort = new AbortController();
    this.inflight++;
    try {
      const { url } = this.map;
      const blob = await fetchTile(url(node.order, node.pix), node.abort.signal);
      if (!blob) return void (node.state = 'missing');
      const bitmap = await createImageBitmap(blob);
      if (node.state !== 'loading') return void bitmap.close?.();
      node.mesh = this.mesh(node, bitmap);
      this.group.add(node.mesh);
      node.state = 'ready';
    } catch (e) {
      if (node.state !== 'loading') return;
      if (e?.name !== 'AbortError') console.warn(`[earth] sky map tile ${node.key} failed:`, e?.message ?? e);
      node.state = 'failed';
      node.retryAt = performance.now() / 1000 + RETRY_S;
    } finally {
      this.inflight--;
    }
  }

  mesh(node, bitmap) {
    shared();
    const { face, x, y, size } = node.at;
    const positions = new Float32Array((GRID + 1) ** 2 * 3);
    let o = 0;
    for (let i = 0; i <= GRID; i++)
      for (let j = 0; j <= GRID; j++, o += 3) healpixDirection(face, x + (i / GRID) * size, y + (j / GRID) * size, _c).sub(node.centre).multiplyScalar(this.radius).toArray(positions, o); // (from its middle: close by, 32 bits wouldn't place it otherwise)
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('uv', sharedUv);
    geometry.setIndex(sharedIndex);
    const map = new THREE.Texture(bitmap);
    map.flipY = false;
    map.colorSpace = THREE.SRGBColorSpace;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    map.needsUpdate = true;
    const material = new THREE.ShaderMaterial({
      name: 'SkyMap',
      defines: { ...(this.map.heat && { HEAT: 1 }), ...(this.backdrop && { BACKDROP: 1 }) },
      uniforms: { map: { value: map }, fade: { value: 0 }, left: this.left, level: { value: new THREE.Vector2(...(this.map.level ?? [0, 1])) } },
      vertexShader,
      fragmentShader,
      side: THREE.DoubleSide,
      transparent: false, // (before the ground, as SkyLayer's own)
      depthTest: false,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: this.backdrop ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(node.centre).multiplyScalar(this.radius);
    mesh.frustumCulled = false;
    mesh.renderOrder = this.renderOrder + node.order * 0.05;
    mesh.raycast = () => {};
    return mesh;
  }

  unload(node) {
    node.state = 'gone';
    node.abort?.abort();
    if (!node.mesh) return;
    this.group.remove(node.mesh);
    const map = node.mesh.material.uniforms.map.value;
    map.dispose();
    map.image?.close?.();
    node.mesh.material.dispose();
    node.mesh.geometry.deleteAttribute('uv'); // (shared)
    node.mesh.geometry.setIndex(null);
    node.mesh.geometry.dispose();
    node.mesh = null;
  }

  dispose() {
    this.setStatus(false);
    if (!this.backdrop) Object.assign(skyStats, { drawn: 0, ready: 0, loading: 0, deepest: null, needed: [], at: -Infinity });
    for (const node of this.nodes.values()) this.unload(node);
    this.nodes.clear();
    this.group.removeFromParent();
  }
}
