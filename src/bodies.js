import * as THREE from 'three';
import { WGS84_A, ecefToGeodetic, geodeticToEcef, surfaceNormal } from './geo.js';
import { MOON_RADIUS, sky } from './sky.js';
import { SUN_RADIUS } from './solar.js';

// The bodies you can be at: the Earth, the Moon, and the other worlds NASA
// Trek maps (Mercury, Venus, Mars and its Phobos, Jupiter's Io, Europa and
// Ganymede, Saturn's Enceladus, and the asteroids Vesta and Ceres), Pluto
// and its Charon (from New Horizons), and the giant planets, their cloud tops for ground. The pose
// (EarthPose.js) places one of them, "home", in the world: its own fixed
// frame (the Earth's ECEF, or the world's own: x toward its longitude 0, z
// its north pole; see sky.js) turned and scaled round you. The others are
// seen from there, in the sky.
//
// Each: { id, name, radius (m, at the equator: the plain sphere its heights
// are over), toCartesian(lat, lon, h, out, o) (its frame, m, into array `out`
// at `o`), toGeodetic(x, y, z) ({ lat, lon, h }), normal(lat, lon) (the
// ground's up, [x, y, z]), color (a dot's, in the sky), parent (the
// world whose space it's in: a moon's planet, a planet's Sun, the Sun's Sky; see context.js),
// reach (how far off you're still at it, × its diameter, where not REACH), giant (no ground: its cloud tops, no names on them),
// flattening (a giant's, spun out at its equator: see geo.js shapeOf) }.

export const EARTH = {
  id: 'earth',
  name: 'Earth',
  radius: WGS84_A,
  toCartesian: geodeticToEcef,
  toGeodetic: ecefToGeodetic,
  normal: surfaceNormal,
  color: '#9cc4ff',
  parent: 'sun',
};

/** A round world of `radius` (m): latitude and longitude on a sphere (planetocentric, as the maps are). */
function sphere(id, name, radius, extra = {}) {
  return {
    id,
    name,
    radius,
    toCartesian(lat, lon, h, out = [0, 0, 0], o = 0) {
      const r = radius + h;
      const c = Math.cos(lat);
      out[o] = r * c * Math.cos(lon);
      out[o + 1] = r * c * Math.sin(lon);
      out[o + 2] = r * Math.sin(lat);
      return out;
    },
    toGeodetic(x, y, z) {
      const r = Math.hypot(x, y, z);
      if (r < 1e-6) return { lat: 0, lon: 0, h: -radius };
      return { lat: Math.asin(z / r), lon: Math.atan2(y, x), h: r - radius };
    },
    normal: surfaceNormal, // (a sphere's: the same as the ellipsoid's geodetic up)
    ...extra,
  };
}

/**
 * The Sun: its visible surface for ground, though there's none (sunGlobe.js draws it; the giants' rules otherwise).
 * `landing`: flown to, the height over it (of its
 * radius) and the window's pitch, high enough to see all of it (in XR, lower: it's looked down at).
 */
export const SUN = sphere('sun', 'Sun', SUN_RADIUS, { color: '#ffd873', parent: 'sky', reach: 4e5, giant: true, landing: { window: { height: 1.9, pitch: -1.45 }, xr: { height: 0.15 } } });
export const SUN_SMALL = 0.003; // rad: the Sun, from further out than it looks this big (its radius), a star again, though it's the world you're at
export const MOON = sphere('moon', 'Moon', MOON_RADIUS, { color: '#e8e4dc', parent: 'earth' });
export const MERCURY = sphere('mercury', 'Mercury', 2439400, { color: '#c9bfb2', parent: 'sun' });
export const VENUS = sphere('venus', 'Venus', 6051800, { color: '#f3e3b8', parent: 'sun' });
export const MARS = sphere('mars', 'Mars', 3396190, { color: '#e3906a', parent: 'sun' });
export const PHOBOS = sphere('phobos', 'Phobos', 11100, { color: '#b8aa9a', parent: 'mars' });
export const VESTA = sphere('vesta', 'Vesta', 262700, { color: '#cfc8bd', parent: 'sun' });
export const CERES = sphere('ceres', 'Ceres', 470000, { color: '#bdb8b0', parent: 'sun' });
export const PLUTO = sphere('pluto', 'Pluto', 1188300, { color: '#dcc4a6', parent: 'sun' });
export const CHARON = sphere('charon', 'Charon', 606000, { color: '#b9b4ae', parent: 'pluto' });
export const IO = sphere('io', 'Io', 1821600, { color: '#f0e08a', parent: 'jupiter' });
export const EUROPA = sphere('europa', 'Europa', 1560800, { color: '#efe6d6', parent: 'jupiter' });
export const GANYMEDE = sphere('ganymede', 'Ganymede', 2634100, { color: '#c8bfb4', parent: 'jupiter' });
export const ENCELADUS = sphere('enceladus', 'Enceladus', 252100, { color: '#f4f7fb', parent: 'saturn' });
// (flattening: the IAU's, from their radii at the equator and the poles)
export const JUPITER = sphere('jupiter', 'Jupiter', 71492e3, { color: '#e2c9a2', parent: 'sun', giant: true, flattening: 0.06487 });
export const SATURN = sphere('saturn', 'Saturn', 60268e3, { color: '#ead9a8', parent: 'sun', giant: true, flattening: 0.09796 });
export const URANUS = sphere('uranus', 'Uranus', 25559e3, { color: '#b9e3ea', parent: 'sun', giant: true, flattening: 0.02293 });
export const NEPTUNE = sphere('neptune', 'Neptune', 24764e3, { color: '#7d9cf0', parent: 'sun', giant: true, flattening: 0.01708 });

/**
 * The sky, as a world seen from inside: a ball of stars you're in the middle of, its wall at 1 (its
 * frame the stars', J2000: longitude the right ascension, latitude the declination). `at` (ECEF): where
 * it's seen from, the Earth's centre once there; the worlds and the Sun are put on its wall as seen from there.
 */
export const SKY = sphere('sky', 'Space', 1, { color: '#8fa8d8', at: new THREE.Vector3() });
/** A stand-in for a flight out of the sky to begin at: nothing there, at `at` (ECEF; flight.js). */
export const emptySpace = (at) => sphere('space', 'Space', 1, { at });

export const BODIES = { sun: SUN, earth: EARTH, moon: MOON, mercury: MERCURY, venus: VENUS, mars: MARS, phobos: PHOBOS, vesta: VESTA, ceres: CERES, io: IO, europa: EUROPA, ganymede: GANYMEDE, enceladus: ENCELADUS, jupiter: JUPITER, saturn: SATURN, uranus: URANUS, neptune: NEPTUNE, pluto: PLUTO, charon: CHARON, sky: SKY };
/** The ones you can go to, in Location → World's order: out from the Sun, each planet's moons after it. */
export const WORLDS = [SUN, MERCURY, VENUS, EARTH, MOON, MARS, PHOBOS, VESTA, CERES, JUPITER, IO, EUROPA, GANYMEDE, SATURN, ENCELADUS, URANUS, NEPTUNE, PLUTO, CHARON];

/** The planet moon `body` goes round, or null (a planet, the Sun). */
export const planetOf = (body) => (body.parent && body.parent !== 'sun' && body.parent !== 'sky' ? BODIES[body.parent] : null);

const REACH = 40; // × its diameter: a world left further behind than this, you're at its parent...
const MOON_REACH = 0.4; // ...a moon's, no further than this share of the way to its planet
/** How far from `body`'s centre (m) you're still at it (context.js); the Sun's (`reach`) far past Pluto (0.06 light years): its planets have shrunk into it by then. */
export function reachOf(body) {
  const reach = 2 * body.radius * (body.reach ?? REACH);
  const planet = planetOf(body);
  return planet ? Math.min(reach, MOON_REACH * bodyCentre(body).distanceTo(bodyCentre(planet))) : reach;
}

const _q = new THREE.Quaternion();
const ORIGIN = new THREE.Vector3();

/** `body`'s centre (ECEF, m, now): the Earth's the origin. Not to be changed. */
export const bodyCentre = (body) => (body === EARTH ? ORIGIN : body.at ?? sky.centres[body.id]);

/** The turn from `body`'s frame into the Earth's (ECEF), now, into `out`. */
export function bodyTurn(body, out = new THREE.Quaternion()) {
  if (body === SKY) return out.copy(sky.stars);
  return body === EARTH || body.at ? out.identity() : out.copy(sky.turns[body.id]);
}

/** The turn from the Earth's frame (ECEF) into `body`'s, now, into `out`. */
export function turnFromEcef(body, out = new THREE.Quaternion()) {
  return bodyTurn(body, out).invert();
}

/** ECEF point `p` (m) into `body`'s frame, now (in place). */
export function ecefToBody(body, p) {
  if (body === EARTH) return p;
  return p.sub(bodyCentre(body)).applyQuaternion(turnFromEcef(body, _q));
}

/** `body`'s frame point `p` (m) into ECEF, now (in place). */
export function bodyToEcef(body, p) {
  if (body === EARTH) return p;
  return p.applyQuaternion(bodyTurn(body, _q)).add(bodyCentre(body));
}
