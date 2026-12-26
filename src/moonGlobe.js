import * as THREE from 'three';
import { WORLD_TILES, worldMap } from './sources.js';
import { mapTile, worldPicture } from './worldPictures.js';
import { SEGMENTS, sharedGeometry } from './Globe.js';
import { angleDiff, shapeOf } from './geo.js';
import { overhead } from './lighting.js';
import { RINGS, RING_SHADOW_GLSL, loadRings, ringUniforms } from './rings.js';
import { TileStatus, moonShape } from './tileStatus.js';
import { MoonPlaces } from './moonPlaces.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, earthDepthUniforms } from './earthDepth.js';
import { viewFrustum } from './wideView.js';

// The Moon's ground when you're there (pose.body: MOON), or another world's
// (bodies.js; one WorldGlobe each, made the first time you go): a quadtree of
// equirectangular tiles (NASA Trek's: 2 × 1 at zoom 0), each a mesh of its
// patch of the world (built in the tile worker from its heights, if it has
// any: see tileWorker.js moonBuild) wearing its image (sources.js
// WORLD_TILES), lit by the Sun (no air). Tiles are picked as the Earth's are (Globe.js): split while a texel
// would show bigger than DETAIL_PX pixels, those over the horizon skipped, a
// tile drawn until its four children are all loaded; loads nearest first, a
// few at a time; the least recently used dropped past `maxTiles`. A plain
// Moon (the sky's picture of it) lies under the tiles, so there are no holes
// while they load. (Named for the Moon, the first; "the Moon" below is whichever world.)
//
// Precision as Globe's: each tile's vertices relative to its own centre,
// placed in the world in JavaScript's 64-bit numbers.
//
// The same calls as Globe's for what the controls need: update, raycast,
// heightAt, surfaceAt, nearest, viewer, stats.

const RISE = 6; // (as Globe.js)
const LATE_S = 2;
const IMAGE_PX = 256;
const DETAIL_PX = 1.5;
const OFFSCREEN_DETAIL = 6;
const MAX_INFLIGHT = 12;
const LOOK_AHEAD = 2;
const MERGE_AT = 0.75;
const ACTIVATE_PER_FRAME = 4;
const DROP_AFTER_FRAMES = 45;
const RETRY_S = 6;
const EVICT_EVERY = 30;
const ELEVATION_LAG = 3; // (256 px over 8 × 8 tiles: a sample a vertex)
const MAX_ZOOM = 11; // tiles split this far for the ground's shape (the images stretched past their finest)
const BASE_DEPTH = 10000; // m: the plain Moon under the tiles lies this far down (or further, below its lowest ground; nearer for a small world)
const EARTHSHINE = 0.03; // the night side's light (the Earth's, reflected; elsewhere, so the night's not quite black)

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _sphere = new THREE.Sphere();
const _frustum = new THREE.Frustum();
const _projScreen = new THREE.Matrix4();
const _p = [0, 0, 0];

const vertexShader = /* glsl */ `
${EARTH_DEPTH_PARS}
uniform vec4 uvBox; // (a coarser tile's image: the part of it this tile covers, offset xy, scale zw)
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vUp; // (straight up here, in the world)
uniform vec3 middle; // (the tile's, in the world's frame, m)
#ifdef RINGED
uniform float ringRadiusKm;
varying vec3 vAt; // (in the world's frame, in its radii)
#endif
void main() {
#ifdef RINGED
  vAt = (middle + position) / (ringRadiusKm * 1000.0);
#endif
  vUp = normalize(mat3(modelMatrix) * (middle + position));
  vUv = uvBox.xy + uv * uvBox.zw;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  ${EARTH_DEPTH}
}`;

const fragmentShader = /* glsl */ `
uniform sampler2D map;
uniform vec3 sunWorld; // (a unit vector)
uniform float overhead; // 1: Layers → Lighting: Overhead
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vUp;
#ifdef RINGED
uniform vec3 sunHere; // (in the world's frame)
varying vec3 vAt;
${RING_SHADOW_GLSL}
#endif
void main() {
  vec3 albedo = texture2D(map, vUv).rgb;
  // the regolith's light: Lambert's, a little flattened toward the edge of the lit side (as the Moon looks: its disc lit nearly evenly)
  float mu = dot(normalize(vNormal), overhead > 0.5 ? normalize(vUp) : sunWorld);
  float light = mu > 0.0 ? pow(mu, 0.7) : 0.0;
#ifdef RINGED
  light *= mix(ringShade(vAt, sunHere), 1.0, overhead);
#endif
  gl_FragColor = vec4(albedo * (1.3 * light + ${EARTHSHINE}), 1.0);
  #include <colorspace_fragment>
}`;

/** The light shared by every Moon tile: the Sun's direction in the world. */
const sunWorld = { value: new THREE.Vector3(1, 0, 0) };
const sunHere = { value: new THREE.Vector3(1, 0, 0) }; // (in the frame of the world you're at)

/** `body`: the world's; `middle`: the tile's (its frame, m), for which way is up, and the shadow of its rings (Saturn's). */
function material(body, map, uvBox = new THREE.Vector4(0, 0, 1, 1), middle = new THREE.Vector3()) {
  const ringed = RINGS[body.id]?.shadow;
  const uniforms = { map: { value: map }, uvBox: { value: uvBox }, sunWorld, overhead, middle: { value: middle }, ...earthDepthUniforms, ...(ringed ? { ...ringUniforms(body.id), sunHere } : {}) };
  return new THREE.ShaderMaterial({ name: 'MoonTile', vertexShader, fragmentShader, defines: ringed ? { RINGED: 1 } : {}, uniforms });
}

class MoonNode {
  constructor(z, x, y, parent, world) {
    const MOON = world.body;
    this.z = z;
    this.x = x;
    this.y = y;
    this.parent = parent;
    this.children = null;
    this.state = 'idle';
    const span = Math.PI / 2 ** z;
    this.bounds = { west: -Math.PI + x * span, east: -Math.PI + (x + 1) * span, north: Math.PI / 2 - y * span, south: Math.PI / 2 - (y + 1) * span };
    const b = this.bounds;
    const widest = Math.cos(Math.min(Math.abs(b.north), Math.abs(b.south), b.north * b.south < 0 ? 0 : Infinity));
    this.texelM = (span * MOON.radius * Math.max(widest, 1 / 2 ** z)) / IMAGE_PX;
    this.minH = parent?.minH ?? world.minTerrain;
    this.maxH = parent?.maxH ?? world.maxTerrain;
    this.lastUsed = 0;
    this.lastWanted = 0;
    this.retryAt = 0;
    this.seen = -1;
    this.view = { culled: false, inView: true, sse: 0, distance: 0 };
    this.approxCenter = new THREE.Vector3(...MOON.toCartesian((b.north + b.south) / 2, (b.west + b.east) / 2, 0));
    let r = 0;
    for (const [la, lo] of [
      [b.north, b.west],
      [b.north, b.east],
      [b.south, b.west],
      [b.south, b.east],
      [b.north, (b.west + b.east) / 2],
      [b.south, (b.west + b.east) / 2],
      [(b.north + b.south) / 2, b.west],
    ])
      r = Math.max(r, _v.fromArray(MOON.toCartesian(la, lo, 0)).distanceTo(this.approxCenter));
    this.approxRadius = r + world.maxTerrain;
  }

  get key() {
    return `${this.z}/${this.x}/${this.y}`;
  }
}

/** The plain Moon under the tiles: its whole picture (worldPictures.js) on a sphere `depth` m down. */
function baseMoon(MOON, depth) {
  const texture = worldPicture(MOON.id);
  // (a grid in latitude and longitude, as the picture's laid out: longitude -180° at its left, north at its top)
  const geometry = new THREE.SphereGeometry(1, 128, 64);
  const pos = geometry.getAttribute('position');
  const nor = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    const lon = u * 2 * Math.PI - Math.PI;
    const lat = (v - 0.5) * Math.PI;
    const squash = 1 - (MOON.flattening ?? 0);
    MOON.toCartesian(lat, lon, shapeOf(MOON.radius, MOON.flattening, lat) - depth, _p);
    pos.setXYZ(i, _p[0], _p[1], _p[2]);
    const [nx, ny, nz] = MOON.normal(lat, lon);
    _v.set(nx, ny, nz / (squash * squash)).normalize(); // (a flattened world's up)
    nor.setXYZ(i, _v.x, _v.y, _v.z);
  }
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, material(MOON, texture));
  mesh.material.side = THREE.DoubleSide;
  mesh.material.polygonOffset = true;
  mesh.material.polygonOffsetFactor = 2;
  mesh.material.polygonOffsetUnits = 8;
  mesh.name = `base-${MOON.id}`;
  mesh.renderOrder = EARTH_ORDER.base;
  return mesh;
}

export class WorldGlobe {
  /** `body`: the world's (bodies.js), with its tiles in sources.js WORLD_TILES. */
  constructor(renderer, body) {
    this.renderer = renderer;
    this.body = body;
    this.tiles = WORLD_TILES[body.id];
    this.map = worldMap(body.id); // (Layers → Imagery's choice there: see setOptions)
    this.swaps = 0; // tiles changing to another map's image now
    const range = this.tiles.elevation?.range;
    const offset = this.tiles.elevation?.offset ?? 0;
    this.minTerrain = range ? range[0] - offset - 100 : -100; // m: the lowest and highest ground there can be
    this.maxTerrain = range ? range[1] - offset + 100 : 100;
    this.root = new THREE.Group(); // (the Moon's frame; its matrix the pose's)
    this.root.name = body.id;
    this.root.matrixAutoUpdate = false;
    this.root.visible = false;
    // (a giant's flattened: its poles that far under its equator's sphere)
    const lowest = this.minTerrain;
    this.minTerrain += shapeOf(body.radius, body.flattening, Math.PI / 2);
    this.base = baseMoon(body, Math.min(Math.max(BASE_DEPTH, -lowest * 1.05), body.radius * 0.2 - lowest));
    this.root.add(this.base);
    this.shared = sharedGeometry(SEGMENTS);
    this.options = { terrain: true, detail: 1, maxTiles: 450, tileStatus: false, locationMarkers: true };
    this.frame = 0;
    this.pending = [];
    this.loading = new Set();
    this.drawn = [];
    this.nextId = 1;
    this.jobs = new Map();
    this.worker = new Worker(new URL('./tileWorker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }) => {
      const job = this.jobs.get(data.id);
      if (!job) return;
      this.jobs.delete(data.id);
      if (data.error) job.reject(new Error(data.error));
      else job.resolve(data);
    };
    this.maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.stats = { drawn: 0, ready: 0, loading: 0, deepest: 0 };
    this.nearest = Infinity;
    this.viewer = null;
    this.roots = [new MoonNode(0, 0, 0, null, this), new MoonNode(0, 1, 0, null, this)];
  }

  /** { terrain, detail, maxTiles, tileStatus, locationMarkers, worldImagery } (Display → Detail, Tile Status, Layers → Terrain, Tile Memory, Location Markers: the Earth's; Imagery there, by world). Terrain changing loads every tile again. */
  setOptions(options) {
    const terrain = options.terrain ?? true;
    const reload = terrain !== this.options.terrain;
    this.options = { terrain, detail: options.detail ?? 1, maxTiles: options.maxTiles ?? 450, tileStatus: Boolean(options.tileStatus), locationMarkers: options.locationMarkers !== false };
    // (another map: the tiles there keep their ground, and their image till its own of the new one's come: see swapImage)
    this.map = worldMap(this.body.id, options.worldImagery);
    if (reload) (this.reset(), this.places?.reground());
    if (this.options.locationMarkers && !this.places && !this.body.giant) {
      this.places = new MoonPlaces(this.body);
      this.root.add(this.places.group);
    } else if (!this.options.locationMarkers && this.places) {
      this.root.remove(this.places.group);
      this.places.dispose();
      this.places = null;
    }
    if (this.options.tileStatus && !this.tileStatus) {
      this.tileStatus = new TileStatus();
      this.root.add(this.tileStatus.mesh);
    } else if (!this.options.tileStatus && this.tileStatus) {
      this.root.remove(this.tileStatus.mesh);
      this.tileStatus.dispose();
      this.tileStatus = null;
    }
  }

  /** Shown (at the Moon) or not; hidden, its tiles are let go. */
  setActive(on) {
    this.root.visible = on;
    if (!on && this.active) this.reset();
    this.active = on;
  }

  forEach(f) {
    const walk = (node) => {
      f(node);
      node.children?.forEach(walk);
    };
    this.roots.forEach(walk);
  }

  reset() {
    const all = [];
    this.forEach((n) => all.push(n));
    for (const node of all) this.unload(node);
    this.pending.length = 0;
    this.drawn = [];
    this.roots = [new MoonNode(0, 0, 0, null, this), new MoonNode(0, 1, 0, null, this)];
  }

  dispose() {
    this.reset();
    this.worker.terminate();
    this.tileStatus?.dispose();
    this.places?.dispose();
    this.base.geometry.dispose();
    this.base.material.dispose(); // (its picture kept: the sky's too)
  }

  unload(node) {
    this.loading.delete(node);
    node.loadToken = null;
    if (node.state === 'loading') {
      node.abort?.abort();
      if (node.jobId) {
        this.worker.postMessage({ type: 'cancel', id: node.jobId });
        this.jobs.get(node.jobId)?.reject(new DOMException('dropped', 'AbortError'));
        this.jobs.delete(node.jobId);
      }
    }
    if (node.loaded) {
      node.loaded.bitmap?.close?.();
      node.loaded = null;
    }
    if (node.mesh) {
      this.root.remove(node.mesh);
      node.mesh.geometry.deleteAttribute('uv');
      node.mesh.geometry.setIndex(null);
      node.mesh.geometry.dispose();
      if (node.ownMap) node.mesh.material.uniforms.map.value?.dispose();
      node.mesh.material.dispose();
      node.mesh = null;
    }
    node.heights = null;
    node.state = 'idle';
  }

  async loadImagery(node, signal, source = this.map) {
    for (let iz = Math.min(node.z, source.maxZoom); iz >= 0; iz--) {
      const shift = node.z - iz;
      const bitmap = await mapTile(source, iz, node.x >> shift, node.y >> shift, signal);
      if (bitmap) return { bitmap, iz, source };
    }
    return null;
  }

  /** `bitmap` as a texture, on the GPU. */
  texture(bitmap) {
    const map = new THREE.Texture(bitmap);
    map.flipY = false;
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = this.maxAnisotropy;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    map.needsUpdate = true;
    this.renderer.initTexture(map);
    return map;
  }

  /** Ready tile `node`, wearing another map's image than the one chosen: that one's fetched and put on. */
  swapImage(node) {
    const mesh = node.mesh;
    const source = this.map;
    node.swapping = true;
    this.swaps++;
    this.loadImagery(node, undefined, source)
      .then((image) => {
        if (node.mesh !== mesh || this.map !== source || !image) {
          image?.bitmap.close?.();
          if (!image) node.source = source; // (none there: left as it is)
          return;
        }
        const { uniforms } = mesh.material;
        if (node.ownMap) uniforms.map.value.dispose();
        uniforms.map.value = this.texture(image.bitmap);
        uniforms.uvBox.value.copy(partOf(node, image.iz));
        node.ownMap = true;
        node.source = source;
      })
      .catch((e) => {
        console.warn(`[earth] ${this.body.id} tile ${node.key}'s other image failed:`, e?.message ?? e);
        node.swapRetryAt = performance.now() / 1000 + RETRY_S;
      })
      .finally(() => {
        node.swapping = false;
        this.swaps--;
      });
  }

  buildMesh(node) {
    const id = this.nextId++;
    node.jobId = id;
    const source = this.tiles.elevation;
    const ez = Math.max(0, Math.min(source?.maxZoom ?? 0, node.z - ELEVATION_LAG));
    const shift = node.z - ez;
    const ex = node.x >> shift;
    const ey = node.y >> shift;
    return new Promise((resolve, reject) => {
      this.jobs.set(id, { resolve, reject });
      this.worker.postMessage({ type: 'moonBuild', id, z: node.z, x: node.x, y: node.y, ez, ex, ey, terrain: this.options.terrain, segments: SEGMENTS, url: source ? source.url(ez, ex, ey) : null, radius: this.body.radius, range: source?.range ?? [0, 0], dn0: source?.dn0 ?? 0, offset: source?.offset ?? 0, low: source?.low, step: source?.step, edges: source?.edges, flattening: this.body.flattening ?? 0 });
    });
  }

  load(node) {
    node.state = 'loading';
    this.loading.add(node);
    node.abort = new AbortController();
    const token = (node.loadToken = {});
    const signal = node.abort.signal;
    Promise.all([this.loadImagery(node, signal), this.buildMesh(node)]).then(
      ([image, ground]) => {
        if (node.loadToken === token) this.loading.delete(node);
        if (node.loadToken !== token || node.state !== 'loading') return void image?.bitmap.close?.();
        node.jobId = null;
        node.loaded = { bitmap: image?.bitmap ?? null, iz: image?.iz ?? 0, source: image?.source ?? null, ground };
        node.state = 'pending';
        this.loadsDone = (this.loadsDone ?? 0) + 1; // (Performance's progress bar)
        this.pending.push(node);
      },
      (e) => {
        if (node.loadToken === token) this.loading.delete(node);
        if (node.loadToken !== token || node.state !== 'loading') return;
        node.jobId = null;
        if (e?.name === 'AbortError') return void (node.state = 'idle');
        console.warn(`[earth] ${this.body.id} tile ${node.key} failed:`, e?.message ?? e);
        node.state = 'failed';
        node.retryAt = performance.now() / 1000 + RETRY_S;
      },
    );
  }

  activate(node) {
    const { bitmap, iz, source, ground } = node.loaded;
    node.loaded = null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(ground.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(ground.normals, 3));
    geometry.setAttribute('uv', this.shared.uv);
    geometry.setIndex(this.shared.index);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), ground.radius);
    const map = bitmap ? this.texture(bitmap) : null;
    const box = map ? partOf(node, iz) : plainBox(node);
    const mesh = new THREE.Mesh(geometry, material(this.body, map ?? this.base.material.uniforms.map.value, box, new THREE.Vector3().fromArray(ground.center))); // (no image: the plain Moon's, not disposed with it: see unload)
    mesh.position.fromArray(ground.center);
    mesh.updateMatrix();
    mesh.matrixAutoUpdate = false;
    mesh.visible = false;
    mesh.renderOrder = EARTH_ORDER.tiles;
    mesh.userData.tile = node;
    node.ownMap = Boolean(map);
    node.source = source ?? this.map;
    node.swapRetryAt = 0;
    node.mesh = mesh;
    node.heights = ground.heights;
    node.minH = ground.minH;
    node.maxH = ground.maxH;
    node.center = new THREE.Vector3().fromArray(ground.center);
    node.radius = ground.radius;
    node.state = 'ready';
    this.root.add(mesh);
  }

  look(node, v) {
    if (node.seen === this.frame) return node.view;
    node.seen = this.frame;
    const b = node.bounds;
    const lat = THREE.MathUtils.clamp(v.lat, b.south, b.north);
    const dw = angleDiff(v.lon, b.west);
    const width = b.east - b.west;
    const lon = dw >= 0 && dw <= width ? v.lon : Math.abs(angleDiff(v.lon, b.west)) < Math.abs(angleDiff(v.lon, b.east)) ? b.west : b.east;
    const h = THREE.MathUtils.clamp(v.h, node.minH, node.maxH);
    this.body.toCartesian(lat, lon, h, _p);
    const dx = v.ecef.x - _p[0];
    const dy = v.ecef.y - _p[1];
    const dz = v.ecef.z - _p[2];
    const distance = Math.max(1, Math.hypot(dx, dy, dz));
    const n = this.body.normal(lat, lon);
    const facing = dx * n[0] + dy * n[1] + dz * n[2];
    const culled = node.z > 0 && facing < -(node.texelM * IMAGE_PX * 0.05 + 1000);
    _sphere.center.copy(node.center ?? node.approxCenter).applyMatrix4(this.root.matrixWorld);
    _sphere.radius = (node.center ? node.radius + 50 : node.approxRadius) * v.scale;
    const inView = v.frustum.intersectsSphere(_sphere);
    // (would it still be over it, from RISE times as high?)
    const soon = culled && facing + ((RISE - 1) * v.h * (v.ecef.x * n[0] + v.ecef.y * n[1] + v.ecef.z * n[2])) / v.ecef.length() > 0;
    node.view = { culled, soon, inView, distance, sse: (node.texelM / distance) * v.pixelsPerRadian };
    return node.view;
  }

  wantsSplit(node, v) {
    if (node.z >= MAX_ZOOM) return false;
    const view = this.look(node, v);
    const limit = ((view.inView ? DETAIL_PX : OFFSCREEN_DETAIL) / this.options.detail) * (node.split ? MERGE_AT : 1);
    return view.sse > limit;
  }

  want(node, v) {
    node.lastWanted = this.frame;
    const view = this.look(node, v);
    node.priority = Math.log2(Math.max(1, view.distance)) + node.z * 0.05 + (view.inView ? 0 : 100);
    if (node.state === 'idle' || (node.state === 'failed' && performance.now() / 1000 >= node.retryAt)) this.wanted.push(node);
  }

  coverable(node, v) {
    if (node.state === 'ready') return true;
    return Boolean(node.children?.every((c) => this.look(c, v).culled || this.coverable(c, v)));
  }

  draw(node, v) {
    node.lastUsed = this.frame;
    if (node.state === 'ready') {
      node.mesh.visible = true;
      this.drawn.push(node);
      return;
    }
    this.want(node, v);
    if (node.children && this.coverable(node, v)) for (const c of node.children) if (!this.look(c, v).culled) this.draw(c, v);
  }

  visit(node, v) {
    node.lastUsed = this.frame;
    const was = node.split;
    node.split = false;
    if (this.look(node, v).culled) return;
    if (this.wantsSplit(node, v)) {
      const children = this.childrenOf(node);
      const late = children.filter((c) => !this.look(c, v).culled && c.state !== 'ready');
      if (!late.length || (was && late.every((c) => this.mayWait(c, v)))) {
        node.split = true;
        for (const c of children) {
          if (late.includes(c)) this.draw(c, v); // (what there is of it)
          else this.visit(c, v);
          // (still over the horizon, but not for long, going up as you are)
          if (c.state !== 'ready' && c.view.culled && c.view.soon) {
            c.lastUsed = this.frame;
            this.want(c, v);
          }
        }
        return;
      }
      for (const c of children) this.lookAhead(c, v, LOOK_AHEAD);
      node.refining = this.frame; // (shown while finer tiles load to replace it: see Tile Status)
    }
    this.draw(node, v);
  }

  /**
   * May `node`, just come over the horizon as you rise and not loaded yet, be left out a moment? (Else the coarser tile it's a
   * quarter of comes back in place of all four, the sharp ground beneath you blurred with it.)
   */
  mayWait(node, v) {
    if (this.coverable(node, v)) return true;
    const now = performance.now() / 1000;
    if (!(node.lateFrame >= this.frame - 1)) node.lateSince = now;
    node.lateFrame = this.frame;
    return now - node.lateSince < LATE_S && this.look(node, v).distance > 1.5 * v.h;
  }

  childrenOf(node) {
    if (!node.children) node.children = [0, 1, 2, 3].map((i) => new MoonNode(node.z + 1, node.x * 2 + (i & 1), node.y * 2 + (i >> 1), node, this));
    return node.children;
  }

  lookAhead(node, v, depth) {
    if (this.look(node, v).culled) return;
    node.lastUsed = this.frame;
    if (node.state !== 'ready') this.want(node, v);
    if (depth > 0 && this.wantsSplit(node, v)) for (const c of this.childrenOf(node)) this.lookAhead(c, v, depth - 1);
  }

  /** Per frame (at the Moon): the tiles for `camera`, the Moon placed by `pose`; `viewportHeight` px; `sun` its direction in the world. */
  update(camera, pose, viewportHeight, sun) {
    this.frame++;
    this.root.matrix.copy(pose.matrix);
    this.root.matrixWorldNeedsUpdate = true;
    this.root.updateMatrixWorld(true);
    sunWorld.value.copy(sun);
    sunHere.value.copy(sun).transformDirection(pose.inverse);
    if (RINGS[this.body.id]) loadRings(this.body.id);
    camera.getWorldPosition(_v);
    const ecef = _w.copy(_v).applyMatrix4(pose.inverse);
    const geo = this.body.toGeodetic(ecef.x, ecef.y, ecef.z);
    _projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projScreen);
    const v = { ecef: ecef.clone(), lat: geo.lat, lon: geo.lon, h: geo.h, scale: pose.scale, frustum: viewFrustum(_frustum), pixelsPerRadian: (viewportHeight / 2) * Math.abs(camera.projectionMatrix.elements[5] || 1) };
    this.viewer = v;
    for (const node of this.drawn) if (node.mesh) node.mesh.visible = false;
    this.drawn = [];
    this.wanted = [];
    for (const root of this.roots) this.visit(root, v);
    let nearest = Math.max(1, v.h - (this.heightAt(v.lat, v.lon) ?? this.minTerrain));
    for (const node of this.drawn) nearest = Math.min(nearest, node.view?.distance ?? nearest);
    this.nearest = nearest;
    this.places?.update(v, camera, { width: viewportHeight * (camera.aspect || 1), height: viewportHeight }, (lat, lon) => this.heightAt(lat, lon));
    if (this.tileStatus) {
      this.tileStatus.begin(v.ecef);
      this.tileStatus.addGround(this.drawn, this.frame, 0, this.map.maxZoom, (this.statusShape ??= moonShape(this.body, (n, u, w, lat, lon) => (n.heights ? heightIn(n, u, w) : this.heightAt(lat, lon)))), this.loading, Math.max(50, v.h - (this.heightAt(v.lat, v.lon) ?? 0))); // (no outline thicker than a tile your height over the ground across would have)
      this.tileStatus.end();
    }

    this.wanted.sort((a, b) => a.priority - b.priority);
    for (const node of this.wanted) {
      if (this.loading.size >= MAX_INFLIGHT) break;
      this.load(node);
    }
    // (another map chosen: the tiles drawn change to it, the coarsest first)
    if (this.drawn.some((n) => n.source !== this.map)) {
      const now = performance.now() / 1000;
      const old = this.drawn.filter((n) => n.mesh && n.source !== this.map && !n.swapping && now >= n.swapRetryAt).sort((a, b) => a.z - b.z);
      for (const node of old.slice(0, Math.max(0, MAX_INFLIGHT - this.swaps))) this.swapImage(node);
    }
    if (this.pending.length) {
      this.pending.sort((a, b) => a.z - b.z);
      for (const node of this.pending.splice(0, ACTIVATE_PER_FRAME)) if (node.state === 'pending') this.activate(node);
    }
    if (this.frame % EVICT_EVERY === 0) this.housekeep();
    this.stats.drawn = this.drawn.length;
    this.stats.loading = this.loading.size;
    this.stats.deepest = this.drawn.reduce((m, n) => Math.max(m, n.z), 0);
  }

  housekeep() {
    const all = [];
    this.forEach((n) => all.push(n));
    const ready = [];
    for (const node of all) {
      if ((node.state === 'loading' || node.state === 'pending') && this.frame - node.lastWanted > DROP_AFTER_FRAMES) this.unload(node);
      if (node.state === 'ready') ready.push(node);
    }
    this.stats.ready = ready.length;
    if (ready.length > this.options.maxTiles) {
      const spare = ready.filter((n) => n.lastUsed < this.frame - 1 && n.z > 0).sort((a, b) => a.lastUsed - b.lastUsed || b.z - a.z);
      for (const node of spare.slice(0, ready.length - this.options.maxTiles)) this.unload(node);
    }
    for (const node of all) if (node.children && this.frame - node.lastUsed > 600 && node.children.every((c) => c.state === 'idle' && !c.children)) node.children = null;
  }

  /** The ground's height (m above the Moon's sphere) at (lat, lon), from the finest loaded tile there; null if none. */
  heightAt(lat, lon) {
    const u = (angleDiff(lon, 0) + Math.PI) / Math.PI; // (0 to 2: tiles across at zoom 0)
    const w = THREE.MathUtils.clamp((Math.PI / 2 - lat) / Math.PI, 0, 1 - 1e-9);
    let node = this.roots[Math.min(1, Math.floor(u))];
    let best = node?.state === 'ready' ? node : null;
    while (node?.children) {
      const k = 2 ** (node.z + 1);
      const cx = Math.min(2 * k - 1, Math.floor(u * k));
      const cy = Math.min(k - 1, Math.floor(w * k));
      node = node.children[(cy - node.y * 2) * 2 + (cx - node.x * 2)];
      if (node?.state === 'ready') best = node;
    }
    if (!best?.heights) return this.body.flattening ? shapeOf(this.body.radius, this.body.flattening, lat) : null;
    const k = 2 ** best.z;
    return heightIn(best, u * k - best.x, w * k - best.y);
  }

  surfaceAt(lat, lon) {
    return this.heightAt(lat, lon);
  }

  /** Where world ray `ray` meets the ground: { world, ecef, lat, lon } or null (ecef: the Moon's frame). */
  raycast(ray, pose) {
    const o = _v.copy(ray.origin).applyMatrix4(pose.inverse);
    const d = _w.copy(ray.direction).transformDirection(pose.inverse);
    let h = 0;
    let hit = null;
    for (let pass = 0; pass < 3; pass++) {
      const t = intersectSphere(o, d, this.body.radius + h);
      if (t == null) return pass ? hitAt(this.body, hit, pose) : null;
      hit = o.clone().addScaledVector(d, t);
      const geo = this.body.toGeodetic(hit.x, hit.y, hit.z);
      h = this.heightAt(geo.lat, geo.lon) ?? 0;
    }
    return hitAt(this.body, hit, pose);
  }
}

/** The part of its image at zoom `iz` (its own, or a coarser tile's) that tile `node` covers: offset xy, scale zw. */
function partOf(node, iz) {
  const sub = 2 ** (node.z - iz);
  return new THREE.Vector4((node.x % sub) / sub, (node.y % sub) / sub, 1 / sub, 1 / sub);
}

/** A tile's part of the plain Moon's picture (its whole: longitude -180° at the left, north at the top; three's textures flipped: v up). */
function plainBox(node) {
  const k = 2 ** node.z;
  return new THREE.Vector4(node.x / (2 * k), 1 - node.y / k, 1 / (2 * k), -1 / k);
}

function heightIn(node, u, v) {
  const side = SEGMENTS + 1;
  const fx = THREE.MathUtils.clamp(u * SEGMENTS, 0, SEGMENTS);
  const fy = THREE.MathUtils.clamp(v * SEGMENTS, 0, SEGMENTS);
  const i = Math.min(SEGMENTS - 1, Math.floor(fx));
  const j = Math.min(SEGMENTS - 1, Math.floor(fy));
  const tx = fx - i;
  const ty = fy - j;
  const h = node.heights;
  const a = h[j * side + i] * (1 - tx) + h[j * side + i + 1] * tx;
  const b = h[(j + 1) * side + i] * (1 - tx) + h[(j + 1) * side + i + 1] * tx;
  return a * (1 - ty) + b * ty;
}

function hitAt(body, p, pose) {
  const geo = body.toGeodetic(p.x, p.y, p.z);
  return { ecef: p, world: p.clone().applyMatrix4(pose.matrix), lat: geo.lat, lon: geo.lon };
}

/** The nearest t ≥ 0 at which ray (o + t d) meets a sphere of radius `r` round the origin, or null. */
export function intersectSphere(o, d, r) {
  const A = d.dot(d);
  const B = 2 * o.dot(d);
  const C = o.dot(o) - r * r;
  const disc = B * B - 4 * A * C;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t0 = (-B - s) / (2 * A);
  const t1 = (-B + s) / (2 * A);
  if (t0 >= 0) return t0;
  if (t1 >= 0) return t1;
  return null;
}

