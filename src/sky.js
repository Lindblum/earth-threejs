import * as THREE from 'three';

// Where the sky is now: the stars (fixed to J2000 right ascension and
// declination, carried to today by precession), the Sun and the Moon, all
// turned into the Earth's frame (ECEF) by the Earth's rotation (GMST).
//
// Frames: ECI is the equator and equinox's (x toward the vernal equinox, z
// the celestial pole); ECEF the Earth's (x toward 0° longitude, z the North
// Pole); galactic coordinates as the IAU's (x toward the galactic centre, z
// the north galactic pole). The skybox (public/img/skybox.jpg) is a
// galactic panorama: the galactic centre in the middle, longitude growing
// to the left (as the sky seen from inside, north up; the image as found
// had it mirrored, and was flipped), north at the top.
//
// Accuracy, low-precision formulas from the Astronomical Almanac: the Sun to
// about 0.01°, the Moon to about 0.3°; plenty to see by. The planets, their
// moons and two asteroids too (see skyAt): to a few arcminutes, the moons as
// if on circles.

const DEG = Math.PI / 180;
const J2000 = 2451545.0; // Julian date of 2000 Jan 1, 12:00 TT (UT here: the 69 s between them don't show)

/** The Julian date of `date` (a Date or ms since 1970). */
export const julian = (date) => +date / 86400000 + 2440587.5;

const _a = new THREE.Quaternion();
const _b = new THREE.Quaternion();
const _p = new THREE.Quaternion();
const _p2 = new THREE.Quaternion();
const Z = new THREE.Vector3(0, 0, 1);
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _pole = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);

/** Greenwich mean sidereal time at `date` (rad): how far the Earth has turned from the equinox. */
export function gmst(date) {
  const d = julian(date) - J2000;
  const t = d / 36525;
  const deg = 280.46061837 + 360.98564736629 * d + 0.000387933 * t * t - (t * t * t) / 38710000;
  return THREE.MathUtils.euclideanModulo(deg, 360) * DEG;
}

/** Precession (IAU 1976) from J2000's equator and equinox to `date`'s, as a turn (into `out`). */
export function precession(date, out = new THREE.Quaternion()) {
  const t = (julian(date) - J2000) / 36525;
  const arcsec = DEG / 3600;
  const zeta = (2306.2181 * t + 0.30188 * t * t + 0.017998 * t * t * t) * arcsec;
  const z = (2306.2181 * t + 1.09468 * t * t + 0.018203 * t * t * t) * arcsec;
  const theta = (2004.3109 * t - 0.42665 * t * t - 0.041833 * t * t * t) * arcsec;
  // (frame turns R3(-z) R2(θ) R3(-ζ), as turns of the vectors)
  out.setFromAxisAngle(Z, z);
  out.multiply(_p.setFromAxisAngle(Y, -theta));
  return out.multiply(_p2.setFromAxisAngle(Z, zeta));
}

/** The turn from `date`'s equator and equinox (ECI of date) into the Earth's frame (ECEF), into `out`. */
export function ecefFromEci(date, out = new THREE.Quaternion()) {
  return out.setFromAxisAngle(Z, -gmst(date));
}

/** The turn from J2000's frame (the stars' catalogue positions) into the Earth's frame at `date`, into `out`. */
export function ecefFromJ2000(date, out = new THREE.Quaternion()) {
  return ecefFromEci(date, out).multiply(precession(date, _b));
}

// Galactic into J2000 equatorial: the IAU's matrix (equatorial to galactic), transposed.
export const J2000_FROM_GALACTIC = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().set(
    -0.0548755604, 0.4941094279, -0.867666149, 0,
    -0.8734370902, -0.44482963, -0.1980763734, 0,
    -0.4838350155, 0.7469822445, 0.4559837762, 0,
    0, 0, 0, 1,
  ),
);

// The skybox's frame (three.js's equirect lookup: u from atan2(z, x), v from y)
// into galactic: longitude l grows to the image's left, so a texture
// direction (x, y, z) is galactic (x, -z, y). Then a small correction: the
// panorama is turned 3.7° from true galactic axes (fitted to 38 of the
// brightest stars found in it, Sirius to Denebola: a median 0.16° off after).
const SKYBOX_AXES = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1));
const SKYBOX_CORRECTION = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().set(
    0.998107, -0.053785, 0.029827, 0,
    0.054338, 0.998359, -0.01805, 0,
    -0.028808, 0.019637, 0.999392, 0,
    0, 0, 0, 1,
  ),
);
export const GALACTIC_FROM_SKYBOX = SKYBOX_CORRECTION.clone().multiply(SKYBOX_AXES);

/** A unit vector at right ascension `ra`, declination `dec` (rad), into `out`. */
export const fromRaDec = (ra, dec, out = new THREE.Vector3()) => out.set(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec));

/** The ecliptic longitude / latitude (rad) at obliquity `eps` as an equatorial unit vector, into `out`. */
function fromEcliptic(lon, lat, eps, out) {
  const x = Math.cos(lat) * Math.cos(lon);
  const y = Math.cos(lat) * Math.sin(lon);
  const z = Math.sin(lat);
  return out.set(x, y * Math.cos(eps) - z * Math.sin(eps), y * Math.sin(eps) + z * Math.cos(eps));
}

/** The direction of the Sun from the Earth at `date` (a unit vector, ECI of date), into `out`. */
export function sunEci(date, out = new THREE.Vector3()) {
  const n = julian(date) - J2000;
  const L = 280.46 + 0.9856474 * n;
  const g = (357.528 + 0.9856003 * n) * DEG;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
  const eps = (23.439 - 0.0000004 * n) * DEG;
  return fromEcliptic(lambda, 0, eps, out);
}

/** The Moon's place from the Earth's centre at `date` (metres, ECI of date), into `out`. */
export function moonEci(date, out = new THREE.Vector3()) {
  const n = julian(date) - J2000;
  const t = n / 36525;
  const s = (a, b) => Math.sin((a + b * t) * DEG);
  const c = (a, b) => Math.cos((a + b * t) * DEG);
  const lambda = 218.32 + 481267.881 * t + 6.29 * s(135.0, 477198.87) - 1.27 * s(259.3, -413335.36) + 0.66 * s(235.7, 890534.22) + 0.21 * s(269.9, 954397.74) - 0.19 * s(357.5, 35999.05) - 0.11 * s(186.5, 966404.03);
  const beta = 5.13 * s(93.3, 483202.02) + 0.28 * s(228.2, 960400.89) - 0.28 * s(318.3, 6003.15) - 0.17 * s(217.6, -407332.21);
  const parallax = 0.9508 + 0.0518 * c(135.0, 477198.87) + 0.0095 * c(259.3, -413335.36) + 0.0078 * c(235.7, 890534.22) + 0.0028 * c(269.9, 954397.74);
  const distance = 6378140 / Math.sin(parallax * DEG);
  const eps = (23.439 - 0.0000004 * n) * DEG;
  return fromEcliptic(lambda * DEG, beta * DEG, eps, out).multiplyScalar(distance);
}

export const MOON_RADIUS = 1737400; // m
export const SUN_ANGULAR_RADIUS = 0.2666 * DEG; // as seen from the Earth (it varies by 1.7% over the year)

/**
 * The Moon's own frame (its fixed frame, as its maps are: x toward longitude
 * 0, the middle of the near side; z its north pole; y longitude 90° east),
 * turned into the Earth's (ECEF), for the Moon at `moon` (ECEF, m), into
 * `out`. Its near side faces the Earth's centre; its north is the
 * ecliptic's (`pole`, ECEF: near enough, the Moon's axis is 1.5° from it;
 * its librations, up to 8°, left out). So the Sun's never more than a
 * degree or two off its equator.
 */
export function moonTurn(moon, pole, out = new THREE.Quaternion()) {
  const x = _x.copy(moon).negate().normalize();
  const z = _z.copy(pole).addScaledVector(x, -pole.dot(x)).normalize();
  const y = _y.crossVectors(z, x);
  return out.setFromRotationMatrix(_m.makeBasis(x, y, z));
}

// The planets and the other worlds (see bodies.js), round the Sun: JPL's
// approximate Keplerian elements (Standish, "Keplerian Elements for
// Approximate Positions of the Major Planets", table 1, for 1800–2050: a few
// arcminutes off), J2000's ecliptic and equinox; Ceres's and Vesta's from
// JPL's small-body database (osculating at JD 2461200.5, good for years
// round it). Each: [a (au), e, I, L, ϖ, Ω (degrees)] and their rates a
// century, or for the asteroids { a, e, i, om, w, ma, epoch, n (deg/day) }.
const AU = 149597870700; // m
const ELEMENTS = {
  mercury: [[0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593], [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]],
  venus: [[0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255], [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418]],
  earth: [[1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0], [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0]], // (the Earth and the Moon's barycentre: 4,700 km from the Earth's centre, nothing to see from the planets)
  mars: [[1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  jupiter: [[5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  saturn: [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
  uranus: [[19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503], [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589]],
  neptune: [[30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574], [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664]],
  pluto: [[39.48211675, 0.2488273, 17.14001206, 238.92903833, 224.06891629, 110.30393684], [-0.00031596, 0.0000517, 0.00004818, 145.20780515, -0.04062942, -0.01183482]],
  ceres: { a: 2.765552595034094, e: 0.07969229514816586, i: 10.58802780183462, om: 80.24862682043221, w: 73.29421453021587, ma: 274.4193463761342, epoch: 2461200.5, n: 0.21430445064843 },
  vesta: { a: 2.361365965127599, e: 0.09020374382834395, i: 7.143925545058711, om: 103.701293265032, w: 151.4686478221564, ma: 81.19015607686903, epoch: 2461200.5, n: 0.2716183613599909 },
};
const OBLIQUITY_J2000 = 23.43928 * DEG;

/** Kepler's equation, E − e sin E = M (rad), for E. */
function eccentricAnomaly(M, e) {
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  return E;
}

/** `id`'s place round the Sun at `date` (m, J2000's equator and equinox), into `out`. */
function heliocentric(id, date, out) {
  const el = ELEMENTS[id];
  let a, e, I, M, w, O;
  if (Array.isArray(el)) {
    const t = (julian(date) - J2000) / 36525;
    const [a0, e0, I0, L0, p0, O0] = el[0];
    const [a1, e1, I1, L1, p1, O1] = el[1];
    a = a0 + a1 * t;
    e = e0 + e1 * t;
    I = (I0 + I1 * t) * DEG;
    const L = L0 + L1 * t;
    const p = p0 + p1 * t;
    O = (O0 + O1 * t) * DEG;
    w = (p - (O0 + O1 * t)) * DEG; // (the argument of perihelion: ϖ − Ω)
    M = THREE.MathUtils.euclideanModulo(L - p, 360) * DEG;
  } else {
    ({ a, e } = el);
    I = el.i * DEG;
    O = el.om * DEG;
    w = el.w * DEG;
    M = THREE.MathUtils.euclideanModulo(el.ma + el.n * (julian(date) - el.epoch), 360) * DEG;
  }
  const E = eccentricAnomaly(M, e);
  const x = a * (Math.cos(E) - e);
  const y = a * Math.sqrt(1 - e * e) * Math.sin(E);
  // (the orbit's plane into the ecliptic's: ω, then I, then Ω)
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), cI = Math.cos(I), sI = Math.sin(I);
  const xe = (cw * cO - sw * sO * cI) * x + (-sw * cO - cw * sO * cI) * y;
  const ye = (cw * sO + sw * cO * cI) * x + (-sw * sO + cw * cO * cI) * y;
  const ze = sw * sI * x + cw * sI * y;
  // (the ecliptic's into the equator's: turned by the obliquity about x)
  const ce = Math.cos(OBLIQUITY_J2000), se = Math.sin(OBLIQUITY_J2000);
  return out.set(xe, ye * ce - ze * se, ye * se + ze * ce).multiplyScalar(AU);
}

// Each world's axis and spin: the IAU's (Archinal et al. 2018, the WGCCRE's
// report; the small periodic terms left out): its north pole at right
// ascension α0 and declination δ0 (J2000, degrees, + a rate a century), its
// prime meridian W degrees round from the equator's node (+ degrees a day).
// For the moons below, longitude 0 faces their planet (the IAU's
// definition, near enough), and that's how they're placed: see skyAt.
const SPINS = {
  sun: { ra: [286.13, 0], dec: [63.87, 0], w: [84.176, 14.1844] }, // (its longitudes Carrington's)
  mercury: { ra: [281.0103, -0.0328], dec: [61.4155, -0.0049], w: [329.5988, 6.1385108] },
  venus: { ra: [272.76, 0], dec: [67.16, 0], w: [160.2, -1.4813688] },
  mars: { ra: [317.269202, -0.10927547], dec: [54.432516, -0.05827105], w: [176.049863, 350.891982443297] },
  phobos: { ra: [317.68, -0.108], dec: [52.9, -0.061], w: [35.06, 1128.8445850] },
  jupiter: { ra: [268.056595, -0.006499], dec: [64.495303, 0.002413], w: [284.95, 870.536] },
  io: { ra: [268.05, -0.009], dec: [64.5, 0.003], w: [200.39, 203.4889538] },
  europa: { ra: [268.08, -0.009], dec: [64.51, 0.003], w: [36.022, 101.3747235] },
  ganymede: { ra: [268.2, -0.009], dec: [64.57, 0.003], w: [44.064, 50.3176081] },
  saturn: { ra: [40.589, -0.036], dec: [83.537, -0.004], w: [38.9, 810.7939024] },
  enceladus: { ra: [40.66, -0.036], dec: [83.52, -0.004], w: [6.32, 262.7318996] },
  uranus: { ra: [257.311, 0], dec: [-15.175, 0], w: [203.81, -501.1600928] },
  neptune: { ra: [299.36, 0], dec: [43.46, 0], w: [249.978, 541.1397757] },
  pluto: { ra: [132.993, 0], dec: [-6.163, 0], w: [302.695, 56.3625225] },
  charon: { ra: [132.993, 0], dec: [-6.163, 0], w: [122.695, 56.3625225] },
  vesta: { ra: [309.031, 0], dec: [42.235, 0], w: [285.39, 1617.3329428] },
  ceres: { ra: [291.418, 0], dec: [66.764, 0], w: [170.65, 952.1532] },
};
// The moons: their planet, and how far out (m, the orbit's semi-major axis: circular, in the planet's equator).
const MOONS = { phobos: ['mars', 9376e3], io: ['jupiter', 421700e3], europa: ['jupiter', 671034e3], ganymede: ['jupiter', 1070412e3], enceladus: ['saturn', 237948e3], charon: ['pluto', 19596e3] };
/** Everything placed: the planets and asteroids round the Sun, then the moons round them. */
export const WORLD_IDS = ['mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'vesta', 'ceres', 'phobos', 'io', 'europa', 'ganymede', 'enceladus', 'charon'];
const _qz = new THREE.Quaternion();
const _qx = new THREE.Quaternion();
const X = new THREE.Vector3(1, 0, 0);
const _h = new THREE.Vector3();
const _he = new THREE.Vector3();

/** `id`'s own frame (x toward longitude 0, z its north pole) turned into J2000's at `date`, into `out`. */
function spinTurn(id, date, out) {
  const s = SPINS[id];
  const d = julian(date) - J2000;
  const t = d / 36525;
  const ra = (s.ra[0] + s.ra[1] * t) * DEG;
  const dec = (s.dec[0] + s.dec[1] * t) * DEG;
  const w = THREE.MathUtils.euclideanModulo(s.w[0] + s.w[1] * d, 360) * DEG;
  // Rz(α0 + 90°) · Rx(90° − δ0) · Rz(W)
  return out.setFromAxisAngle(Z, ra + Math.PI / 2).multiply(_qx.setFromAxisAngle(X, Math.PI / 2 - dec)).multiply(_qz.setFromAxisAngle(Z, w));
}

/** The sky now, in the Earth's frame (ECEF): { stars (turn: J2000 → ECEF), sun (unit vector), sunAt (the Sun's centre, m), moon (m), moonTurn (the Moon's frame → ECEF: see moonTurn), centres / turns (each world's: see WORLD_IDS) }, into `out`. */
export function skyAt(date, out = { stars: new THREE.Quaternion(), sun: new THREE.Vector3(), sunAt: new THREE.Vector3(), moon: new THREE.Vector3(), moonTurn: new THREE.Quaternion(), centres: {}, turns: {} }) {
  ecefFromJ2000(date, out.stars);
  const turn = ecefFromEci(date, _a);
  sunEci(date, out.sun).applyQuaternion(turn);
  moonEci(date, out.moon).applyQuaternion(turn);
  const n = julian(date) - J2000;
  const eps = (23.439 - 0.0000004 * n) * DEG;
  moonTurn(out.moon, _pole.set(0, -Math.sin(eps), Math.cos(eps)).applyQuaternion(turn), out.moonTurn); // (the ecliptic's north pole)
  // the Sun's centre: its direction (the almanac's, as the Earth's light is), as far as the Earth is from it
  const earth = heliocentric('earth', date, _he);
  out.sunAt.copy(out.sun).multiplyScalar(earth.length());
  // the rest round the Sun (J2000, then into ECEF), as seen from the Sun's centre so placed; the moons round their planets
  for (const id of WORLD_IDS) {
    out.centres[id] ??= new THREE.Vector3();
    out.turns[id] ??= new THREE.Quaternion();
    spinTurn(id, date, out.turns[id]).premultiply(out.stars);
    if (MOONS[id]) continue;
    out.centres[id].copy(heliocentric(id, date, _h).applyQuaternion(out.stars)).add(out.sunAt);
  }
  for (const [id, [planet, a]] of Object.entries(MOONS)) {
    // (longitude 0 faces the planet: the planet's that way, so the moon's the other)
    out.centres[id].set(-a, 0, 0).applyQuaternion(out.turns[id]).add(out.centres[planet]);
  }
  out.centres.sun = out.sunAt;
  spinTurn('sun', date, (out.turns.sun ??= new THREE.Quaternion())).premultiply(out.stars);
  out.centres.moon = out.moon;
  out.turns.moon = out.moonTurn;
  return out;
}

// The sky as it is now, shared: kept up to date by updateSky (from SkyLayer.jsx,
// each frame; worked out afresh once a second: the sky turns 0.004° a second).
export const sky = skyAt(Date.now());
/** The direction of the Sun (a unit vector, ECEF): one uniform shared by every tile's and cloud layer's material. */
export const sunUniform = { value: sky.sun.clone() };
/**
 * The Moon's light on the Earth: the way to it (ECEF), as long as it's bright: 1 at full, falling fast with its phase
 * (a half moon gives about a tenth of a full one's light: its magnitude's Allen's), nothing at new.
 */
export const moonlightUniform = { value: moonlight(sky) };
function moonlight({ sun, moon }, out = new THREE.Vector3()) {
  // (its phase: the angle at the Moon between the Sun, so far off it's the same way as from here, and the Earth)
  const phase = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(-out.copy(moon).normalize().dot(sun), -1, 1)));
  return out.multiplyScalar(10 ** (-0.4 * (0.026 * phase + 4e-9 * phase ** 4)));
}
const REFRESH_MS = 1000;
let refreshed = 0;

/** Brings `sky` (and sunUniform, moonlightUniform) to now, at most once a second. Returns `sky`. */
export function updateSky(now = Date.now()) {
  if (Math.abs(now - refreshed) < REFRESH_MS) return sky;
  refreshed = now;
  skyAt(now, sky);
  sunUniform.value.copy(sky.sun);
  moonlight(sky, moonlightUniform.value);
  return sky;
}
