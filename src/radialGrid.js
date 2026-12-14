import * as THREE from 'three';

// A grid round the point under the viewer, for sheets over the Earth (the
// clouds' surface: cloudSurface.js; the wind's layers of air: wind.js): its
// rings further apart further off, out past the horizon, so it's fine near
// and coarse far, the same number of triangles from any height. A shell made
// once over the whole Earth has triangles so wide that their middles sag
// hundreds of metres under it (and the ground comes through there, in
// rows of holes); this one's are small where you look.
//
// It's placed in the vertex shader (RADIAL_GLSL): `position` x is the ring
// (0 to 1, out; below 0 the middle), y the angle round. followRadial sets its
// uniforms each frame.

const R_KM = 6371;
const SPAN = { innerOfHeight: 0.01, innerKm: [0.2, 30], reachMinKm: 600 };

/** The grid: a middle point, then `rings` rings of `spokes` points, drawn outermost first (seen from above, the near over the far). */
export function radialGrid(rings, spokes) {
  const positions = new Float32Array((1 + rings * spokes) * 3);
  positions[0] = -1;
  for (let r = 0; r < rings; r++)
    for (let s = 0; s < spokes; s++) {
      const k = 1 + r * spokes + s;
      positions[k * 3] = r / (rings - 1);
      positions[k * 3 + 1] = (s / spokes) * 2 * Math.PI;
    }
  const at = (r, s) => 1 + r * spokes + (s % spokes);
  const index = [];
  for (let r = rings - 2; r >= 0; r--)
    for (let s = 0; s < spokes; s++) index.push(at(r, s), at(r + 1, s), at(r, s + 1), at(r, s + 1), at(r + 1, s), at(r + 1, s + 1));
  for (let s = 0; s < spokes; s++) index.push(0, at(0, s), at(0, s + 1));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(index);
  return geometry;
}

/** The grid's uniforms (one set may serve several meshes). */
export function radialUniforms() {
  return {
    surfUp: { value: new THREE.Vector3(0, 0, 1) },
    surfEast: { value: new THREE.Vector3(1, 0, 0) },
    surfNorth: { value: new THREE.Vector3(0, 1, 0) },
    surfInnerKm: { value: 1 },
    surfReachKm: { value: 1000 },
    surfU: { value: 0.5 },
  };
}

/** Per frame: the grid round the viewer `v` (Globe.update's: ecef, h, lon), out past a sheet `topKm` up beyond the horizon. */
export function followRadial(uniforms, v, topKm) {
  const up = uniforms.surfUp.value.copy(v.ecef).normalize();
  const east = uniforms.surfEast.value.set(-up.y, up.x, 0);
  if (east.lengthSq() < 1e-12) east.set(1, 0, 0); // (over a pole)
  east.normalize();
  uniforms.surfNorth.value.crossVectors(up, east);
  const hKm = Math.max(0, v.h / 1000);
  // out past the horizon: the viewer's, and the sheet's beyond it
  const horizon = R_KM * (Math.acos(R_KM / (R_KM + hKm)) + Math.acos(R_KM / (R_KM + topKm)));
  uniforms.surfInnerKm.value = THREE.MathUtils.clamp(hKm * SPAN.innerOfHeight, ...SPAN.innerKm);
  uniforms.surfReachKm.value = Math.min(Math.PI * R_KM * 0.95, Math.max(SPAN.reachMinKm, horizon));
  uniforms.surfU.value = (v.lon + Math.PI) / (2 * Math.PI);
}

const f = (x) => x.toFixed(4);

/**
 * Vertex shader GLSL:
 * - radialPoint(spokes, out uv): the grid point's direction (unit, from the Earth's centre), its uvs (u east
 *   from -180 degrees, kept within half a turn of the viewer's, so a triangle doesn't span the whole map at 180;
 *   v south from the north pole), and returns the grid's spacing there (km)
 * - geodeticPoint(lat, lon, h): ECEF (m)
 */
export const RADIAL_GLSL = /* glsl */ `
uniform vec3 surfUp;
uniform vec3 surfEast;
uniform vec3 surfNorth;
uniform float surfInnerKm;
uniform float surfReachKm;
uniform float surfU;
vec3 geodeticPoint(float lat, float lon, float h) {
  float s = sin(lat);
  float n = 6378137.0 / sqrt(1.0 - 0.00669438 * s * s);
  return vec3((n + h) * cos(lat) * cos(lon), (n + h) * cos(lat) * sin(lon), (n * (1.0 - 0.00669438) + h) * s);
}
float radialPoint(float spokes, out vec2 uv) {
  float d = position.x < 0.0 ? 0.0 : surfInnerKm * pow(surfReachKm / surfInnerKm, position.x);
  float angle = d / ${f(R_KM)};
  vec3 dir = cos(angle) * surfUp + sin(angle) * (cos(position.y) * surfEast + sin(position.y) * surfNorth);
  float lon = atan(dir.y, dir.x);
  float lat = atan(dir.z, length(dir.xy) * (1.0 - 0.00669438)); // (geodetic, near the ground)
  uv = vec2((lon + 3.14159265) / 6.2831853, (1.5707963 - lat) / 3.14159265);
  uv.x = surfU + fract(uv.x - surfU + 0.5) - 0.5;
  return max(d * 6.2831853 / spokes, surfInnerKm);
}
vec3 radialEcef(vec2 uv, float hM) {
  return geodeticPoint(1.5707963 - uv.y * 3.14159265, uv.x * 6.2831853 - 3.14159265, hM);
}
`;
