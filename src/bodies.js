import * as THREE from 'three';
import { WGS84_A, ecefToGeodetic, geodeticToEcef, surfaceNormal } from './geo.js';
import { MOON_RADIUS, sky } from './sky.js';

// The bodies you can be at: the Earth and the Moon. The pose (EarthPose.js)
// places one of them, "home", in the world: its own fixed frame (the Earth's
// ECEF, or the Moon's: see sky.js moonTurn) turned and scaled round you. The
// other's then seen from there, in the sky.
//
// Each: { id, name, radius (m, at the equator), toCartesian(lat, lon, h, out,
// o) (its frame, m, into array `out` at `o`), toGeodetic(x, y, z) ({ lat,
// lon, h }), normal(lat, lon) (the ground's up, [x, y, z]) }.

export const EARTH = {
  id: 'earth',
  name: 'Earth',
  radius: WGS84_A,
  toCartesian: geodeticToEcef,
  toGeodetic: ecefToGeodetic,
  normal: surfaceNormal,
};

export const MOON = {
  id: 'moon',
  name: 'Moon',
  radius: MOON_RADIUS,
  toCartesian(lat, lon, h, out = [0, 0, 0], o = 0) {
    const r = MOON_RADIUS + h;
    const c = Math.cos(lat);
    out[o] = r * c * Math.cos(lon);
    out[o + 1] = r * c * Math.sin(lon);
    out[o + 2] = r * Math.sin(lat);
    return out;
  },
  toGeodetic(x, y, z) {
    const r = Math.hypot(x, y, z);
    if (r < 1e-6) return { lat: 0, lon: 0, h: -MOON_RADIUS };
    return { lat: Math.asin(z / r), lon: Math.atan2(y, x), h: r - MOON_RADIUS };
  },
  normal: surfaceNormal, // (a sphere's: the same as the ellipsoid's geodetic up)
};

export const BODIES = { earth: EARTH, moon: MOON };

const _q = new THREE.Quaternion();

/** The turn from the Earth's frame (ECEF) into `body`'s, now, into `out`. */
export function turnFromEcef(body, out = new THREE.Quaternion()) {
  return body === MOON ? out.copy(sky.moonTurn).invert() : out.identity();
}

/** ECEF point `p` (m) into `body`'s frame, now (in place). */
export function ecefToBody(body, p) {
  if (body !== MOON) return p;
  return p.sub(sky.moon).applyQuaternion(_q.copy(sky.moonTurn).invert());
}

/** `body`'s frame point `p` (m) into ECEF, now (in place). */
export function bodyToEcef(body, p) {
  if (body !== MOON) return p;
  return p.applyQuaternion(sky.moonTurn).add(sky.moon);
}
