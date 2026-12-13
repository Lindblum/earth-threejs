import * as THREE from 'three';

// The clouds' data as the shaders see it, shared by the cloud layers (see
// clouds.js) and the ground beneath them (their shadows: see tileMaterial.js).
//
// Two sets: the data now, and (while new data crossfades in: `cloudFade` 0 to
// 1) the data before it. Each set is the world's map and, round the viewer,
// a finer patch over it (`…PatchBox`: its west and north edges, its width and
// height, in the world map's uvs; `…PatchOn`: 0 or 1), each with its
// shading (see tileWorker.js cloudShading). A cloud map's texel: R cover, G
// top / MAX_TOP_KM, B 255 where there's data; uvs: longitude and latitude
// (u east from -180 degrees, v south from the north pole).

export const MAX_TOP_KM = 15; // (as the worker encodes heights: 0 to 255 for 0 to this)
export const PATCH_EDGE = 0.08; // the patch fades into the world's map over this much of its width at its edges
export const SLOPE_ENC = 4; // (as the worker encodes the tops' slopes)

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
  cloudShadowOn: { value: 0 }, // the ground shaded by them (0: none: clouds off, or no data yet)
};

/**
 * - cloudColumn(uv): a place's cloud, (cover, top / MAX_TOP_KM), the fading sets blended
 * - cloudColumnNow(uv), cloudColumnWas(uv): the set now, the one before
 * - cloudBlend(was, now): the two as one column (cover mixed, top weighted by each one's cover)
 * - cloudShadeAt(uv): the shading (slopes, hollow, visible detail: RGBA as the worker's), the fading sets blended
 * - cloudUv(ecef): the uvs of a point (ECEF, m)
 */
export const CLOUD_GLSL = /* glsl */ `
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
uniform float cloudShadowOn;
// how much of the patch shows at uv (0 to 1), and where in it
float cloudInPatch(vec4 box, float on, vec2 uv, out vec2 pu) {
  pu = (uv - box.xy) / box.zw;
  return on * smoothstep(0.0, ${PATCH_EDGE.toFixed(2)}, min(min(pu.x, 1.0 - pu.x), min(pu.y, 1.0 - pu.y)));
}
// the patch over the world's map, where it is and has data
vec2 cloudColumnOf(sampler2D world, sampler2D fineMap, vec4 box, float on, vec2 uv) {
  vec4 t = texture2D(world, uv);
  vec2 pu;
  float inPatch = cloudInPatch(box, on, uv, pu);
  vec4 fine = texture2D(fineMap, clamp(pu, 0.0, 1.0)); // (not in a branch: its mipmap's chosen by the neighbours' uvs)
  return mix(t.rg, fine.rg, inPatch * fine.b);
}
vec2 cloudColumnNow(vec2 uv) { return cloudColumnOf(cloudMap, cloudPatchMap, cloudPatchBox, cloudPatchOn, uv); }
vec2 cloudColumnWas(vec2 uv) { return cloudColumnOf(cloudPrevMap, cloudPrevPatchMap, cloudPrevPatchBox, cloudPrevPatchOn, uv); }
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
vec4 cloudShadeOf(sampler2D world, sampler2D worldShade, sampler2D fineMap, sampler2D fineShade, vec4 box, float on, vec2 uv) {
  vec4 s = texture2D(worldShade, uv);
  vec2 pu;
  float inPatch = cloudInPatch(box, on, uv, pu);
  vec2 at = clamp(pu, 0.0, 1.0);
  float k = inPatch * texture2D(fineMap, at).b;
  vec4 fine = texture2D(fineShade, at);
  vec4 r = vec4(mix(s.xyz, fine.xyz, k), mix(s.w, fine.w, k * step(0.5 / 255.0, fine.w)));
  return r;
}
vec4 cloudShadeAt(vec2 uv) {
  vec4 now = cloudShadeOf(cloudMap, cloudShade, cloudPatchMap, cloudPatchShade, cloudPatchBox, cloudPatchOn, uv);
  if (cloudFade >= 1.0) return now;
  return mix(cloudShadeOf(cloudPrevMap, cloudPrevShade, cloudPrevPatchMap, cloudPrevPatchShade, cloudPrevPatchBox, cloudPrevPatchOn, uv), now, cloudFade);
}
vec2 cloudUv(vec3 p) {
  float lon = atan(p.y, p.x);
  float lat = atan(p.z, length(p.xy) * (1.0 - 0.00669438)); // (geodetic, near the ground)
  return vec2((lon + 3.14159265) / 6.2831853, (1.5707963 - lat) / 3.14159265);
}
`;
