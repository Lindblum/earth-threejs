import * as THREE from 'three';
import { CLOUDS, CLOUD_DETAIL } from './sources.js';
import { geodeticToEcef } from './geo.js';
import { ATMOSPHERE_GLSL, atmosphereUniforms } from './atmosphere.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, OVER_BLENDING, earthDepthUniforms } from './earthDepth.js';

// Map → Clouds: the world's clouds as they are now, at their height.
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

const LAYERS_KM = [1, 2.5, 4, 5.5, 7, 8.5, 10, 11.5];
const SPACING_KM = 1.5;
const MAX_TOP_KM = 15; // (as the worker encodes heights: 0 to 255 for 0 to this)
const SEGMENTS = [256, 128]; // a shell's grid: around, and pole to pole
const BLOCK_DEG = 2.8; // (the patch's clear-ground blocks, as the world's: see tileWorker.js)
const angleDeg = (d) => ((((d + 180) % 360) + 360) % 360) - 180; // (a difference of longitudes, -180 to 180)
const OPACITY = 0.95;
// Shading: seen from below, a layer's dimmed by the cloud above it in its column (light's lost through
// it: Beer–Lambert; from above, clouds are bright whatever their depth, the light scattered back up),
// and from either side shaded where cloud taller than its column's lies toward the Sun (sampled SHADOW_KM above
// its top, out along the Sun's way: towers onto the decks beside them, a dome's far side; not a deck by itself)
const DIM = { perKm: 0.28, floor: 0.28, below: 0.75 }; // (the cloud within `below` km of its top's left bright)
const SHADOW_KM = [1.5, 4];
const SHADOW = { strength: 0.4, farKm: 60 };
const PATCH = { spanDeg: 30, belowM: 4e6, snapDeg: 5, moveDeg: 7.5, edge: 0.08 };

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
const GROUND_MAX_KM = 6; // (as the worker encodes the ground: 0 to 255 for 0 to this)
const COARSE_PEAKS = 1.4; // the coarse map's ground, raised: its peaks are averaged down (the Alps' by 2 km)
const CLEARANCE_KM = { coarse: [0.3, 1.5], local: [0.05, 0.6] }; // a layer fades out as the ground comes within this of it
const NEAR_KM = [0.2, 1.5]; // ...and as the eye does
const AIR_STEPS = 4;

const fragmentShader = /* glsl */ `
uniform sampler2D map;
uniform sampler2D patchMap;
uniform vec4 patchBox; // (its west and north edges, its width and height, in the world map's uvs)
uniform float patchOn;
uniform sampler2D ground;
uniform float layerKm;
uniform sampler2D localGround;
uniform vec3 localCenter;
uniform vec3 localEast;
uniform vec3 localNorth;
uniform float localHalf;
uniform float localOn;
varying vec2 vUv;
varying vec3 vEcef;
varying vec3 vWorld;
${ATMOSPHERE_GLSL}
// a place's cloud: (cover, top / MAX_TOP_KM): the patch round the viewer, where it is and has data, over the world's
vec2 column(vec2 uv) {
  vec4 t = texture2D(map, uv);
  vec2 pu = (uv - patchBox.xy) / patchBox.zw;
  float inPatch = patchOn * smoothstep(0.0, ${PATCH.edge.toFixed(2)}, min(min(pu.x, 1.0 - pu.x), min(pu.y, 1.0 - pu.y)));
  vec4 fine = texture2D(patchMap, clamp(pu, 0.0, 1.0)); // (not in a branch: its mipmap's chosen by the neighbours' uvs)
  return mix(t.rg, fine.rg, inPatch * fine.b);
}
// how much taller cloud shades this column from the Sun (0 to 1): the cloud SHADOW_KM above its top, out toward the Sun
float shadowed(vec3 up, float sinSun, vec3 toSun, float top) {
  vec3 east = normalize(vec3(-up.y, up.x, 0.0));
  vec3 north = cross(up, east);
  float lat = 1.5707963 - vUv.y * 3.14159265;
  float shade = 0.0;
  float rise, away;
  vec2 offset, c;
  ${SHADOW_KM.map((km) => `rise = ${km.toFixed(2)};
  {
    away = min(rise / max(sinSun, 0.05) * sqrt(max(0.0, 1.0 - sinSun * sinSun)), ${SHADOW.farKm.toFixed(1)}); // km along the ground
    offset = vec2(dot(toSun, east) / (6371.0 * max(cos(lat), 0.05) * 6.2831853), -dot(toSun, north) / (6371.0 * 3.14159265)) * away;
    c = column(vUv + offset);
    shade = max(shade, c.x * smoothstep(top + 0.3, top + rise, c.y * ${MAX_TOP_KM.toFixed(1)}));
  }`).join('\n  ')}
  return shade;
}
void main() {
  vec2 t = column(vUv);
  float cover = t.r;
  float top = t.g * ${MAX_TOP_KM.toFixed(1)};
  // this layer shows where the cloud's top reaches it (softly, over a layer's spacing)...
  float here = smoothstep(layerKm - ${SPACING_KM.toFixed(2)}, layerKm, top);
  // ...sharing the column's cover with the layers below it (how many: smoothly, not in steps, so no bands)
  float layers = clamp((top - ${LAYERS_KM[0].toFixed(1)}) / ${SPACING_KM.toFixed(1)} + 1.0, 1.0, ${LAYERS_KM.length}.0);
  float a = (1.0 - pow(1.0 - cover * ${OPACITY}, 1.0 / layers)) * here;
  // ...and not where the ground rises into it (mountains through a cloud deck: no hard cut line): the ground
  // as drawn round the viewer, or the world's coarse map
  vec3 p = atmoStretch(vEcef);
  float altitude = altitudeKm(p);
  float coarse = texture2D(ground, vUv).r * ${(GROUND_MAX_KM * COARSE_PEAKS).toFixed(2)};
  vec2 at = 0.5 + 0.5 * vec2(dot(vEcef - localCenter, localEast), dot(vEcef - localCenter, localNorth)) / localHalf;
  vec4 local = texture2D(localGround, clamp(at, 0.0, 1.0));
  float edge = max(abs(at.x - 0.5), abs(at.y - 0.5));
  float drawn = localOn * smoothstep(0.5, 0.95, local.a) * (1.0 - smoothstep(0.4, 0.49, edge));
  float groundKm = mix(coarse, local.r / max(local.a, 1e-3), drawn);
  a *= smoothstep(groundKm + mix(${CLEARANCE_KM.coarse[0].toFixed(2)}, ${CLEARANCE_KM.local[0].toFixed(2)}, drawn), groundKm + mix(${CLEARANCE_KM.coarse[1].toFixed(2)}, ${CLEARANCE_KM.local[1].toFixed(2)}, drawn), altitude);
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
  vec3 sun = normalize(sunDirection);
  float sinSun = dot(up, sun);
  vec3 toSun = normalize(sun - up * sinSun + 1e-6 * up.yzx);
  shade *= 1.0 - ${SHADOW.strength.toFixed(2)} * shadowed(up, sinSun, toSun, top) * smoothstep(-0.02, 0.06, sinSun);
  light *= shade;
  vec3 L, T;
  atmosphere(atmoCamera(), toHere / max(distance, 1e-9), distance, ${AIR_STEPS}, L, T);
  gl_FragColor = vec4(atmoOver(0.96 * light, L, T), a);
  #include <colorspace_fragment>
}
`;

/** A shell `km` above the ellipsoid, uvs of longitude and latitude. */
function shell(km) {
  const [nu, nv] = SEGMENTS;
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

/**
 * The clouds (ECEF: a child of the globe's root). `width`: the infrared
 * image's (4096, or 2048 on headsets); `analyse(url)`: the tile worker's
 * cloud analysis, resolving { clouds (RGBA bytes), width, height };
 * `localGround`: the ground round the viewer's uniforms (GroundCapture's);
 * `analysePatch(message)`: the tile worker's analysis of the patch round the
 * viewer (see tileWorker.js cloudPatch), resolving { clouds, width, height }.
 * group.userData.follow(viewer) each frame (Globe.update's: its h (m), lat
 * and lon): which sides show, and the patch; it returns how far off the
 * nearest layer that shows is (m; Infinity if none).
 */
export function makeClouds(width, analyse, localGround, analysePatch) {
  const group = new THREE.Group();
  group.name = 'clouds';
  const texture = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const patchUniforms = { patchMap: { value: texture }, patchBox: { value: new THREE.Vector4(0, 0, 1, 1) }, patchOn: { value: 0 } };
  const materials = LAYERS_KM.map((km, i) => {
    const material = new THREE.ShaderMaterial({
      name: 'Clouds',
      vertexShader,
      fragmentShader,
      uniforms: { map: { value: texture }, ground: { value: texture }, layerKm: { value: km }, ...patchUniforms, ...atmosphereUniforms, ...localGround, ...earthDepthUniforms },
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
  let current = null;
  let groundTexture = null;
  let gone = false;
  const load = () =>
    analyse(`${CLOUDS.url(width)}&_=${Math.floor(Date.now() / 1000 / CLOUDS.refreshS)}`).then(
      ({ clouds, width: w, height: h, ground, groundWidth }) => {
        if (gone) return;
        if (!groundTexture) {
          groundTexture = new THREE.DataTexture(ground, groundWidth, groundWidth / 2, THREE.RedFormat);
          groundTexture.magFilter = groundTexture.minFilter = THREE.LinearFilter;
          groundTexture.needsUpdate = true;
          for (const m of materials) m.uniforms.ground.value = groundTexture;
        }
        const next = new THREE.DataTexture(clouds, w, h);
        next.magFilter = THREE.LinearFilter;
        next.minFilter = THREE.LinearMipmapLinearFilter;
        next.generateMipmaps = true;
        next.wrapS = THREE.RepeatWrapping;
        next.needsUpdate = true;
        for (const m of materials) m.uniforms.map.value = next;
        current?.dispose();
        current = next;
        for (const mesh of group.children) mesh.visible = true;
      },
      (e) => console.warn('[earth] clouds unavailable:', e?.message ?? e),
    );
  load();
  const timer = setInterval(load, CLOUDS.refreshS * 1000);

  // the patch round the viewer: { lat, lon (its middle, degrees), at (ms), texture }, and the one being made
  let patch = null;
  let asking = null;
  let failedAt = -Infinity;
  const patchSize = width / 2; // (2048 px, or 1024 on headsets)
  const askPatch = (lat, lon) => {
    const snap = PATCH.snapDeg;
    const latC = THREE.MathUtils.clamp(Math.round(lat / snap) * snap, -75, 75);
    const lonC = Math.round(lon / snap) * snap;
    const source = CLOUD_DETAIL.sources.reduce((a, b) => (Math.abs(angleDeg(b.lon - lonC)) < Math.abs(angleDeg(a.lon - lonC)) ? b : a));
    // its edges: square on the ground (wider in longitude away from the equator), kept within the world (no wrap) and what the source covers
    const halfLat = PATCH.spanDeg / 2;
    const halfLon = Math.min(60, halfLat / Math.cos(latC * (Math.PI / 180)));
    const lonMid = THREE.MathUtils.clamp(lonC, -180 + halfLon, 180 - halfLon);
    const [s0, w0, n0, e0] = source.bounds ?? [-90, -180, 90, 180];
    const box = [Math.max(s0, latC - halfLat), Math.max(w0, lonMid - halfLon), Math.min(n0, latC + halfLat), Math.min(e0, lonMid + halfLon)];
    if (box[2] - box[0] < 5 || box[3] - box[1] < 5) return;
    const at = Date.now();
    asking = { lat: latC, lon: lonC };
    // (in quarters, asked at once: a whole one's slow to make, on some servers)
    const half = patchSize / 2;
    const midLat = (box[0] + box[2]) / 2;
    const midLon = (box[1] + box[3]) / 2;
    const parts = [0, 1, 2, 3].map((q) => {
      const x = q & 1;
      const y = q >> 1;
      const bbox = [y ? box[0] : midLat, x ? midLon : box[1], y ? midLat : box[2], x ? box[3] : midLon];
      // (each piece's address, and others to fall back on if it comes back empty: older images, or asked again)
      const urls = source.timed
        ? [50, 70, 90].map((minutes) => source.url(bbox, half, half, new Date(Math.floor((at - minutes * 60000) / 600000) * 600000).toISOString().replace('.000', '')))
        : [0, 1, 2].map((retry) => `${source.url(bbox, half, half)}&_=${Math.floor(at / 1000 / CLOUD_DETAIL.refreshS)}${retry ? `&retry=${retry}` : ''}`);
      return { urls, x: x * half, y: y * half, w: half, h: half };
    });
    const degPerPxX = (box[3] - box[1]) / patchSize;
    const degPerPxY = (box[2] - box[0]) / patchSize;
    analysePatch({ parts, width: patchSize, height: patchSize, colormap: source.colormap, grey: source.grey, blockX: Math.round(BLOCK_DEG / degPerPxX), blockY: Math.round(BLOCK_DEG / degPerPxY) }).then(
      ({ clouds, width: w, height: h }) => {
        asking = null;
        if (gone) return;
        const next = new THREE.DataTexture(clouds, w, h);
        next.magFilter = THREE.LinearFilter;
        next.minFilter = THREE.LinearMipmapLinearFilter;
        next.generateMipmaps = true;
        next.needsUpdate = true;
        patch?.texture.dispose();
        patch = { lat: latC, lon: lonC, at, texture: next };
        patchUniforms.patchMap.value = next;
        patchUniforms.patchBox.value.set((box[1] + 180) / 360, (90 - box[2]) / 180, (box[3] - box[1]) / 360, (box[2] - box[0]) / 180);
        patchUniforms.patchOn.value = 1;
      },
      (e) => {
        asking = null;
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

  group.userData.follow = (v) => {
    const viewerHeight = v.h;
    followPatch(v);
    LAYERS_KM.forEach((km, i) => {
      materials[i].side = viewerHeight > km * 1000 ? THREE.FrontSide : THREE.BackSide;
    });
    if (!group.visible || !group.children[0].visible) return Infinity;
    // (a layer's gone within NEAR_KM[0] of the eye)
    return Math.max(NEAR_KM[0] * 1000, Math.min(...LAYERS_KM.map((km) => Math.abs(viewerHeight - km * 1000))));
  };
  group.userData.dispose = () => {
    gone = true;
    clearInterval(timer);
    for (const mesh of group.children) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    current?.dispose();
    patch?.texture.dispose();
    groundTexture?.dispose();
    texture.dispose();
  };
  return group;
}
