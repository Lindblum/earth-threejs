import * as THREE from 'three';
import { TEMPERATURE_GLSL, temperatureSaturation } from './temperature.js';

// The clouds' data as the shaders see it, shared by the cloud layers (see
// clouds.js) and the ground beneath them (their shadows: see tileMaterial.js).
//
// Two sets: the data now, and (while new data crossfades in: `cloudFade` 0 to
// 1) the data before it. Each set is the world's map and, round the viewer,
// a finer patch over it (`…PatchBox`: its west and north edges, its width and
// height, in the world map's uvs; `…PatchOn`: 0 or 1), each with its
// shading (see tileWorker.js cloudShading). A cloud map's texel: R cover, G
// top / MAX_TOP_KM, B 255 where there's data, A how warm it looks from above (TOP_K); uvs: longitude and latitude
// (u east from -180 degrees, v south from the north pole).

export const MAX_TOP_KM = 15; // (as the worker encodes heights: 0 to 255 for 0 to this)
export const TOP_K = [180, 320]; // (as the worker encodes the tops' temperatures, K)
export const PATCH_EDGE = 0.08; // the patch fades into the world's map over this much of its width at its edges
export const SLOPE_ENC = 4; // (as the worker encodes the tops' slopes)
// the layers (clouds.js): their heights, and how far apart; a full column's opacity, all its layers together
export const LAYERS_KM = [1, 2.5, 4, 5.5, 7, 8.5, 10, 11.5];
export const SPACING_KM = 1.5;
export const OPACITY = 0.95;

const texel = (bytes) => {
  const t = new THREE.DataTexture(new Uint8Array(bytes), 1, 1);
  t.needsUpdate = true;
  return t;
};
/** No clouds (a clear texel). */
export const NO_CLOUDS = texel([0, 0, 0, 0]);
/** No shading: flat, in no hollow, no visible light. */
export const NO_SHADE = texel([128, 128, 0, 0]);

export const cloudUniforms = {
  cloudMap: { value: NO_CLOUDS },
  cloudShade: { value: NO_SHADE },
  cloudPatchMap: { value: NO_CLOUDS },
  cloudPatchShade: { value: NO_SHADE },
  cloudPatchBox: { value: new THREE.Vector4(0, 0, 1, 1) },
  cloudPatchOn: { value: 0 },
  cloudPrevMap: { value: NO_CLOUDS },
  cloudPrevShade: { value: NO_SHADE },
  cloudPrevPatchMap: { value: NO_CLOUDS },
  cloudPrevPatchShade: { value: NO_SHADE },
  cloudPrevPatchBox: { value: new THREE.Vector4(0, 0, 1, 1) },
  cloudPrevPatchOn: { value: 0 },
  cloudFade: { value: 1 },
  cloudSpan: { value: new THREE.Vector2(0, 1) }, // (a time-lapse: the world's map before, and now, each this far from the one map to the other)
  cloudShadowOn: { value: 0 }, // the ground shaded by them, 0 to 1 (0: none: clouds off, or no data yet; between: fading in or out)
  temperatureSaturation, // (Layers → Temperature Saturation)
};

/**
 * - cloudColumn(uv): a place's cloud, (cover, top / MAX_TOP_KM), the fading sets blended
 * - cloudColumnNow(uv), cloudColumnWas(uv): the set now, the one before
 * - cloudBlend(was, now): the two as one column (cover mixed, top weighted by each one's cover)
 * - cloudShadeAt(uv): the shading (slopes, hollow, visible detail: RGBA as the worker's), the fading sets blended
 * - cloudWarmth(uv): the temperature (°C) of what's seen from above there, the fading sets blended
 * - cloudTint(uv): the colour to multiply the cloud's by, for that (white with no Temperature Saturation)
 * - cloudUv(ecef): the uvs of a point (ECEF, m)
 * - cloudLayerAlpha(column, km): how much of a column's cloud the layer at km shows
 * - cloudStack(column): the layers together as seen from above: (opacity, the height (km) their colour
 *   comes from, each layer weighted by how much of it shows through those over it): so the surface
 *   (cloudSurface.js) shows as opaque, and as high, as the layers do
 */
export const CLOUD_GLSL = /* glsl */ `
${TEMPERATURE_GLSL}
uniform sampler2D cloudMap;
uniform sampler2D cloudShade;
uniform sampler2D cloudPatchMap;
uniform sampler2D cloudPatchShade;
uniform vec4 cloudPatchBox;
uniform float cloudPatchOn;
uniform sampler2D cloudPrevMap;
uniform sampler2D cloudPrevShade;
uniform sampler2D cloudPrevPatchMap;
uniform sampler2D cloudPrevPatchShade;
uniform vec4 cloudPrevPatchBox;
uniform float cloudPrevPatchOn;
uniform float cloudFade;
uniform vec2 cloudSpan;
uniform float cloudShadowOn;
// how much of the patch shows at uv (0 to 1), and where in it
float cloudInPatch(vec4 box, float on, vec2 uv, out vec2 pu) {
  // (u counted from the patch's middle, round the world: it may cross the date line, and so may uv)
  float du = fract(uv.x - box.x - 0.5 * box.z + 0.5) - 0.5;
  pu = vec2(du / box.z + 0.5, (uv.y - box.y) / box.w);
  return on * smoothstep(0.0, ${PATCH_EDGE.toFixed(2)}, min(min(pu.x, 1.0 - pu.x), min(pu.y, 1.0 - pu.y)));
}
// the world's map, now and before (a uniform's branches: the same way for every pixel)
vec4 cloudWorldMix(vec4 a, vec4 b, float k) {
  vec4 t = mix(a, b, k);
  t.g = t.r > 1e-4 ? mix(a.r * a.g, b.r * b.g, k) / t.r : max(a.g, b.g); // (the top weighted by each one's cover)
  return t;
}
vec4 cloudWorldNow(vec2 uv) {
  vec4 t = texture2D(cloudMap, uv);
  return cloudSpan.y < 1.0 ? cloudWorldMix(texture2D(cloudPrevMap, uv), t, cloudSpan.y) : t;
}
vec4 cloudWorldWas(vec2 uv) {
  vec4 t = texture2D(cloudPrevMap, uv);
  return cloudSpan.x > 0.0 ? cloudWorldMix(t, texture2D(cloudMap, uv), cloudSpan.x) : t;
}
// the patch over the world's map, where it is and has data
vec2 cloudColumnOf(vec4 t, sampler2D fineMap, vec4 box, float on, vec2 uv) {
  vec2 pu;
  float inPatch = cloudInPatch(box, on, uv, pu);
  vec4 fine = texture2D(fineMap, clamp(pu, 0.0, 1.0)); // (not in a branch: its mipmap's chosen by the neighbours' uvs)
  return mix(t.rg, fine.rg, inPatch * fine.b);
}
vec2 cloudColumnNow(vec2 uv) { return cloudColumnOf(cloudWorldNow(uv), cloudPatchMap, cloudPatchBox, cloudPatchOn, uv); }
vec2 cloudColumnWas(vec2 uv) { return cloudColumnOf(cloudWorldWas(uv), cloudPrevPatchMap, cloudPrevPatchBox, cloudPrevPatchOn, uv); }
vec2 cloudBlend(vec2 was, vec2 now) {
  float cover = mix(was.x, now.x, cloudFade);
  float top = mix(was.x * was.y, now.x * now.y, cloudFade) / max(cover, 1e-4);
  return vec2(cover, cover > 1e-4 ? top : max(was.y, now.y));
}
vec2 cloudColumn(vec2 uv) {
  vec2 now = cloudColumnNow(uv);
  if (cloudFade >= 1.0) return now; // (a uniform: the same way for every pixel)
  return cloudBlend(cloudColumnWas(uv), now);
}
// the shading: the patch's over the world's, its visible detail only where it has some (A > 0)
vec4 cloudShadeOf(vec4 s, sampler2D fineMap, sampler2D fineShade, vec4 box, float on, vec2 uv) {
  vec2 pu;
  float inPatch = cloudInPatch(box, on, uv, pu);
  vec2 at = clamp(pu, 0.0, 1.0);
  float k = inPatch * texture2D(fineMap, at).b;
  vec4 fine = texture2D(fineShade, at);
  vec4 r = vec4(mix(s.xyz, fine.xyz, k), mix(s.w, fine.w, k * step(0.5 / 255.0, fine.w)));
  return r;
}
vec4 cloudShadeAt(vec2 uv) {
  vec4 worldNow = texture2D(cloudShade, uv);
  if (cloudSpan.y < 1.0) worldNow = mix(texture2D(cloudPrevShade, uv), worldNow, cloudSpan.y);
  vec4 now = cloudShadeOf(worldNow, cloudPatchMap, cloudPatchShade, cloudPatchBox, cloudPatchOn, uv);
  if (cloudFade >= 1.0) return now;
  vec4 worldWas = texture2D(cloudPrevShade, uv);
  if (cloudSpan.x > 0.0) worldWas = mix(worldWas, texture2D(cloudShade, uv), cloudSpan.x);
  return mix(cloudShadeOf(worldWas, cloudPrevPatchMap, cloudPrevPatchShade, cloudPrevPatchBox, cloudPrevPatchOn, uv), now, cloudFade);
}
float cloudWarmthOf(float t, sampler2D fineMap, vec4 box, float on, vec2 uv) {
  vec2 pu;
  float inPatch = cloudInPatch(box, on, uv, pu);
  vec4 fine = texture2D(fineMap, clamp(pu, 0.0, 1.0));
  return mix(t, fine.a, inPatch * fine.b);
}
float cloudWarmth(vec2 uv) {
  float t = cloudWarmthOf(cloudWorldNow(uv).a, cloudPatchMap, cloudPatchBox, cloudPatchOn, uv);
  if (cloudFade < 1.0) {
    float was = cloudWarmthOf(cloudWorldWas(uv).a, cloudPrevPatchMap, cloudPrevPatchBox, cloudPrevPatchOn, uv);
    t = was > 0.0 ? mix(was, t, cloudFade) : t; // (0: there was no map)
  }
  return ${TOP_K[0].toFixed(1)} + ${(TOP_K[1] - TOP_K[0]).toFixed(1)} * t - 273.15;
}
vec3 cloudTint(vec2 uv) {
  if (temperatureSaturation <= 0.0) return vec3(1.0); // (a uniform: the same way for every pixel)
  vec3 c = temperatureColor(cloudWarmth(uv));
  return mix(vec3(1.0), c / max(c.r, max(c.g, c.b)), temperatureSaturation);
}
float cloudLayerAlpha(vec2 t, float km) {
  float top = t.y * ${MAX_TOP_KM.toFixed(1)};
  // a layer shows where the cloud's top reaches it (softly, over a layer's spacing)...
  float here = smoothstep(km - ${SPACING_KM.toFixed(2)}, km, top);
  // ...sharing the column's cover with the layers below it (how many: smoothly, not in steps, so no bands)
  float layers = clamp((top - ${LAYERS_KM[0].toFixed(1)}) / ${SPACING_KM.toFixed(1)} + 1.0, 1.0, ${LAYERS_KM.length}.0);
  return (1.0 - pow(1.0 - t.x * ${OPACITY.toFixed(2)}, 1.0 / layers)) * here;
}
vec2 cloudStack(vec2 t) {
  vec2 thin = vec2(max(t.x, 0.02), t.y); // (the height: as the thinnest cloud's, where there's none)
  float clear = 1.0;
  float through = 1.0;
  float km = 0.0;
  float weight = 0.0;
  float a, w;
  ${[...LAYERS_KM].reverse().map((km) => `clear *= 1.0 - cloudLayerAlpha(t, ${km.toFixed(1)});
  a = cloudLayerAlpha(thin, ${km.toFixed(1)});
  w = a * through;
  km += w * ${km.toFixed(1)};
  weight += w;
  through *= 1.0 - a;`).join('\n  ')}
  return vec2(1.0 - clear, weight > 1e-6 ? km / weight : ${LAYERS_KM[0].toFixed(1)});
}
vec2 cloudUv(vec3 p) {
  float lon = atan(p.y, p.x);
  float lat = atan(p.z, length(p.xy) * (1.0 - 0.00669438)); // (geodetic, near the ground)
  return vec2((lon + 3.14159265) / 6.2831853, (1.5707963 - lat) / 3.14159265);
}
`;

// ---- How the clouds look: shared by the layers (clouds.js) and the surface (cloudSurface.js) ----

// Shaded where cloud taller than its column's lies toward the Sun (sampled SHADOW_KM above its top, out
// along the Sun's way: towers onto the decks beside them, a dome's far side; not a deck by itself)
export const SHADOW_KM = [1.5, 4];
export const SHADOW = { strength: 0.4, farKm: 60 };
// Seen from above, the tops in relief (the worker's shading: see tileWorker.js cloudShading): lit by the
// Sun as slopes, steepened RELIEF.steep times, brighter facing it, darker turned away, against a
// flat top's light (so a low Sun brings them out, a high one barely); darker in hollows; and by day,
// the visible light's fine detail
export const RELIEF = { steep: 3, gain: 1.6, min: 0.35, max: 1.15, hollow: 0.5, detail: 1 };
// the shaded parts toward slate blue-grey, not grey: a flat white goes no darker than this
export const SLATE = [0.3, 0.34, 0.43];
export const WHITE = 0.93;
export const GROUND_MAX_KM = 6; // (as the worker encodes the ground: 0 to 255 for 0 to this)
const COARSE_PEAKS = 1.4; // the coarse map's ground, raised: its peaks are averaged down (the Alps' by 2 km)
const CLEARANCE_KM = { coarse: [0.3, 1.5], local: [0.05, 0.6] }; // cloud fades out as the ground comes within this of it
export const NEAR_KM = [0.2, 1.5]; // ...and as the eye does

const f = (x) => x.toFixed(3);

/**
 * Needs ATMOSPHERE_GLSL and CLOUD_GLSL before it, and the uniforms `ground`
 * (the world's coarse ground: the clouds' analysis's) and GroundCapture's.
 * - cloudShadowed(uv, up, sinSun, toSun, top): how much taller cloud toward the Sun shades a column (0 to 1)
 * - cloudTops(uv, up, sun, sinSun): the tops' relief, a factor for the light
 * - cloudClearance(uv, ecef, altitude): 0 where the ground comes up to this height, 1 clear of it
 * - cloudTone(shade): the colour for a shading factor (toward slate, not grey)
 */
export const CLOUD_LOOK_GLSL = /* glsl */ `
uniform sampler2D ground;
uniform sampler2D localGround;
uniform vec3 localCenter;
uniform vec3 localEast;
uniform vec3 localNorth;
uniform float localHalf;
uniform float localOn;
float cloudShadowed(vec2 uv, vec3 up, float sinSun, vec3 toSun, float top) {
  vec3 east = normalize(vec3(-up.y, up.x, 0.0));
  vec3 north = cross(up, east);
  float lat = 1.5707963 - uv.y * 3.14159265;
  float shade = 0.0;
  float rise, away;
  vec2 offset, c;
  ${SHADOW_KM.map((km) => `rise = ${km.toFixed(2)};
  {
    away = min(rise / max(sinSun, 0.05) * sqrt(max(0.0, 1.0 - sinSun * sinSun)), ${SHADOW.farKm.toFixed(1)}); // km along the ground
    offset = vec2(dot(toSun, east) / (6371.0 * max(cos(lat), 0.05) * 6.2831853), -dot(toSun, north) / (6371.0 * 3.14159265)) * away;
    c = cloudColumn(uv + offset);
    shade = max(shade, c.x * smoothstep(top + 0.3, top + rise, c.y * ${MAX_TOP_KM.toFixed(1)}));
  }`).join('\n  ')}
  return shade;
}
float cloudTops(vec2 uv, vec3 up, vec3 sun, float sinSun) {
  vec4 s = cloudShadeAt(uv);
  vec2 slope = (s.xy * 255.0 - 128.0) / (127.0 * ${f(SLOPE_ENC)}); // (east, north: km up per km along)
  vec3 east = normalize(vec3(-up.y, up.x, 0.0));
  vec3 north = cross(up, east);
  vec3 n = normalize(up - ${f(RELIEF.steep)} * (slope.x * east + slope.y * north));
  float lit = clamp(1.0 + ${f(RELIEF.gain)} * (dot(n, sun) - sinSun), ${f(RELIEF.min)}, ${f(RELIEF.max)});
  float hollow = 1.0 - ${f(RELIEF.hollow)} * s.z;
  float detail = s.w > 0.5 / 255.0 ? (s.w * 255.0 - 128.0) / 127.0 : 0.0;
  return lit * hollow * (1.0 + ${f(RELIEF.detail)} * detail);
}
float cloudClearance(vec2 uv, vec3 ecef, float altitude) {
  // the ground as drawn round the viewer, or the world's coarse map (mountains through a cloud deck: no hard cut line)
  float coarse = texture2D(ground, uv).r * ${(GROUND_MAX_KM * COARSE_PEAKS).toFixed(2)};
  vec2 at = 0.5 + 0.5 * vec2(dot(ecef - localCenter, localEast), dot(ecef - localCenter, localNorth)) / localHalf;
  vec4 local = texture2D(localGround, clamp(at, 0.0, 1.0));
  float edge = max(abs(at.x - 0.5), abs(at.y - 0.5));
  float drawn = localOn * smoothstep(0.5, 0.95, local.a) * (1.0 - smoothstep(0.4, 0.49, edge));
  float groundKm = mix(coarse, local.r / max(local.a, 1e-3), drawn);
  return smoothstep(groundKm + mix(${CLEARANCE_KM.coarse[0].toFixed(2)}, ${CLEARANCE_KM.local[0].toFixed(2)}, drawn), groundKm + mix(${CLEARANCE_KM.coarse[1].toFixed(2)}, ${CLEARANCE_KM.local[1].toFixed(2)}, drawn), altitude);
}
vec3 cloudTone(float shade) {
  return mix(vec3(${SLATE.map(f).join(', ')}), vec3(1.0), clamp(shade, 0.0, 1.0)) * max(shade, 1.0);
}
`;
