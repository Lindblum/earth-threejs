import * as THREE from 'three';
import { ATMOSPHERE_GLSL, atmosphereUniforms } from './atmosphere.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, earthDepthUniforms } from './earthDepth.js';
import { CLOUD_GLSL, MAX_TOP_KM, cloudUniforms } from './cloudShared.js';
import { WIND_GLSL, WIND_NIGHT, windUniforms } from './windShared.js';

// A tile's look: its image, lit by the Sun and seen through the air (see atmosphere.js), and while it's newly
// shown, faded in from what it replaced: the part of a coarser tile over it
// (it split out of that tile), or its four children (they joined back into
// it). Both the image and the ground's shape fade: each vertex starts at the
// height the old ground had there (`heightDelta` above its own, along the
// up there) and eases to its own. So the ground sharpens or softens over a
// moment instead of all at once.
//
// Each image is looked up through a 3 × 3 uv transform: a tile's own (for
// one showing part of a coarser image) and, for what it fades from, this
// tile's uvs carried into that tile's image (`fromTransform`).

// Lit by the Sun and seen through the air: see atmosphere.js (worked out at
// each vertex: the light, the air's haze between the eye and the ground).
//
// Night Lights (Layers → Night Lights): `lights`, the night-lights image over this
// tile (NASA's Black Marble; `lightsTransform` its part of it), glowing where
// the Sun has set (`vNight`, from a little after sunset), unlit by it, and seen
// through the air as the ground is. `lightsOn`: 0 (none yet, or off) to 1.
//
// Layers → Clouds: the clouds' shadows (CLOUD_SHADOW), where cloud lies between
// here and the Sun: the clouds' map (see cloudShared.js) looked up out toward
// the Sun, as far as a cloud halfway up to its top would hang (asked twice: at
// a guess, then at the height found there); not on ground above the cloud.
// Only the Sun's light is taken; the sky's stays.

export const FADE_S = 0.35; // how long a tile takes to fade in
const CLOUD_SHADOW = { strength: 0.45, farKm: 80 };
// Layers → Wind: the 10 m wind's waves on the ground (see windShared.js), at most this opaque
const GROUND_WIND = 0.55;

const vertexShader = /* glsl */ `
${ATMOSPHERE_GLSL}
attribute float heightDelta; // the old ground's height here, above this tile's (0 where absent)
${EARTH_DEPTH_PARS}
uniform vec3 tileCenter; // the tile's centre (ECEF): the up at a vertex is roughly away from the Earth's centre
uniform float fade;
varying vec2 vUv;
varying vec3 vLight;
varying vec3 vInscatter;
varying vec3 vTransmit;
varying float vNight;
varying vec3 vEcef;
void main() {
  vUv = uv;
  vec3 up = normalize(tileCenter + position);
  vec3 p = position + up * heightDelta * (1.0 - fade);
  vEcef = tileCenter + p;
  vec3 stretched = atmoStretch(vEcef);
  vLight = sunlightAt(stretched, 0.0);
  vNight = 1.0 - smoothstep(-0.1, 0.0, dot(normalize(stretched), atmoLight(stretched))); // (on as the Sun goes 0 to 6 degrees below the horizon)
  // the air between the eye and here
  vec3 toHere = mat3(ecefFromWorld) * ((modelMatrix * vec4(p, 1.0)).xyz - cameraPosition) * (STRETCH / 1000.0);
  float distance = length(toHere);
  atmosphere(atmoCamera(), toHere / max(distance, 1e-9), distance, 6, vInscatter, vTransmit);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  ${EARTH_DEPTH}
}
`;

const fragmentShader = /* glsl */ `
${ATMOSPHERE_GLSL}
uniform sampler2D map;
uniform mat3 mapTransform;
uniform float fade; // 0: all what it replaced; 1: all its own
varying vec3 vLight;
varying vec3 vInscatter;
varying vec3 vTransmit;
varying float vNight;
uniform sampler2D lights;
uniform mat3 lightsTransform;
uniform float lightsOn;
const float LIGHTS_GAIN = 0.85; // (more and the cities wash out white close up)
uniform int fromCount; // 1: a coarser tile's image; 4: its children's, by quadrant
uniform sampler2D from0;
uniform sampler2D from1;
uniform sampler2D from2;
uniform sampler2D from3;
uniform mat3 fromTransform0;
uniform mat3 fromTransform1;
uniform mat3 fromTransform2;
uniform mat3 fromTransform3;
varying vec2 vUv;
varying vec3 vEcef;
${CLOUD_GLSL}
${WIND_GLSL}

// the uvs of a point, u kept near this pixel's (set in main: whichever way of counting it is smooth across
// this pixel's neighbours), so a mipmapped lookup doesn't see the date line as a jump (a line along it)
float hereU;
vec2 cloudUvHere(vec3 p) {
  vec2 uv = cloudUv(p);
  uv.x = hereU + fract(uv.x - hereU + 0.5) - 0.5;
  return uv;
}

// how much the clouds shade the ground here from the Sun (0 to 1)
float cloudShadow() {
  vec3 up = normalize(vEcef);
  vec3 sun = lightFrom(up);
  float sinSun = dot(up, sun);
  if (cloudShadowOn <= 0.0 || sinSun < 0.01) return 0.0;
  vec3 toSun = normalize(sun - up * sinSun + 1e-6 * up.yzx);
  float along = sqrt(max(0.0, 1.0 - sinSun * sinSun)) / sinSun; // (km toward the Sun, for each km up)
  vec2 c = cloudColumn(cloudUvHere(vEcef + toSun * min(3.0 * along, ${CLOUD_SHADOW.farKm.toFixed(1)}) * 1000.0));
  float midKm = c.x > 0.02 ? max(0.5, 0.6 * c.y * ${MAX_TOP_KM.toFixed(1)}) : 3.0;
  c = cloudColumn(cloudUvHere(vEcef + toSun * min(midKm * along, ${CLOUD_SHADOW.farKm.toFixed(1)}) * 1000.0));
  // (not on ground as high as the cloud's top: a peak above a deck)
  float lat = atan(vEcef.z, length(vEcef.xy) * (1.0 - 0.00669438));
  float groundKm = length(vEcef) / 1000.0 - 6378.137 * (1.0 - 0.0033528 * sin(lat) * sin(lat));
  return cloudShadowOn * c.x * smoothstep(groundKm, groundKm + 0.5, c.y * ${MAX_TOP_KM.toFixed(1)}) * smoothstep(0.01, 0.08, sinSun);
}

vec3 lookUp(sampler2D image, mat3 transform) {
  return texture2D(image, (transform * vec3(vUv, 1.0)).xy).rgb;
}

void main() {
  float u1 = cloudUv(vEcef).x;
  float u2 = fract(u1 + 0.5) - 0.5;
  hereU = fwidth(u2) < fwidth(u1) ? u2 : u1;
  vec3 color = lookUp(map, mapTransform);
  if (fade < 1.0) {
    vec3 before;
    if (fromCount == 1) before = lookUp(from0, fromTransform0);
    else {
      // (children: x across, then y down)
      bool east = vUv.x >= 0.5;
      bool south = vUv.y >= 0.5;
      if (!east && !south) before = lookUp(from0, fromTransform0);
      else if (east && !south) before = lookUp(from1, fromTransform1);
      else if (!east) before = lookUp(from2, fromTransform2);
      else before = lookUp(from3, fromTransform3);
    }
    color = mix(before, color, fade);
  }
  vec3 lit = color * vLight * (1.0 - ${CLOUD_SHADOW.strength.toFixed(2)} * cloudShadow());
  if (lightsOn > 0.0 && vNight > 0.0) lit += texture2D(lights, (lightsTransform * vec3(vUv, 1.0)).xy).rgb * (LIGHTS_GAIN * lightsOn * vNight);
  if (windGroundOn > 0.0) {
    vec4 wind = windLook(cloudUvHere(vEcef), 0.0, vEcef, windStreakAt(vEcef));
    lit = mix(lit, wind.rgb * max(vLight, vec3(${WIND_NIGHT.toFixed(2)})), wind.a * windGroundOn * ${GROUND_WIND.toFixed(2)});
  }
  gl_FragColor = vec4(atmoOver(lit, vInscatter, vTransmit), 1.0);
  #include <colorspace_fragment>
}
`;

/** No night lights (a black texel): a tile's until its own load. */
const NO_LIGHTS = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
NO_LIGHTS.needsUpdate = true;

/** `material` showing night-lights texture `texture` (null: none), the image at zoom `lz` over tile (z, x, y): just its part of it. */
export function setLights(material, texture, lz, z, x, y) {
  const u = material.uniforms;
  u.lights.value = texture ?? NO_LIGHTS;
  u.lightsOn.value = texture ? 1 : 0;
  const sub = 2 ** (z - lz);
  u.lightsTransform.value.setUvTransform((x % sub) / sub, (y % sub) / sub, 1 / sub, 1 / sub, 0, 0, 0);
}

/** A tile's material, showing `map` (a Texture, its offset / repeat its part of the image); `center`: the tile's centre (ECEF). */
export function tileMaterial(map, center) {
  map.updateMatrix();
  const uniforms = {
    map: { value: map },
    mapTransform: { value: map.matrix.clone() },
    tileCenter: { value: center.clone() },
    fade: { value: 1 },
    fromCount: { value: 1 },
    lights: { value: NO_LIGHTS },
    lightsTransform: { value: new THREE.Matrix3() },
    lightsOn: { value: 0 },
    ...atmosphereUniforms, // (shared: one value for every tile)
    ...earthDepthUniforms,
    ...cloudUniforms, // (shared: the clouds' shadows)
    ...windUniforms, // (shared: the 10 m wind)
  };
  for (let i = 0; i < 4; i++) {
    uniforms[`from${i}`] = { value: map };
    uniforms[`fromTransform${i}`] = { value: new THREE.Matrix3() };
  }
  return new THREE.ShaderMaterial({ name: 'TileMaterial', vertexShader, fragmentShader, uniforms });
}

/**
 * Starts `material` fading in from `sources`: [{ texture, transform }]
 * (one, or four children in x-then-y order), `transform` taking this tile's
 * uvs into that source tile's (its image's own offset / repeat is added here).
 */
export function fadeFrom(material, sources) {
  const u = material.uniforms;
  u.fromCount.value = sources.length;
  sources.forEach(({ texture, transform }, i) => {
    texture.updateMatrix();
    u[`from${i}`].value = texture;
    u[`fromTransform${i}`].value.multiplyMatrices(texture.matrix, transform);
  });
  u.fade.value = 0;
}

/** Done fading: only its own image (the others let go). */
export function endFade(material) {
  const u = material.uniforms;
  u.fade.value = 1;
  for (let i = 0; i < 4; i++) u[`from${i}`].value = u.map.value;
}
