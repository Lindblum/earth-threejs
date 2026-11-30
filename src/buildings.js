import * as THREE from 'three';
import { MERCATOR_MAX_LAT, WGS84_A, angleDiff, geodeticToEcef, mercatorX, mercatorY, surfaceNormal, tileLat, tileLon } from './geo.js';
import { BUILDINGS, ELEVATION } from './sources.js';
import { ATMOSPHERE_GLSL, atmosphereUniforms } from './atmosphere.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, earthDepthUniforms } from './earthDepth.js';
import { GAIN_POINTS } from './tileMaterial.js';

// Map → Buildings: OpenStreetMap's buildings as blocks (OpenFreeMap's vector
// tiles; see buildingsMesh.js, in the tile worker), near the viewer only. The
// tiles (all at BUILDINGS.zoom, the finest there is) within RANGE_M of the
// viewer are loaded, nearest first, while you're within MAX_HEIGHT_M of the
// ground; further off, a building's a speck, and the photos show it anyway.
//
// Coloured by the ground's own image: each roof shows the photo from above,
// each wall its footprint edge's colours stretched up it, in stripes. Each
// tile's image is pasted together (GroundImage, below) from the ground's
// tiles drawn over it, colour matched as they are, at the finest of their
// sizes (to IMAGE_MAX px a side), and pasted again whenever they change (the
// nearest first, COMPOSE_PER_FRAME a frame): as sharp as the ground beside
// it. Until the ground under a tile has an image, plain grey blocks.
//
// Lit as the ground is (the Sun, the air between: see atmosphere.js), each
// face flat: a roof as bright as the ground beside it (the photo has its
// light already), a wall by how it faces the Sun, against level ground. Drawn in the Earth's depth range (see
// earthDepth.js): `nearest(viewer)` says how close they come, for the Globe's.

const RANGE_M = 3000; // tiles nearer than this (at their nearest) are loaded and drawn
const MAX_HEIGHT_M = 6000; // above the ground: higher, none drawn (or loaded)
const MAX_TILES = 24; // drawn at once, at most (the nearest)
const KEEP_TILES = 48; // loaded tiles kept (least recently drawn dropped first)
const MAX_INFLIGHT = 3;
const RETRY_S = 10;
const IMAGE_MIN = 256; // px a side: a tile's pasted ground image, at least...
const IMAGE_MAX = 4096; // ...and at most (zoom 18's detail at zoom 14's tiles)
const COMPOSE_PER_FRAME = 1; // tiles' images pasted again a frame, at most (the nearest first)
const IMAGE_IDLE_FRAMES = 300; // a tile not drawn this long gives up its image (memory)

const vertexShader = /* glsl */ `
${ATMOSPHERE_GLSL}
${EARTH_DEPTH_PARS}
varying vec3 vSun;
varying float vShade;
varying float vLevel;
varying vec2 vUv;
varying vec3 vInscatter;
varying vec3 vTransmit;
varying float vRoof;
const float AMBIENT = 0.45; // the sky's light, on a face looking straight up (half that on a wall)
const float DIFFUSE = 0.75; // the Sun's, on a face square on to it
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vec3 ecef = (ecefFromWorld * world).xyz;
  vec3 up = normalize(ecef);
  vec3 n = normalize(normal);
  // (the face's side toward the eye: walls' normals go either way)
  vec3 toEye = mat3(ecefFromWorld) * (cameraPosition - world.xyz);
  if (dot(n, toEye) < 0.0) n = -n;
  float upness = dot(n, up);
  vRoof = step(0.7, upness);
  vUv = uv;
  vec3 stretched = atmoStretch(ecef);
  vec3 toSun = normalize(sunDirection);
  vSun = sunlightAt(stretched, 0.0);
  vShade = AMBIENT * (0.5 + 0.5 * upness) + DIFFUSE * max(dot(n, toSun), 0.0);
  vLevel = AMBIENT + DIFFUSE * max(dot(up, toSun), 0.0); // (the same, for level ground)
  vec3 toHere = -toEye * (STRETCH / 1000.0);
  float distance = length(toHere);
  atmosphere(atmoCamera(), toHere / max(distance, 1e-9), distance, 6, vInscatter, vTransmit);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); // (three's, in 64 bits: precise near the eye)
  ${EARTH_DEPTH}
}
`;

const fragmentShader = /* glsl */ `
${ATMOSPHERE_GLSL}
uniform float hasMap; // 1: coloured by the ground's image; 0: plain grey
uniform sampler2D map; // the tile's pasted ground image (sRGB-encoded by hand: see GroundImage)
varying vec3 vSun;
varying float vShade;
varying float vLevel;
varying vec2 vUv;
varying vec3 vInscatter;
varying vec3 vTransmit;
varying float vRoof;
const vec3 WALL = vec3(0.50, 0.47, 0.43); // (linear: a light warm grey)
const vec3 ROOF = vec3(0.30, 0.29, 0.28);
const float MAX_WALL = 1.4; // a wall at most this much brighter than the ground in front of it
void main() {
  vec3 lit;
  if (hasMap > 0.5) {
    vec3 c = texture2D(map, vUv).rgb;
    vec3 color = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); // (sRGB to linear)
    lit = color * vSun * min(vShade / max(vLevel, 1e-3), MAX_WALL);
  } else lit = mix(WALL, ROOF, vRoof) * vSun * vShade;
  gl_FragColor = vec4(atmoOver(lit, vInscatter, vTransmit), 1.0);
  #include <colorspace_fragment>
}
`;

/** One tile's material (the shader's the same for all: one program), with its own ground image. */
function buildingMaterial() {
  return new THREE.ShaderMaterial({
    name: 'BuildingMaterial',
    vertexShader,
    fragmentShader,
    uniforms: { ...atmosphereUniforms, ...earthDepthUniforms, hasMap: { value: 0 }, map: { value: null } },
    side: THREE.DoubleSide,
  });
}

// GroundImage: a tile's ground image pasted together, in one render into its
// own target: a quad for each ground tile, the coarse one covering it all
// first, the finer ones drawn over their parts of it. Each looks its image up
// as tileMaterial.js does (times its colour-matching gains), and is stored
// sRGB-encoded by hand (8 bits, without banding in the shadows).

const pasteVertex = /* glsl */ `
uniform vec4 rect; // where the quad goes in the tile: x, y (from the north-west), width, height
uniform mat3 local; // the quad's uvs (0-1) into its ground tile's
varying vec2 vTile;
void main() {
  vTile = (local * vec3(position.xy, 1.0)).xy;
  // (the north edge at the target's row 0: the buildings' uvs then look it up as they are)
  gl_Position = vec4((rect.xy + position.xy * rect.zw) * 2.0 - 1.0, 0.0, 1.0);
}
`;
const pasteFragment = /* glsl */ `
uniform sampler2D map;
uniform mat3 mapTransform; // the ground tile's uvs into its image (part of a coarser one)
uniform sampler2D gainMap;
varying vec2 vTile;
const float GAIN_POINTS = ${GAIN_POINTS}.0;
void main() {
  vec3 uvw = vec3(vTile, 1.0);
  vec2 g = (vTile * (GAIN_POINTS - 1.0) + 0.5) / GAIN_POINTS;
  vec3 gain = exp2((texture2D(gainMap, g).rgb * 255.0 - 128.0) / 32.0);
  vec3 c = clamp(texture2D(map, (mapTransform * uvw).xy).rgb * gain, 0.0, 1.0);
  gl_FragColor = vec4(mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)), 1.0);
}
`;

class GroundImage {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(); // (unused: the quads place themselves)
    this.quad = new THREE.BufferGeometry();
    this.quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
    this.quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.pool = []; // quads, each with its own material
    this.anisotropy = renderer.capabilities.getMaxAnisotropy();
  }

  quadAt(i) {
    while (this.pool.length <= i) {
      const material = new THREE.ShaderMaterial({
        vertexShader: pasteVertex,
        fragmentShader: pasteFragment,
        uniforms: { rect: { value: new THREE.Vector4() }, local: { value: new THREE.Matrix3() }, map: { value: null }, mapTransform: { value: new THREE.Matrix3() }, gainMap: { value: null } },
        depthTest: false,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.quad, material);
      mesh.frustumCulled = false;
      this.pool.push(mesh);
    }
    return this.pool[i];
  }

  /**
   * Tile (z, x, y)'s image pasted from `base` (a ground node covering it all) and `parts` (finer
   * ones inside it) into `target` (made, or remade at a new size, as needed): the target.
   */
  paste(target, z, x, y, base, parts) {
    let deepest = base.z;
    for (const n of parts) deepest = Math.max(deepest, n.z);
    const size = THREE.MathUtils.clamp(256 * 2 ** (deepest - z), IMAGE_MIN, IMAGE_MAX);
    if (!target || target.width !== size) {
      target?.dispose();
      target = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
      target.texture.anisotropy = this.anisotropy;
    }
    this.scene.clear();
    const place = (i, node, rect, local) => {
      const mesh = this.quadAt(i);
      const u = mesh.material.uniforms;
      u.rect.value.copy(rect);
      u.local.value.copy(local);
      node.texture.updateMatrix();
      u.map.value = node.texture;
      u.mapTransform.value.copy(node.texture.matrix);
      u.gainMap.value = node.gainMap;
      mesh.renderOrder = i;
      this.scene.add(mesh);
    };
    // the base over the whole tile: the tile's uvs into its (coarser, or the same) tile
    const s = 2 ** (base.z - z);
    place(0, base, _rect.set(0, 0, 1, 1), _local.set(s, 0, x * s - base.x, 0, s, y * s - base.y, 0, 0, 1));
    // the finer ones (coarsest first), each over its own part
    [...parts].sort((a, b) => a.z - b.z).forEach((node, i) => {
      const k = 2 ** (node.z - z);
      place(i + 1, node, _rect.set(node.x / k - x, node.y / k - y, 1 / k, 1 / k), _local.identity());
    });
    // (to the target, not the headset)
    const renderer = this.renderer;
    const xr = renderer.xr.enabled;
    const before = renderer.getRenderTarget();
    renderer.xr.enabled = false;
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(before);
    renderer.xr.enabled = xr;
    this.scene.clear();
    return target;
  }

  dispose() {
    this.quad.dispose();
    for (const mesh of this.pool) mesh.material.dispose();
  }
}

const _rect = new THREE.Vector4();
const _local = new THREE.Matrix3();

const _p = [0, 0, 0];

export class Buildings {
  /**
   * `ask(message, transfer)`: a job for the tile worker, a promise of its answer (see Globe). `cancel(id)`.
   * `imagesOver(z, x, y)`: the ground's images over tile (z, x, y) (Globe's). `renderer`: to paste them with.
   */
  constructor(ask, cancel, imagesOver, renderer) {
    this.ask = ask;
    this.cancel = cancel;
    this.imagesOver = imagesOver;
    this.groundImage = new GroundImage(renderer);
    this.group = new THREE.Group();
    this.group.name = 'buildings';
    this.tiles = new Map(); // "x/y" -> { x, y, state: 'loading' | 'ready' | 'empty' | 'failed', mesh, minH, maxH, lastUsed, jobId, retryAt }
    this.inflight = 0;
    this.terrain = true;
    this.frame = 0;
    this.nearestM = Infinity;
    this.template = null; // the tiles' URL, from OpenFreeMap's TileJSON (it names the current build)
    this.templateAsked = 0;
    this.stats = { tiles: 0, buildings: 0 };
  }

  /** The vector tiles' URL template, asked of the TileJSON once (and again after a failure, now and then). */
  urlTemplate() {
    if (this.template || this.asking) return this.template;
    const now = performance.now() / 1000;
    if (now - this.templateAsked < RETRY_S) return null;
    this.templateAsked = now;
    this.asking = fetch(BUILDINGS.tilejson, { credentials: 'omit' })
      .then((r) => r.json())
      .then((json) => (this.template = json.tiles?.[0] ?? null))
      .catch(() => null)
      .finally(() => (this.asking = null));
    return null;
  }

  /** Terrain on or off: the buildings stood again on the ground as it now is. */
  setTerrain(on) {
    if (on === this.terrain) return;
    this.terrain = on;
    for (const tile of [...this.tiles.values()]) this.drop(tile);
  }

  /** How near the buildings drawn come to `viewer` (ECEF, real m): their tiles' nearest, roughly (never too far). */
  nearest() {
    return this.nearestM;
  }

  /**
   * Per frame, after the Globe's own: `v` the viewer (Globe.update's: ecef, lat, lon, h),
   * `ground` the ground's height under them (m, or null).
   */
  update(v, ground) {
    this.frame++;
    this.nearestM = Infinity;
    const z = BUILDINGS.zoom;
    const above = v.h - (ground ?? 0);
    const shown = new Set();
    if (above < MAX_HEIGHT_M && Math.abs(v.lat) < MERCATOR_MAX_LAT) {
      const n = 2 ** z;
      const mx = mercatorX(angleDiff(v.lon, 0)) * n;
      const my = mercatorY(v.lat) * n;
      const tileM = (2 * Math.PI * WGS84_A * Math.cos(v.lat)) / n;
      const reach = Math.ceil(RANGE_M / tileM) + 1;
      const candidates = [];
      for (let ty = Math.floor(my) - reach; ty <= Math.floor(my) + reach; ty++) {
        if (ty < 0 || ty >= n) continue;
        for (let dx = -reach; dx <= reach; dx++) {
          const tx = (((Math.floor(mx) + dx) % n) + n) % n;
          const key = `${tx}/${ty}`;
          const tile = this.tiles.get(key);
          const distance = this.distanceTo(tx, ty, tile, v);
          if (distance < RANGE_M) candidates.push({ key, tx, ty, tile, distance });
        }
      }
      candidates.sort((a, b) => a.distance - b.distance);
      const template = this.urlTemplate();
      for (const c of candidates.slice(0, MAX_TILES)) {
        let tile = c.tile;
        if (!tile) {
          tile = { x: c.tx, y: c.ty, state: 'idle', lastUsed: this.frame };
          this.tiles.set(c.key, tile);
        }
        tile.lastUsed = this.frame;
        if (tile.state === 'failed' && performance.now() / 1000 >= tile.retryAt) tile.state = 'idle';
        if (tile.state === 'idle' && template && this.inflight < MAX_INFLIGHT) this.load(tile, template);
        if (tile.state === 'ready') {
          shown.add(tile);
          tile.distance = c.distance;
          this.nearestM = Math.min(this.nearestM, c.distance);
        }
      }
    }
    let count = 0;
    let tiles = 0;
    const stale = [];
    for (const tile of this.tiles.values()) {
      if (!tile.mesh) continue;
      tile.mesh.visible = shown.has(tile);
      if (!tile.mesh.visible) continue;
      tiles++;
      count += tile.count;
      // its ground image: pasted again if what's drawn beneath has changed
      const ground = this.imagesOver(z, tile.x, tile.y);
      if (!ground.base) continue;
      const key = [ground.base, ...ground.parts].map((n) => `${n.z}/${n.x}/${n.y}:${n.texture.id}:${n.gainVersion}`).join(' ');
      if (key !== tile.groundKey) stale.push({ tile, ground, key, distance: tile.distance });
    }
    stale.sort((a, b) => a.distance - b.distance);
    for (const { tile, ground, key } of stale.slice(0, COMPOSE_PER_FRAME)) {
      tile.image = this.groundImage.paste(tile.image, z, tile.x, tile.y, ground.base, ground.parts);
      tile.groundKey = key;
      const u = tile.mesh.material.uniforms;
      u.map.value = tile.image.texture;
      u.hasMap.value = 1;
    }
    this.stats.tiles = tiles;
    this.stats.buildings = count;
    if (this.frame % 60 === 0) this.housekeep();
  }

  /** The nearest the tile's buildings could be to the viewer (real m): their lat / lon box, between their lowest and highest. */
  distanceTo(tx, ty, tile, v) {
    const z = BUILDINGS.zoom;
    const north = tileLat(ty, z);
    const south = tileLat(ty + 1, z);
    const west = tileLon(tx, z);
    const east = tileLon(tx + 1, z);
    const lat = THREE.MathUtils.clamp(v.lat, south, north);
    const dw = angleDiff(v.lon, west);
    const width = east - west;
    const lon = dw >= 0 && dw <= width ? v.lon : Math.abs(angleDiff(v.lon, west)) < Math.abs(angleDiff(v.lon, east)) ? west : east;
    const h = tile?.state === 'ready' ? THREE.MathUtils.clamp(v.h, tile.minH, tile.maxH) : v.h;
    geodeticToEcef(lat, lon, h, _p);
    const d = Math.hypot(v.ecef.x - _p[0], v.ecef.y - _p[1], v.ecef.z - _p[2]);
    // (over the horizon: none of it to see)
    const up = surfaceNormal(lat, lon);
    const facing = (v.ecef.x - _p[0]) * up[0] + (v.ecef.y - _p[1]) * up[1] + (v.ecef.z - _p[2]) * up[2];
    return facing < -1000 ? Infinity : Math.max(1, d);
  }

  load(tile, template) {
    const z = BUILDINGS.zoom;
    tile.state = 'loading';
    this.inflight++;
    const url = template.replace('{z}', z).replace('{x}', tile.x).replace('{y}', tile.y);
    const ez = Math.min(ELEVATION.maxZoom, z);
    const { id, promise } = this.ask({ type: 'buildings', z, x: tile.x, y: tile.y, url, elevationUrl: this.terrain ? ELEVATION.url(ez, tile.x, tile.y) : null });
    tile.jobId = id;
    const terrain = this.terrain;
    promise.then(
      ({ mesh }) => {
        this.inflight--;
        if (tile.jobId !== id) return; // (dropped meanwhile)
        tile.jobId = null;
        if (terrain !== this.terrain) return void (tile.state = 'idle');
        if (!mesh) return void (tile.state = 'empty');
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 4, true));
        geometry.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs, 2));
        geometry.setIndex(new THREE.BufferAttribute(mesh.index, 1));
        geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), mesh.radius);
        const m = new THREE.Mesh(geometry, buildingMaterial());
        m.position.fromArray(mesh.center);
        m.updateMatrix();
        m.matrixAutoUpdate = false;
        m.renderOrder = EARTH_ORDER.tiles + 1; // (after the ground)
        m.visible = false;
        m.raycast = () => {};
        m.userData.buildings = tile;
        tile.mesh = m;
        tile.minH = mesh.minH;
        tile.maxH = mesh.maxH;
        tile.count = mesh.count;
        tile.state = 'ready';
        this.group.add(m);
      },
      (e) => {
        this.inflight--;
        if (tile.jobId !== id) return;
        tile.jobId = null;
        if (e?.name === 'AbortError') return void (tile.state = 'idle');
        console.warn(`[earth] buildings ${z}/${tile.x}/${tile.y} failed:`, e?.message ?? e);
        tile.state = 'failed';
        tile.retryAt = performance.now() / 1000 + RETRY_S;
      },
    );
  }

  drop(tile) {
    if (tile.jobId) {
      this.cancel(tile.jobId);
      tile.jobId = null;
    }
    if (tile.mesh) {
      this.group.remove(tile.mesh);
      tile.mesh.geometry.dispose();
      tile.mesh.material.dispose();
      tile.mesh = null;
    }
    this.dropImage(tile);
    this.tiles.delete(`${tile.x}/${tile.y}`);
  }

  /** `tile`'s pasted ground image given up (pasted afresh when it's drawn again). */
  dropImage(tile) {
    tile.image?.dispose();
    tile.image = null;
    tile.groundKey = null;
    if (tile.mesh) {
      tile.mesh.material.uniforms.map.value = null;
      tile.mesh.material.uniforms.hasMap.value = 0;
    }
  }

  /** Loads no longer wanted dropped; loaded tiles past KEEP_TILES (least recently drawn first), and forgotten empty ones, too. */
  housekeep() {
    const all = [...this.tiles.values()];
    for (const tile of all) if (tile.state === 'loading' && this.frame - tile.lastUsed > 120) this.drop(tile);
    for (const tile of all) if ((tile.state === 'empty' || tile.state === 'failed' || tile.state === 'idle') && this.frame - tile.lastUsed > 600) this.drop(tile);
    for (const tile of all) if (tile.image && this.frame - tile.lastUsed > IMAGE_IDLE_FRAMES) this.dropImage(tile);
    const ready = all.filter((t) => t.state === 'ready').sort((a, b) => a.lastUsed - b.lastUsed);
    for (const tile of ready.slice(0, Math.max(0, ready.length - KEEP_TILES))) this.drop(tile);
  }

  dispose() {
    for (const tile of [...this.tiles.values()]) this.drop(tile);
    this.groundImage.dispose();
  }
}
