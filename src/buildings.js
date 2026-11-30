import * as THREE from 'three';
import { MERCATOR_MAX_LAT, WGS84_A, angleDiff, geodeticToEcef, mercatorX, mercatorY, surfaceNormal, tileLat, tileLon } from './geo.js';
import { BUILDINGS, ELEVATION } from './sources.js';
import { ATMOSPHERE_GLSL, atmosphereUniforms } from './atmosphere.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, earthDepthUniforms } from './earthDepth.js';

// Map → Buildings: OpenStreetMap's buildings as blocks (OpenFreeMap's vector
// tiles; see buildingsMesh.js, in the tile worker), near the viewer only. The
// tiles (all at BUILDINGS.zoom, the finest there is) within RANGE_M of the
// viewer are loaded, nearest first, while you're within MAX_HEIGHT_M of the
// ground; further off, a building's a speck, and the photos show it anyway.
//
// Lit as the ground is (the Sun, the air between: see atmosphere.js), each
// face flat, walls lighter than roofs. Drawn in the Earth's depth range (see
// earthDepth.js): `nearest(viewer)` says how close they come, for the Globe's.

const RANGE_M = 3000; // tiles nearer than this (at their nearest) are loaded and drawn
const MAX_HEIGHT_M = 6000; // above the ground: higher, none drawn (or loaded)
const MAX_TILES = 24; // drawn at once, at most (the nearest)
const KEEP_TILES = 48; // loaded tiles kept (least recently drawn dropped first)
const MAX_INFLIGHT = 3;
const RETRY_S = 10;

const vertexShader = /* glsl */ `
${ATMOSPHERE_GLSL}
${EARTH_DEPTH_PARS}
varying vec3 vLight;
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
  vec3 stretched = atmoStretch(ecef);
  float sun = max(dot(n, normalize(sunDirection)), 0.0);
  vLight = sunlightAt(stretched, 0.0) * (AMBIENT * (0.5 + 0.5 * upness) + DIFFUSE * sun);
  vec3 toHere = -toEye * (STRETCH / 1000.0);
  float distance = length(toHere);
  atmosphere(atmoCamera(), toHere / max(distance, 1e-9), distance, 6, vInscatter, vTransmit);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); // (three's, in 64 bits: precise near the eye)
  ${EARTH_DEPTH}
}
`;

const fragmentShader = /* glsl */ `
${ATMOSPHERE_GLSL}
varying vec3 vLight;
varying vec3 vInscatter;
varying vec3 vTransmit;
varying float vRoof;
const vec3 WALL = vec3(0.50, 0.47, 0.43); // (linear: a light warm grey)
const vec3 ROOF = vec3(0.30, 0.29, 0.28);
void main() {
  vec3 lit = mix(WALL, ROOF, vRoof) * vLight;
  gl_FragColor = vec4(atmoOver(lit, vInscatter, vTransmit), 1.0);
  #include <colorspace_fragment>
}
`;

function buildingMaterial() {
  return new THREE.ShaderMaterial({
    name: 'BuildingMaterial',
    vertexShader,
    fragmentShader,
    uniforms: { ...atmosphereUniforms, ...earthDepthUniforms },
    side: THREE.DoubleSide,
  });
}

const _p = [0, 0, 0];

export class Buildings {
  /** `ask(message, transfer)`: a job for the tile worker, a promise of its answer (see Globe). `cancel(id)`. */
  constructor(ask, cancel) {
    this.ask = ask;
    this.cancel = cancel;
    this.group = new THREE.Group();
    this.group.name = 'buildings';
    this.material = buildingMaterial();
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
          this.nearestM = Math.min(this.nearestM, c.distance);
        }
      }
    }
    let count = 0;
    let tiles = 0;
    for (const tile of this.tiles.values()) {
      if (!tile.mesh) continue;
      tile.mesh.visible = shown.has(tile);
      if (tile.mesh.visible) (tiles++, (count += tile.count));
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
        geometry.setIndex(new THREE.BufferAttribute(mesh.index, 1));
        geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), mesh.radius);
        const m = new THREE.Mesh(geometry, this.material);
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
      tile.mesh = null;
    }
    this.tiles.delete(`${tile.x}/${tile.y}`);
  }

  /** Loads no longer wanted dropped; loaded tiles past KEEP_TILES (least recently drawn first), and forgotten empty ones, too. */
  housekeep() {
    const all = [...this.tiles.values()];
    for (const tile of all) if (tile.state === 'loading' && this.frame - tile.lastUsed > 120) this.drop(tile);
    for (const tile of all) if ((tile.state === 'empty' || tile.state === 'failed' || tile.state === 'idle') && this.frame - tile.lastUsed > 600) this.drop(tile);
    const ready = all.filter((t) => t.state === 'ready').sort((a, b) => a.lastUsed - b.lastUsed);
    for (const tile of ready.slice(0, Math.max(0, ready.length - KEEP_TILES))) this.drop(tile);
  }

  dispose() {
    for (const tile of [...this.tiles.values()]) this.drop(tile);
    this.material.dispose();
  }
}
