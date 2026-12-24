import * as THREE from 'three';
import { julian, sky } from './sky.js';

// The interstellar objects found passing through: where each is now, worked out from its orbit round the Sun (a hyperbola:
// it came from, and goes back to, the stars). JPL's elements (Small-Body Database, J2000's ecliptic; q in AU, angles and n in
// degrees and degrees a day, tp the Julian day it was nearest the Sun), their epochs months after that, on the way out.

const DEG = Math.PI / 180;
const AU = 149597870700; // m
const OBLIQUITY = 23.4392911 * DEG;

const OBJECTS = [
  { name: '1I/ʻOumuamua', others: ['1I', 'Oumuamua', '1I Oumuamua', "1I/'Oumuamua", 'A/2017 U1', 'Interstellar object'], e: 1.201133796102373, q: 0.2559115812959116, i: 122.7417062847286, node: 24.59690955523242, w: 241.8105360304898, tp: 2458006.007321375, n: 0.6867469493413392 },
  { name: '2I/Borisov', others: ['2I', 'Borisov', '2I Borisov', 'C/2019 Q4', 'Interstellar object'], e: 3.356475782676596, q: 2.006520878500843, i: 44.05264247909138, node: 308.1477292269942, w: 209.1236864378081, tp: 2458826.052845906, n: 1.254391263639903 },
  { name: '3I/ATLAS', others: ['3I', '3I ATLAS', 'Comet ATLAS', 'C/2025 N1', 'Interstellar object'], e: 6.123467394525528, q: 1.351998619400212, i: 175.2403121571192, node: 323.0251782090054, w: 128.7969426041922, tp: 2460977.941795881, n: 7.270858064454297 },
];

/** Where `o` is from the Sun at `date` (ms), J2000's equator, AU, into `out`. */
function fromSun(o, date, out) {
  const M = o.n * DEG * (julian(date) - o.tp);
  // (Kepler's equation for a hyperbola: M = e sinh H - H)
  let H = Math.asinh(M / o.e);
  for (let k = 0; k < 30; k++) {
    const step = (o.e * Math.sinh(H) - H - M) / (o.e * Math.cosh(H) - 1);
    H -= step;
    if (Math.abs(step) < 1e-13) break;
  }
  const a = o.q / (o.e - 1);
  return out
    .set(a * (o.e - Math.cosh(H)), a * Math.sqrt(o.e * o.e - 1) * Math.sinh(H), 0)
    .applyAxisAngle(Z, o.w * DEG)
    .applyAxisAngle(X, o.i * DEG)
    .applyAxisAngle(Z, o.node * DEG)
    .applyAxisAngle(X, OBLIQUITY);
}
const X = new THREE.Vector3(1, 0, 0);
const Z = new THREE.Vector3(0, 0, 1);
const _sun = new THREE.Vector3();

/** Where they are now, seen from the Earth: [{ name, others (its other names), ra, dec (degrees, J2000), sun, earth (how far from each, AU) }]. */
export function interstellarNow(date = Date.now()) {
  _sun.copy(sky.sunAt).divideScalar(AU).applyQuaternion(sky.stars.clone().invert());
  return OBJECTS.map((o) => {
    const at = fromSun(o, date, new THREE.Vector3());
    const sun = at.length();
    const earth = at.add(_sun).length();
    return { name: o.name, others: o.others, ra: (Math.atan2(at.y, at.x) / DEG + 360) % 360, dec: Math.asin(at.z / earth) / DEG, sun, earth };
  });
}
