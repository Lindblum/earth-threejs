import * as THREE from 'three';
import { CLOUDS, CLOUD_DETAIL } from './sources.js';
import { geodeticToEcef } from './geo.js';
import { ATMOSPHERE_GLSL, atmosphereUniforms } from './atmosphere.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, OVER_BLENDING, earthDepthUniforms } from './earthDepth.js';
import { CLOUD_GLSL, CLOUD_LOOK_GLSL, LAYERS_KM, MAX_TOP_KM, NEAR_KM, NO_CLOUDS, NO_SHADE, SHADOW, WHITE, cloudUniforms } from './cloudShared.js';
import { makeSurface } from './cloudSurface.js';
import { ImageLoads } from './viewLoad.js';

// Layers → Clouds: the world's clouds as they are now, at their height.
//
// NOAA's hourly mosaic of the geostationary satellites' infrared is turned,
// in the tile worker, into each place's cloud cover and the height of its
// top (colder tops are higher: see tileWorker.js clouds). They're drawn as
// stacked shells, LAYERS_KM up: each shows the clouds whose tops reach it,
// so a cloud seen from above shows at its top's height, from below from
// its base, and tall storms have depth. A column's layers share its cover
// between them, so stacked they add up to it.
//
// Where the ground comes up into a layer, the layer fades out over its last
// few hundred metres above it: the ground as drawn round the viewer (see
// groundCapture.js), the world's coarse height map further off. And a layer
// fades out close round the eye (flying through it, it doesn't slice the view).
//
// Round the viewer, while they're within PATCH.belowM of the ground, a finer
// patch (PATCH.spanDeg of latitude across, 1 to 2 km a pixel, every 10
// minutes) from whichever geostationary satellite is nearest overhead (see
// sources.js CLOUD_DETAIL), analysed the same way, lies over the world's
// map, fading into it at its edges (and where that satellite can't see).
// It's asked again as the viewer moves PATCH.moveDeg from its middle.
//
// One equirectangular image, so a shell's uvs are just longitude and
// latitude. Lit by the Sun as the ground is, reddening at sunrise and sunset,
// and seen through the air (see atmosphere.js). Drawn after the ground
// without hiding it from the depth buffer, pulled a little toward the eye in
// it (so a cloud deck lying on the ground wins, however coarse the depth);
// seen from outside (above it) only its near side, from inside only its
// underside.
//
// New data crossfades in (FADE_S): a fresh world map, or a fresh patch (moved
// with the viewer, or newer), each layer fading from what it showed to what it
// shows now, rather than jumping; and the first map fades in from clear sky.
//
// Seen from above, the tops are shaded as relief (cloudShared.js RELIEF): the
// worker works out their slopes from their heights, lit by the Sun, darker in
// hollows, with the visible light's fine detail by day (see tileWorker.js
// cloudShading); shade goes toward slate blue-grey (SLATE), not grey. By
// day the visible light also adds the low cloud the infrared misses. And the
// clouds shade the ground beneath them (see tileMaterial.js, cloudShared.js).
//
// Layers → Clouds (Surface) draws the same data as one raised sheet instead (see
// cloudSurface.js); this keeps the data while either shows (setModes).

const SEGMENTS = [256, 128]; // a shell's grid: around, and pole to pole
const BLOCK_DEG = 2.8; // (the patch's clear-ground blocks, as the world's: see tileWorker.js)
const angleDeg = (d) => ((((d + 180) % 360) + 360) % 360) - 180; // (a difference of longitudes, -180 to 180)
// Seen from below, a layer's dimmed by the cloud above it in its column (light's lost through it:
// Beer–Lambert; from above, clouds are bright whatever their depth, the light scattered back up); from
// either side shaded by taller cloud toward the Sun, and from above the tops in relief (see cloudShared.js)
const DIM = { perKm: 0.28, floor: 0.28, below: 0.75 }; // (the cloud within `below` km of its top's left bright)
const FADE_S = 4;
const SWITCH_S = 1; // Off, Layered and Surface crossfade into each other over this
// Layers → Cloud Time-Lapse: the last full hour there's data for, over and over: the world's map from its one hourly
// mosaic to the next, the patch by its own images every 10 minutes, each fading into the next; at the end it holds,
// then cuts to the start (so it's plain where that is). What's loaded meanwhile joins in there.
export const CLOUD_MOTIONS = { off: { label: 'Off' }, hour: { label: 'Last Hour' } };
const HOUR_MS = 3600e3;
const STEP_MS = 600e3;
const FILM = { playS: 6, holdS: 1, lateMs: 50 * 60e3, lookS: 5, retryMs: 60e3, tries: 4 }; // (`lateMs`: by when an hour's images are out; asked too early, the hour before's come back; `retryMs`: one that failed is asked again after this, `tries` in all)
const PATCH = { spanDeg: 30, belowM: 4e6, snapDeg: 5, moveDeg: 7.5 };

const vertexShader = /* glsl */ `
${EARTH_DEPTH_PARS}
varying vec2 vUv;
varying vec3 vEcef;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vEcef = position;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  ${EARTH_DEPTH}
}
`;
const AIR_STEPS = 4;

const f = (x) => x.toFixed(3);
const fragmentShader = /* glsl */ `
uniform float layerKm;
uniform float cloudShow; // (0 to 1: fading in or out as Clouds is switched)
varying vec2 vUv;
varying vec3 vEcef;
varying vec3 vWorld;
${ATMOSPHERE_GLSL}
${CLOUD_GLSL}
${CLOUD_LOOK_GLSL}
float layerAlpha(vec2 t) { return cloudLayerAlpha(t, layerKm); }
void main() {
  // mid-fade, each layer's cloud goes from what it showed to what it shows now (not the tops' heights mixed:
  // a cloud doesn't rise through the layers as it fades in)
  vec2 now = cloudColumnNow(vUv);
  vec2 t = now;
  float a = layerAlpha(now);
  if (cloudFade < 1.0) {
    vec2 was = cloudColumnWas(vUv);
    a = mix(layerAlpha(was), a, cloudFade);
    t = cloudBlend(was, now);
  }
  float cover = t.r;
  float top = t.g * ${MAX_TOP_KM.toFixed(1)};
  // ...and not where the ground rises into it
  vec3 p = atmoStretch(vEcef);
  float altitude = altitudeKm(p);
  a *= cloudClearance(vUv, vEcef, altitude) * cloudShow;
  // the eye's way: from here, through the air
  vec3 toHere = mat3(ecefFromWorld) * (vWorld - cameraPosition) * (STRETCH / 1000.0);
  float distance = length(toHere);
  a *= smoothstep(${NEAR_KM[0].toFixed(2)}, ${NEAR_KM[1].toFixed(2)}, distance);
  if (a < 0.002) discard;
  // lit as the ground is (day, sunset, night), but a little longer: their tops catch the Sun after it's set below
  vec3 light = sunlightAt(p, 0.02);
  // ...seen from below, dimmed by the cloud above it in its column; and shaded by higher cloud toward the Sun
  vec3 up = normalize(vEcef);
  float above = cover * max(0.0, top - layerKm - ${DIM.below.toFixed(2)});
  float fromBelow = smoothstep(-0.05, 0.05, dot(toHere, up) / max(distance, 1e-9));
  float shade = mix(1.0, mix(${DIM.floor.toFixed(2)}, 1.0, exp(-${DIM.perKm.toFixed(2)} * above)), fromBelow);
  vec3 sun = lightFrom(up);
  float sinSun = dot(up, sun);
  vec3 toSun = normalize(sun - up * sinSun + 1e-6 * up.yzx);
  shade *= 1.0 - ${SHADOW.strength.toFixed(2)} * cloudShadowed(vUv, up, sinSun, toSun, top) * smoothstep(-0.02, 0.06, sinSun);
  // ...and from above, the tops in relief
  if (fromBelow < 1.0) shade *= mix(cloudTops(vUv, up, sun, sinSun), 1.0, fromBelow);
  // (shaded toward slate blue-grey; a sunlit slope a little brighter than a flat top)
  vec3 tone = cloudTone(shade) * cloudTint(vUv); // (...and coloured by its top's temperature)
  vec3 L, T;
  atmosphere(atmoCamera(), toHere / max(distance, 1e-9), distance, ${AIR_STEPS}, L, T);
  gl_FragColor = vec4(atmoOver(${f(WHITE)} * light * tone, L, T), a);
  #include <colorspace_fragment>
}
`;

/** A shell `km` above the ellipsoid, uvs of longitude and latitude (`segments`: around, and pole to pole). */
export function shell(km, segments = SEGMENTS) {
  const [nu, nv] = segments;
  const positions = new Float32Array((nu + 1) * (nv + 1) * 3);
  const uvs = new Float32Array((nu + 1) * (nv + 1) * 2);
  const p = [0, 0, 0];
  for (let j = 0; j <= nv; j++) {
    const lat = Math.PI / 2 - (j / nv) * Math.PI;
    for (let i = 0; i <= nu; i++) {
      geodeticToEcef(lat, (i / nu) * 2 * Math.PI - Math.PI, km * 1000, p);
      const k = j * (nu + 1) + i;
      positions.set(p, k * 3);
      uvs[k * 2] = i / nu;
      uvs[k * 2 + 1] = j / nv; // (rows from the north, as the data's are)
    }
  }
  const index = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      index.push(a, a + nu + 1, a + 1, a + 1, a + nu + 1, a + nu + 2);
    }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}

/** A texture of the worker's bytes (RGBA), w × h, mipmapped (`wrap`: round the world east to west). */
function dataTexture(bytes, w, h, wrap) {
  const t = new THREE.DataTexture(bytes, w, h);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  if (wrap) t.wrapS = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

/**
 * The clouds (ECEF: a child of the globe's root). `width`: the infrared
 * image's (4096, or 2048 on headsets); `analyse({ url, visUrl, time })`: the
 * tile worker's cloud analysis of the world, resolving { clouds (RGBA bytes),
 * width, height, shade, shadeWidth, shadeHeight, ground, groundWidth };
 * `localGround`: the ground round the viewer's uniforms (GroundCapture's);
 * `analysePatch(message)`: the tile worker's analysis of the patch round the
 * viewer (see tileWorker.js cloudPatch), resolving { clouds, width, height, shade, shadeWidth, shadeHeight }.
 * The data goes to the shared cloudUniforms (cloudShared.js: the ground's
 * shadows read it too). group.userData.follow(viewer) each frame
 * (Globe.update's: its h (m), lat and lon): which sides show, and the patch;
 * group.userData.setMotion(motion): Cloud Time-Lapse (CLOUD_MOTIONS); `film`: its workers (cloudFilm.js), `elevationUrl` the ground's tiles for them.
 * it returns how far off the nearest layer that shows is (m; Infinity if none).
 */
export function makeClouds(width, analyse, localGround, analysePatch, film, elevationUrl) {
  const group = new THREE.Group();
  group.name = 'clouds';
  const ground = { value: NO_CLOUDS }; // (the world's coarse ground: the layers' and the surface's)
  let modes = { layered: true, surface: false };
  let ready = false; // (the first data's in)
  // each mode's fade: `p` 0 to 1 (linear, toward its mode being on or off), and its uniform, eased
  const fades = { layered: { p: 0, show: { value: 0 } }, surface: { p: 0, show: { value: 0 } } };
  let lastFollow = performance.now();
  const u = cloudUniforms; // (the data now, and before it while it fades out)
  let fadeStart = 0;
  // the latest data, shown while no time-lapse plays: the world's { map, shade }, and the patch { map, shade, box (a Vector4) }, or null
  const still = { world: null, patch: null };
  // the time-lapse: its data as they come, `worlds` (hour, ms -> { map, shade }) and `near` ({ key, box, frames: [{ time, map, shade }] });
  // what it plays, and what it goes on with after (each { from, to (ms), start, end (worlds), box, frames, patch (one that's still) })
  let motion = 'off';
  const worlds = new Map();
  let near = null;
  let filmed = null; // (the patch's quarters, for Tile Status: { key, tiles })
  let playing = null;
  let held = false; // (at its end: next, from the start)
  let entering = false; // (fading into its last moment, from what's now)
  let filmClock = 0;
  let filmRun = 0;
  let filmBusy = false;
  let lookedAt = -Infinity;
  const owned = new Set(); // every texture made,
  const own = (...args) => {
    const t = dataTexture(...args);
    owned.add(t);
    return t;
  };
  /** ...those nothing shows, or will, freed. */
  const sweep = () => {
    const kept = new Set([u.cloudMap, u.cloudShade, u.cloudPatchMap, u.cloudPatchShade, u.cloudPrevMap, u.cloudPrevShade, u.cloudPrevPatchMap, u.cloudPrevPatchShade].map((x) => x.value));
    const keep = (d) => d && kept.add(d.map).add(d.shade);
    keep(still.world);
    keep(still.patch);
    worlds.forEach(keep);
    near?.frames.forEach(keep);
    if (playing) [playing.start, playing.end, playing.patch, ...playing.frames].forEach(keep);
    for (const t of owned)
      if (!kept.has(t)) {
        t.dispose();
        owned.delete(t);
      }
  };
  /** The set now, or (`was`) the one before it: world's data and patch's (or null). */
  const show = (was, world, patch) => {
    const [map, shade, patchMap, patchShade, box, on] = was ? [u.cloudPrevMap, u.cloudPrevShade, u.cloudPrevPatchMap, u.cloudPrevPatchShade, u.cloudPrevPatchBox, u.cloudPrevPatchOn] : [u.cloudMap, u.cloudShade, u.cloudPatchMap, u.cloudPatchShade, u.cloudPatchBox, u.cloudPatchOn];
    map.value = world?.map ?? NO_CLOUDS;
    shade.value = world?.shade ?? NO_SHADE;
    patchMap.value = patch?.map ?? NO_CLOUDS;
    patchShade.value = patch?.shade ?? NO_SHADE;
    if (patch) box.value.copy(patch.box);
    on.value = patch ? 1 : 0;
  };
  /** The fade under way finished: the textures only it still showed freed. */
  const endFade = () => {
    u.cloudFade.value = 1;
    u.cloudPrevMap.value = u.cloudPrevPatchMap.value = NO_CLOUDS;
    u.cloudPrevShade.value = u.cloudPrevPatchShade.value = NO_SHADE;
    u.cloudPrevPatchOn.value = 0;
    sweep();
  };
  /** New data: what shows now becomes what fades out (one still fading out is dropped), then `apply` sets the new. */
  const crossfade = (apply) => {
    if (u.cloudFade.value < 1) endFade();
    u.cloudPrevMap.value = u.cloudMap.value;
    u.cloudPrevShade.value = u.cloudShade.value;
    u.cloudPrevPatchMap.value = u.cloudPatchMap.value;
    u.cloudPrevPatchShade.value = u.cloudPatchShade.value;
    u.cloudPrevPatchBox.value.copy(u.cloudPatchBox.value);
    u.cloudPrevPatchOn.value = u.cloudPatchOn.value;
    apply();
    u.cloudFade.value = 0;
    fadeStart = performance.now();
  };
  const materials = LAYERS_KM.map((km, i) => {
    const material = new THREE.ShaderMaterial({
      name: 'Clouds',
      vertexShader,
      fragmentShader,
      uniforms: { ground, cloudShow: fades.layered.show, layerKm: { value: km }, ...cloudUniforms, ...atmosphereUniforms, ...localGround, ...earthDepthUniforms },
      transparent: false, // (drawn with the Earth, before the rest: see earthDepth.js)
      ...OVER_BLENDING,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -8,
    });
    const mesh = new THREE.Mesh(shell(km), material);
    mesh.renderOrder = EARTH_ORDER.clouds + i;
    mesh.raycast = () => {};
    mesh.visible = false; // (until the data's in)
    group.add(mesh);
    return material;
  });
  const layers = [...group.children];
  const surface = makeSurface(ground, localGround, width, fades.surface.show);
  surface.mesh.visible = false;
  group.add(surface.mesh);
  const showModes = () => {
    for (const mesh of layers) mesh.visible = ready && fades.layered.p > 0;
    surface.mesh.visible = ready && fades.surface.p > 0;
  };
  let groundTexture = null;
  let gone = false;
  const images = new ImageLoads(); // (for Tile Loading: see loads)
  const live = [images.at('world', 'loading')]; // the clouds' now: the world's, and the patch's
  const load = () => {
    const stamp = `&_=${Math.floor(Date.now() / 1000 / CLOUDS.refreshS)}`;
    // (the mosaic's of the hour before: its Sun's taken as half an hour ago)
    return analyse({ url: CLOUDS.url(width) + stamp, visUrl: CLOUDS.visUrl(width) + stamp, time: Date.now() - 30 * 60000 }).then(
      ({ clouds, width: w, height: h, shade, shadeWidth, shadeHeight, ground, groundWidth }) => {
        if (gone) return;
        if (!groundTexture) {
          groundTexture = new THREE.DataTexture(ground, groundWidth, groundWidth / 2, THREE.RedFormat);
          groundTexture.magFilter = groundTexture.minFilter = THREE.LinearFilter;
          groundTexture.needsUpdate = true;
          ground.value = groundTexture;
        }
        still.world = { map: own(clouds, w, h, true), shade: own(shade, shadeWidth, shadeHeight, true) };
        if (playing) sweep();
        else crossfade(() => show(false, still.world, still.patch)); // (the old ones freed when the fade's done)
        ready = true;
        live[0].state = 'ready';
        showModes();
      },
      (e) => {
        if (!ready) live[0].state = 'failed';
        console.warn('[earth] clouds unavailable:', e?.message ?? e);
      },
    );
  };
  load();
  const timer = setInterval(load, CLOUDS.refreshS * 1000);

  // the patch round the viewer: { lat, lon (its middle, degrees), at (ms) }, and the one being made
  let patch = null;
  let asking = null;
  let failedAt = -Infinity;
  const patchSize = width / 2; // (2048 px, or 1024 on headsets)
  /** What to ask the worker for the patch about (latC, lonC) (degrees): as it is now, or was at `moment` (ms). Null: too little of it to see. */
  const patchJob = (latC, lonC, at, moment = null) => {
    const source = CLOUD_DETAIL.sources.reduce((a, b) => (Math.abs(angleDeg(b.lon - lonC)) < Math.abs(angleDeg(a.lon - lonC)) ? b : a));
    // its edges: square on the ground (wider in longitude away from the equator), within what the source covers;
    // it may cross the date line (its west edge from -180 to 180, its east past 180 then)
    const halfLat = PATCH.spanDeg / 2;
    const halfLon = Math.min(60, halfLat / Math.cos(latC * (Math.PI / 180)));
    const west = ((((lonC - halfLon + 180) % 360) + 360) % 360) - 180;
    const [s0, w0, n0, e0] = source.bounds ?? [-90, -180, 90, 540];
    const box = [Math.max(s0, latC - halfLat), Math.max(w0, west), Math.min(n0, latC + halfLat), Math.min(e0, west + 2 * halfLon)];
    if (box[2] - box[0] < 5 || box[3] - box[1] < 5) return null;
    // (in quarters, asked at once: a whole one's slow to make, on some servers)
    const half = patchSize / 2;
    const midLat = (box[0] + box[2]) / 2;
    const midLon = (box[1] + box[3]) / 2;
    const iso = (ms) => new Date(ms).toISOString().replace('.000', '');
    const times = moment != null ? [iso(moment)] : [50, 70, 90].map((minutes) => iso(Math.floor((at - minutes * 60000) / STEP_MS) * STEP_MS));
    const piece = (bbox, x, y, w) => {
      // (each piece's address, and others to fall back on if it comes back empty: older images, or asked again)
      const urls = source.timed
        ? times.map((time) => source.url(bbox, w, half, time))
        : moment != null
          ? [`${source.url(bbox, w, half)}&time=${times[0]}`]
          : [0, 1, 2].map((retry) => `${source.url(bbox, w, half)}&_=${Math.floor(at / 1000 / CLOUD_DETAIL.refreshS)}${retry ? `&retry=${retry}` : ''}`);
      const visUrls = source.vis ? times.map((time) => source.vis(bbox, w, half, time)) : undefined;
      return { urls, visUrls, x, y, w, h: half };
    };
    const parts = [0, 1, 2, 3].flatMap((q) => {
      const x = q & 1;
      const y = q >> 1;
      const [s, n] = [y ? box[0] : midLat, y ? midLat : box[2]];
      const [w, e] = [x ? midLon : box[1], x ? box[3] : midLon];
      // (past the date line: asked as the longitudes the servers know, a piece across it as two)
      if (w >= 180) return [piece([s, w - 360, n, e - 360], x * half, y * half, half)];
      const split = Math.round((half * (180 - w)) / (e - w));
      if (split <= 0 || split >= half) return [piece([s, w, n, e], x * half, y * half, half)];
      return [piece([s, w, n, 180], x * half, y * half, split), piece([s, -180, n, e - 360], x * half + split, y * half, half - split)];
    });
    const degPerPxX = (box[3] - box[1]) / patchSize;
    const degPerPxY = (box[2] - box[0]) / patchSize;
    const message = {
      parts,
      width: patchSize,
      height: patchSize,
      colormap: source.colormap,
      grey: source.grey,
      blockX: Math.round(BLOCK_DEG / degPerPxX),
      blockY: Math.round(BLOCK_DEG / degPerPxY),
      box,
      time: moment ?? at - (source.timed ? 50 : 10) * 60000,
    };
    return { message, source, box: new THREE.Vector4((box[1] + 180) / 360, (90 - box[2]) / 180, (box[3] - box[1]) / 360, (box[2] - box[0]) / 180) };
  };
  const askPatch = (lat, lon) => {
    const snap = PATCH.snapDeg;
    const latC = THREE.MathUtils.clamp(Math.round(lat / snap) * snap, -75, 75);
    const lonC = Math.round(lon / snap) * snap;
    const at = Date.now();
    const job = patchJob(latC, lonC, at);
    if (!job) return;
    const { message, source, box } = job;
    asking = { lat: latC, lon: lonC };
    const image = (live[1] = { state: 'loading' });
    analysePatch(message).then(
      ({ clouds, width: w, height: h, shade, shadeWidth, shadeHeight }) => {
        asking = null;
        if (gone) return;
        patch = { lat: latC, lon: lonC, at };
        image.state = 'ready';
        still.patch = { map: own(clouds, w, h, false), shade: own(shade, shadeWidth, shadeHeight, false), box };
        if (playing) sweep(); // (it goes on with it from its next start)
        else crossfade(() => show(false, still.world, still.patch));
      },
      (e) => {
        asking = null;
        image.state = 'failed';
        failedAt = Date.now();
        if (e?.name !== 'AbortError') console.warn(`[earth] detailed clouds (${source.id}) unavailable:`, e?.message ?? e);
      },
    );
  };
  const followPatch = (v) => {
    if (asking || v.h > PATCH.belowM || Date.now() - failedAt < 60000) return;
    const lat = v.lat * (180 / Math.PI);
    const lon = v.lon * (180 / Math.PI);
    const moved = !patch || Math.abs(lat - patch.lat) > PATCH.moveDeg || Math.abs(angleDeg(lon - patch.lon)) * Math.cos(lat * (Math.PI / 180)) > PATCH.moveDeg;
    if (moved || Date.now() - patch.at > CLOUD_DETAIL.refreshS * 1000) askPatch(lat, lon);
  };

  const filmEnd = () => Math.floor((Date.now() - FILM.lateMs) / HOUR_MS) * HOUR_MS;
  /** What the time-lapse hasn't got yet of its hour fetched, a couple at a time: the world's two maps, then the patch's images, its ends first. */
  const loadFilm = async () => {
    if (filmBusy) return;
    filmBusy = true;
    const run = filmRun;
    const stale = () => gone || run !== filmRun;
    const to = filmEnd();
    try {
      const world = async (time) => {
        if (worlds.has(time)) return;
        const at = `&time=${new Date(time).toISOString()}`;
        const d = await film.ask({ type: 'clouds', url: CLOUDS.url(width) + at, visUrl: CLOUDS.visUrl(width) + at, time, elevationUrl });
        if (stale()) return;
        worlds.set(time, { map: own(d.clouds, d.width, d.height, true), shade: own(d.shade, d.shadeWidth, d.shadeHeight, true) });
      };
      await Promise.all([world(to), world(to - HOUR_MS)]);
      if (stale()) return;
      for (const time of worlds.keys()) if (time > to || time < to - HOUR_MS) worlds.delete(time);
      if (!patch) return;
      const { lat, lon } = patch;
      const key = `${lat} ${lon} ${to}`;
      if (near?.key !== key) near = { key, box: null, frames: [], asked: new Set(), loading: new Set(), failed: new Map() }; // (failed: time -> { tries, at })
      const mine = near;
      const left = [6, 0, 3, 1, 5, 2, 4].map((i) => to - HOUR_MS + i * STEP_MS).filter((t) => {
        const f = mine.failed.get(t);
        return f ? f.tries < FILM.tries && performance.now() - f.at > FILM.retryMs : !mine.asked.has(t);
      });
      const lane = async () => {
        const time = left.shift();
        // (gone on somewhere else: there's next)
        if (time == null || patch.lat !== lat || patch.lon !== lon) return;
        const job = patchJob(lat, lon, Date.now(), time);
        if (!job) return;
        mine.asked.add(time);
        mine.loading.add(time);
        const d = await film.ask({ type: 'cloudPatch', ...job.message }).catch((e) => {
          if (stale()) return;
          mine.failed.set(time, { tries: (mine.failed.get(time)?.tries ?? 0) + 1, at: performance.now() });
          console.warn(`[earth] a cloud time-lapse image (${job.source.id}) unavailable:`, e?.message ?? e);
        });
        mine.loading.delete(time);
        if (stale() || near !== mine) return;
        if (d) {
          mine.failed.delete(time);
          mine.box = job.box;
          mine.frames.push({ time, box: job.box, map: own(d.clouds, d.width, d.height, false), shade: own(d.shade, d.shadeWidth, d.shadeHeight, false) });
          mine.frames.sort((a, b) => a.time - b.time);
        }
        await lane();
      };
      await Promise.all(Array.from({ length: film.lanes }, lane));
    } catch (e) {
      if (!stale()) {
        lookedAt = performance.now() + 60000; // (asked again a little later)
        console.warn('[earth] the cloud time-lapse unavailable:', e?.message ?? e);
      }
    } finally {
      filmBusy = false;
      film.stop(); // (made again when there's more)
      if (!gone) sweep();
    }
  };
  /** The time-lapse with what's loaded so far, or null: not enough of it yet. */
  const filmNow = () => {
    const to = Math.max(...worlds.keys());
    const [start, end] = [worlds.get(to - HOUR_MS), worlds.get(to)];
    if (!start || !end) return null;
    const mine = patch && near?.key === `${patch.lat} ${patch.lon} ${to}` && near.frames.length > 1;
    return { from: to - HOUR_MS, to, start, end, frames: mine ? [...near.frames] : [], patch: still.patch };
  };
  /** Its patch at `time`: the nearest in time. */
  const filmPatch = (film, time) => film.frames.reduce((a, b) => (Math.abs(b.time - time) < Math.abs(a.time - time) ? b : a), film.frames[0]) ?? film.patch;
  const stepFilm = (dt) => {
    const now = performance.now();
    if (now - lookedAt > FILM.lookS * 1000) {
      lookedAt = now;
      loadFilm();
    }
    if (!playing) {
      if (!ready || u.cloudFade.value < 1 || !(playing = filmNow())) return;
      entering = true;
      filmClock = 0;
      crossfade(() => show(false, playing.end, filmPatch(playing, playing.to)));
      return;
    }
    if (entering) {
      if (u.cloudFade.value < 1) return;
      entering = false;
    }
    filmClock += dt;
    if (filmClock < FILM.holdS) {
      held = true;
      return;
    }
    const restart = held;
    held = false;
    if (restart) playing = filmNow() ?? playing; // (of what's loaded by now)
    const { from, to } = playing;
    const played = Math.min(1, (filmClock - FILM.holdS) / FILM.playS);
    if (played === 1) {
      filmClock = 0;
      show(false, playing.end, filmPatch(playing, to));
      u.cloudSpan.value.set(0, 1);
      u.cloudFade.value = 1;
      return;
    }
    const time = from + played * (to - from);
    const times = [...new Set([from, ...playing.frames.map((f) => f.time), to])];
    const i = times.findLastIndex((t) => t <= time);
    const [a, b] = [times[i], times[i + 1]];
    show(true, playing.start, filmPatch(playing, a));
    show(false, playing.end, filmPatch(playing, b));
    u.cloudSpan.value.set((a - from) / (to - from), (b - from) / (to - from));
    u.cloudFade.value = (time - a) / (b - a);
    if (restart) sweep();
  };
  // what the time-lapse's frames are at: the world's at `time`; the patch's at each of `times`
  const worldState = (time) => (worlds.has(time) ? 'ready' : filmBusy ? 'loading' : lookedAt > performance.now() ? 'failed' : 'waiting');
  const patchStates = (to, times) => {
    const mine = near?.key === `${patch.lat} ${patch.lon} ${to}` ? near : null;
    return times.map((t) => (mine?.frames.some((f) => f.time === t) ? 'ready' : mine?.loading.has(t) ? 'loading' : mine?.failed.has(t) ? 'failed' : 'waiting'));
  };
  const patchTimes = (to) => Array.from({ length: HOUR_MS / STEP_MS + 1 }, (_, i) => to - i * STEP_MS);
  /** For Performance → Tile Loading: every image there is, or is to be, with what it's at (viewLoad.js ImageLoads): the clouds' now, and the time-lapse's frames. */
  group.userData.loads = () => {
    if (!(modes.layered || modes.surface)) return [];
    if (motion === 'off') return live;
    const to = filmEnd();
    const failed = lookedAt > performance.now(); // (to be asked again a good while later)
    const counted = (state) => (state !== 'waiting' ? state : failed ? 'failed' : 'loading');
    const all = [...live, ...[to, to - HOUR_MS].map((t) => images.at(`world ${t}`, counted(worldState(t))))];
    if (!patch) return all;
    const times = patchTimes(to);
    return [...all, ...patchStates(to, times).map((state, i) => images.at(`${patch.lat} ${patch.lon} ${times[i]}`, counted(state)))];
  };
  /**
   * For Layers → Tile Status: the clouds' images, each { bounds (rad; the world's to 85°, as the ground's tiles go: at the poles it would close up), states (of a time-lapse's frames, the latest
   * first, or of the one that's now: see tileStatus.js addFrames), steps }: the world's, and the patch's as it's fetched, in quarters (an image's four come together).
   */
  group.userData.statusTiles = () => {
    if (!(modes.layered || modes.surface)) return [];
    const filming = motion !== 'off';
    const to = filmEnd();
    const tiles = [{ z: 0, bounds: { north: 1.48, south: -1.48, west: -Math.PI, east: Math.PI }, states: filming ? [to, to - HOUR_MS].map(worldState) : [live[0].state], steps: 48 }];
    const spot = filming ? patch : (asking ?? patch); // (the one on its way, before it's there)
    if (!spot) return tiles;
    const key = `${spot.lat} ${spot.lon}`;
    if (filmed?.key !== key) {
      const [s, w, n, e] = (patchJob(spot.lat, spot.lon, 0, to)?.message.box ?? [0, 0, 0, 0]).map((d) => d * THREE.MathUtils.DEG2RAD);
      const [lat, lon] = [(s + n) / 2, (w + e) / 2];
      filmed = { key, tiles: e > w ? [[lat, n, w, lon], [lat, n, lon, e], [s, lat, w, lon], [s, lat, lon, e]].map(([south, north, west, east]) => ({ z: 0, bounds: { south, north, west, east }, steps: 16 })) : [] };
    }
    const states = filming ? patchStates(to, patchTimes(to)) : [asking ? 'loading' : 'ready'];
    return [...tiles, ...filmed.tiles.map((t) => ({ ...t, states }))];
  };
  /** Layers → Cloud Time-Lapse: a CLOUD_MOTIONS id. */
  group.userData.setMotion = (next) => {
    if (next === motion) return;
    motion = next;
    filmRun++;
    lookedAt = -Infinity;
    if (motion !== 'off') return;
    film.stop();
    if (playing) {
      if (!entering && u.cloudFade.value < 1) {
        // (from whichever's the more there of the two it's between)
        const k = THREE.MathUtils.lerp(u.cloudSpan.value.x, u.cloudSpan.value.y, u.cloudFade.value);
        const [world, patch] = [k < 0.5 ? [u.cloudPrevMap, u.cloudPrevShade] : [u.cloudMap, u.cloudShade], u.cloudFade.value < 0.5];
        const [map, shade] = world.map((x) => x.value);
        if (patch) {
          u.cloudPatchMap.value = u.cloudPrevPatchMap.value;
          u.cloudPatchShade.value = u.cloudPrevPatchShade.value;
          u.cloudPatchBox.value.copy(u.cloudPrevPatchBox.value);
          u.cloudPatchOn.value = u.cloudPrevPatchOn.value;
        }
        u.cloudMap.value = map;
        u.cloudShade.value = shade;
      }
      u.cloudSpan.value.set(0, 1);
      playing = null;
      held = false;
      crossfade(() => show(false, still.world, still.patch));
    }
    worlds.clear();
    near = null;
    sweep();
  };

  group.userData.follow = (v) => {
    const viewerHeight = v.h;
    // (Off, Layered and Surface fading into each other: only once the data's in)
    const now = performance.now();
    const step = ready ? (now - lastFollow) / (SWITCH_S * 1000) : 0;
    const dt = Math.min(0.1, (now - lastFollow) / 1000);
    lastFollow = now;
    for (const [mode, fade] of Object.entries(fades)) {
      fade.p = THREE.MathUtils.clamp(fade.p + (modes[mode] ? step : -step), 0, 1);
      fade.show.value = fade.p * fade.p * (3 - 2 * fade.p);
    }
    showModes();
    if (u.cloudFade.value < 1 && (!playing || entering)) {
      const t = (performance.now() - fadeStart) / (FADE_S * 1000);
      if (t >= 1) endFade();
      else u.cloudFade.value = t * t * (3 - 2 * t); // (eased in and out)
    }
    followPatch(v);
    if (motion !== 'off') stepFilm(dt);
    LAYERS_KM.forEach((km, i) => {
      materials[i].side = viewerHeight > km * 1000 ? THREE.FrontSide : THREE.BackSide;
    });
    const shown = group.visible && ready;
    u.cloudShadowOn.value = shown ? Math.max(fades.layered.show.value, fades.surface.show.value) : 0; // (the ground's shadows: see tileMaterial.js)
    if (!shown) return Infinity;
    // (a layer's gone within NEAR_KM[0] of the eye)
    const layered = fades.layered.p > 0 ? Math.max(NEAR_KM[0] * 1000, Math.min(...LAYERS_KM.map((km) => Math.abs(viewerHeight - km * 1000)))) : Infinity;
    return Math.min(layered, fades.surface.p > 0 ? surface.follow(v) : Infinity);
  };
  /** Both faded out (switched Off): the clouds can go. */
  group.userData.faded = () => !modes.layered && !modes.surface && (!ready || (fades.layered.p === 0 && fades.surface.p === 0));
  /** Which show: { layered, surface } (the data's kept while either does). */
  group.userData.setModes = (next) => {
    modes = { ...next };
    showModes();
  };
  group.userData.dispose = () => {
    gone = true;
    film.stop();
    clearInterval(timer);
    for (const mesh of layers) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    surface.dispose();
    for (const t of owned) t.dispose();
    owned.clear();
    // (the shared uniforms back to no clouds: the ground's shadows gone with them)
    u.cloudMap.value = u.cloudPatchMap.value = u.cloudPrevMap.value = u.cloudPrevPatchMap.value = NO_CLOUDS;
    u.cloudShade.value = u.cloudPatchShade.value = u.cloudPrevShade.value = u.cloudPrevPatchShade.value = NO_SHADE;
    u.cloudPatchOn.value = u.cloudPrevPatchOn.value = 0;
    u.cloudFade.value = 1;
    u.cloudSpan.value.set(0, 1);
    u.cloudShadowOn.value = 0;
    groundTexture?.dispose();
  };
  return group;
}
