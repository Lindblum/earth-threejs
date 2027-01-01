import * as THREE from 'three';
import { ATMOSPHERE_GLSL, atmosphereUniforms } from './atmosphere.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, OVER_BLENDING, earthDepthUniforms } from './earthDepth.js';
import { RADIAL_GLSL, followRadial, radialGrid, radialUniforms } from './radialGrid.js';
import { CLOUD_GLSL, CLOUD_LOOK_GLSL, LAYERS_KM, MAX_TOP_KM, NEAR_KM, SHADOW, WHITE, cloudUniforms } from './cloudShared.js';

// Layers → Clouds (Surface): the clouds as one sheet over their tops, raised to
// each place's height (as osirisai.live draws them), not stacked layers
// (clouds.js). It reads the same data (cloudShared.js's uniforms, loaded by
// clouds.js), so both can show at once.
//
// The sheet's a grid round the point under the viewer (radialGrid.js: RINGS
// rings, SPOKES round), fine near, coarse far. Each
// vertex is raised in the vertex shader to the cloud there: as high as the
// layers look from above (cloudShared.js cloudStack: each layer weighted by
// how much of it shows through those over it), so the two agree; the cloud map read as
// coarse as the grid is there (so far off it doesn't shimmer as the grid
// slides with the viewer). It's as opaque as the layers are together, so
// clear sky is see-through. Lit as the layers' tops are (relief, hollows, visible detail,
// taller cloud's shadows: cloudShared.js), from below dimmed by its depth.
// Drawn from the outside in, so seen from above the near side's drawn over
// the far.

const RINGS = 192;
const SPOKES = 256;
const DIM = { perKm: 0.28, floor: 0.28 };
const AIR_STEPS = 4;

const f = (x) => x.toFixed(3);

const vertexShader = /* glsl */ `
${EARTH_DEPTH_PARS}
${CLOUD_GLSL}
${RADIAL_GLSL}
uniform float worldTexelKm;
varying vec2 vUv;
varying vec3 vEcef;
varying vec3 vWorld;
// a place's cloud, read about as coarse as \`km\` (the grid's spacing there)
vec4 worldAt(sampler2D world, vec2 uv, float km) { return textureLod(world, uv, log2(max(km / worldTexelKm, 1.0))); }
vec2 columnAt(vec4 t, sampler2D fineMap, vec4 box, float on, vec2 uv, float km) {
  vec2 pu;
  float inPatch = cloudInPatch(box, on, uv, pu);
  float fineKm = box.w * 20015.0 / float(textureSize(fineMap, 0).y);
  vec4 fine = textureLod(fineMap, clamp(pu, 0.0, 1.0), log2(max(km / fineKm, 1.0)));
  return mix(t.rg, fine.rg, inPatch * fine.b);
}
void main() {
  // the grid's point (see radialGrid.js), raised to the cloud there
  vec2 uv;
  float spacing = radialPoint(${SPOKES}.0, uv);
  vec4 world = worldAt(cloudMap, uv, spacing);
  vec4 before = worldAt(cloudPrevMap, uv, spacing);
  vec2 c = columnAt(cloudSpan.y < 1.0 ? cloudWorldMix(before, world, cloudSpan.y) : world, cloudPatchMap, cloudPatchBox, cloudPatchOn, uv, spacing);
  if (cloudFade < 1.0) c = cloudBlend(columnAt(cloudSpan.x > 0.0 ? cloudWorldMix(before, world, cloudSpan.x) : before, cloudPrevPatchMap, cloudPrevPatchBox, cloudPrevPatchOn, uv, spacing), c);
  float h = cloudStack(c).y; // (as high as the layers look, seen from above)
  vUv = uv;
  vEcef = radialEcef(uv, h * 1000.0);
  vWorld = (modelMatrix * vec4(vEcef, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vEcef, 1.0);
  ${EARTH_DEPTH}
}
`;

const fragmentShader = /* glsl */ `
uniform float cloudShow; // (0 to 1: fading in or out as Clouds is switched)
varying vec2 vUv;
varying vec3 vEcef;
varying vec3 vWorld;
${ATMOSPHERE_GLSL}
${CLOUD_GLSL}
${CLOUD_LOOK_GLSL}
void main() {
  vec2 t = cloudColumn(vUv);
  float cover = t.x;
  float top = t.y * ${MAX_TOP_KM.toFixed(1)};
  float a = cloudStack(t).x; // (as opaque as the layers together)
  vec3 p = atmoStretch(vEcef);
  float altitude = altitudeKm(p);
  a *= cloudClearance(vUv, vEcef, altitude) * cloudShow;
  vec3 toHere = mat3(ecefFromWorld) * (vWorld - cameraPosition) * (STRETCH / 1000.0);
  float distance = length(toHere);
  a *= smoothstep(${NEAR_KM[0].toFixed(2)}, ${NEAR_KM[1].toFixed(2)}, distance);
  if (a < 0.002) discard;
  vec3 light = sunlightAt(p, 0.02);
  vec3 up = normalize(vEcef);
  // from below, dimmed by the cloud's depth (its top over the ground)
  float fromBelow = smoothstep(-0.05, 0.05, dot(toHere, up) / max(distance, 1e-9));
  float shade = mix(1.0, mix(${f(DIM.floor)}, 1.0, exp(-${f(DIM.perKm)} * cover * top)), fromBelow);
  vec3 sun = lightFrom(up);
  float sinSun = dot(up, sun);
  vec3 toSun = normalize(sun - up * sinSun + 1e-6 * up.yzx);
  shade *= 1.0 - ${SHADOW.strength.toFixed(2)} * cloudShadowed(vUv, up, sinSun, toSun, top) * smoothstep(-0.02, 0.06, sinSun);
  if (fromBelow < 1.0) shade *= mix(cloudTops(vUv, up, sun, sinSun), 1.0, fromBelow);
  vec3 L, T;
  atmosphere(atmoCamera(), toHere / max(distance, 1e-9), distance, ${AIR_STEPS}, L, T);
  gl_FragColor = vec4(atmoOver(${f(WHITE)} * light * cloudTone(shade) * cloudTint(vUv), L, T), a);
  #include <colorspace_fragment>
}
`;

/**
 * The surface (a mesh in ECEF: a child of the clouds' group). `ground`: the
 * world's coarse ground's uniform ({ value: texture }); `localGround`:
 * GroundCapture's uniforms; `width`: the world cloud map's; `show`: its
 * fade's uniform (0 to 1: see clouds.js).
 * follow(viewer) each frame (Globe.update's v: its ecef, h, lon) returns how
 * far off the sheet may be (m).
 */
export function makeSurface(ground, localGround, width, show) {
  const uniforms = {
    ...radialUniforms(),
    worldTexelKm: { value: 40075 / width },
    ground,
    cloudShow: show,
    ...cloudUniforms,
    ...atmosphereUniforms,
    ...localGround,
    ...earthDepthUniforms,
  };
  const material = new THREE.ShaderMaterial({
    name: 'Clouds (Surface)',
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: false, // (drawn with the Earth, before the rest: see earthDepth.js)
    ...OVER_BLENDING,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  });
  const mesh = new THREE.Mesh(radialGrid(RINGS, SPOKES), material);
  mesh.name = 'cloudSurface';
  mesh.frustumCulled = false; // (placed in the shader)
  mesh.renderOrder = EARTH_ORDER.clouds + 9; // (over the layers, with both on)
  mesh.raycast = () => {};

  const follow = (v) => {
    followRadial(uniforms, v, MAX_TOP_KM);
    const highest = LAYERS_KM[LAYERS_KM.length - 1] * 1000;
    return v.h > highest ? Math.max(NEAR_KM[0] * 1000, v.h - highest) : NEAR_KM[0] * 1000;
  };
  const dispose = () => {
    mesh.geometry.dispose();
    material.dispose();
  };
  return { mesh, follow, dispose };
}
