import * as THREE from 'three';
import { soundOut } from './sound.js';

// An easter egg, said nowhere else (Options, Controls and the README included: keep it so). Zooming out of Space stops at the last of the
// quasars; keep pushing out against that edge for PUSH_S, and it gives. Past it is the void: all there is shrinks to an ember, and something
// is out there, shapes in the haze: Cthulhu, right behind the universe as you
// came out, whose eyes open if he's looked at too long; Azathoth, overhead; to the right Yog-Sothoth, gates within gates; to the left
// Shub-Niggurath (spelt Shub-N’ggurath here, on purpose, as C’thulhu and Nyarlat’hotep are), the Black Goat of the Woods, a cloud that boils and drops its young; below, Ubbo-Sathla, no shape at
// all; behind to the left, Tulzscha, a cold green flame; behind to the right, Abhoth, a grey pool that things crawl from; and Nyarlathotep, who's never where he was once
// you've looked away, and nearer each time.
//
// Most from Lovecraft's own stories, out of copyright in the USA once 95 years old (Nyarlathotep, 1920; The Call of Cthulhu, 1928;
// The Dunwich Horror, 1929: "Yog-Sothoth is the gate"; the Goat's title and Azathoth, 1931), and drawn from his words, not from any later
// picture, game or book: keep to that, adding any (so no shining globes for Yog-Sothoth: that's from 1933).
// Tulzscha's flame is The Festival's (1925), the name a later game's. Abhoth and Ubbo-Sathla are Clark Ashton Smith's (1934, 1933: not known
// to be out of copyright), so only their names and the bare idea of each are here, not his descriptions.
//
// The haze and what's in it are at infinity and slow, but heavy to work out: so they're drawn into a small cube, a face a frame, and that
// onto the sky. It costs the same however big the window, or in a headset with two eyes.

export const VOID_LY = 4.2e12; // light years from the Sun: as far as you can go
const PUSH_S = 1; // s of pushing against the edge, till it gives
const PUSH_GAP_MS = 600; // (a wheel's notches this far apart are one push)
const COMES_IN = [10.66, 11.7]; // (log10 light years) the void does, from here to here
const SHUT_LY = 1.5e10; // back in here, the edge is whole again
const FACE = 512; // the cube's faces, pixels across
const SIZE = [0.3, 0.6]; // how big Cthulhu looms (tangent of an angle), as the void comes in and at its end
const LOOKED_AT = 0.86; // (cosine) this near the view's middle, he's being looked at
const NAMED_S = 5; // s of that, and his name comes...
const EYES_S = [11, 19]; // ...and his eyes open
const EMBER_LY = 2.6e10;
const STARS_SHOWN = false; // the gods' figures as stars joined by lines, over them
/** Where you are out there, and how far from anything. */
export const NOWHERE = '???';

/** `open`: the edge has given; `deep`: 0 to 1, how far the void has come in. */
export const theVoid = { open: false, push: 0, last: -Infinity, deep: 0 };

const listeners = new Set();
/** Told when the edge gives, or is whole again; returns a function to stop. */
export function onVoid(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
// (an octopus in the Header Label shows while it's open)
function setOpen(open) {
  if (open === theVoid.open) return;
  theVoid.open = open;
  for (const listener of listeners) listener();
}

/** Zooming out was stopped by the edge just now. True once it has given. */
export function pushEdge() {
  const now = performance.now();
  const gap = now - theVoid.last;
  theVoid.last = now;
  theVoid.push = gap < PUSH_GAP_MS ? theVoid.push + gap / 1000 : 0;
  if (theVoid.push > PUSH_S) setOpen(true);
  return theVoid.open;
}
/** Whether `ly` light years from the Sun is out in the void (as the Header Label has it). */
export const inVoid = (ly) => ly > 7e10;

// where the figures' stars are, in their gods' own measure (x right, y up: see the shader), and which are joined
const CTHULHU = {
  stars: [[0, 0.72], [-0.26, 0.6], [0.27, 0.57], [-0.36, 0.3], [0.37, 0.28], [-0.14, 0.2], [0.14, 0.2], [-0.2, 0], [0.19, -0.02], [-0.3, -0.36], [-0.08, -0.5], [0.1, -0.44], [0.33, -0.33], [-0.86, -0.34], [0.88, -0.38], [-1.02, 0.42], [1.0, 0.36], [-1.5, 0.12], [1.52, 0.04]],
  lines: [[0, 1], [0, 2], [1, 3], [2, 4], [3, 7], [4, 8], [3, 5], [5, 6], [6, 4], [7, 9], [7, 10], [8, 11], [8, 12], [3, 13], [4, 14], [13, 15], [14, 16], [15, 17], [16, 18], [13, 17], [14, 18]],
};
const AZATHOTH = (() => {
  // (a spiral that joins nothing up)
  const stars = Array.from({ length: 17 }, (_, i) => {
    const a = i * 0.83 + 0.25 * Math.sin(i * 5.1);
    const r = 0.24 + 0.052 * i + 0.05 * Math.sin(i * 2.7);
    return [r * Math.cos(a), r * Math.sin(a)];
  });
  return { stars, lines: stars.slice(1).map((_, i) => [i, i + 1]).filter(([i]) => i % 6 !== 4) };
})();

const GATE = {
  // (three rings of stars, none closed)
  ...(() => {
    const stars = [];
    const lines = [];
    for (const [n, r, from] of [[5, 0.27, 0.4], [7, 0.55, 1.7], [9, 0.86, 3.3]]) {
      for (let i = 0; i < n; i++) {
        const a = from + (i * 5.4) / n;
        stars.push([r * Math.cos(a), r * Math.sin(a)]);
        if (i) lines.push([stars.length - 2, stars.length - 1]);
      }
    }
    return { stars, lines };
  })(),
};
const GOAT = {
  stars: [[-0.62, 0.86], [-0.46, 0.55], [-0.2, 0.42], [0.18, 0.44], [0.44, 0.58], [0.66, 0.9], [-0.58, 0.05], [0.56, 0.02], [0, 0.08], [-0.42, -0.42], [-0.14, -0.86], [0.16, -0.5], [0.4, -0.9], [-0.52, -0.95]],
  lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [2, 8], [3, 8], [1, 6], [4, 7], [6, 9], [9, 13], [8, 10], [8, 11], [7, 12], [6, 8], [8, 7]],
};
const UBBO_SATHLA = {
  stars: [[-0.7, 0.1], [-0.35, 0.42], [0.1, 0.5], [0.52, 0.3], [0.7, -0.12], [0.3, -0.42], [-0.18, -0.5], [-0.56, -0.3], [0.02, 0.04]],
  lines: [[0, 1], [2, 3], [3, 4], [5, 6], [7, 0], [8, 2], [8, 5]],
};
const TULZSCHA = {
  stars: [[0, -0.9], [-0.16, -0.5], [0.15, -0.42], [-0.13, 0], [0.18, 0.12], [-0.3, 0.55], [0.02, 0.9], [0.32, 0.6]],
  lines: [[0, 1], [0, 2], [1, 3], [2, 4], [3, 5], [3, 6], [4, 6], [4, 7]],
};
const ABHOTH = {
  stars: [[-0.78, -0.12], [-0.4, 0.14], [0.05, 0.22], [0.48, 0.12], [0.8, -0.14], [0.42, -0.4], [-0.08, -0.48], [-0.5, -0.38], [-1.08, 0.1], [1.05, 0.12], [-0.2, -0.78]],
  lines: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0], [0, 8], [4, 9], [6, 10]],
};
const NYARLATHOTEP = {
  stars: [[0, 0.95], [-0.1, 0.62], [0.11, 0.6], [-0.17, 0.1], [0.16, 0.08], [-0.2, -0.9], [0.22, -0.93], [0.4, -0.12]],
  lines: [[0, 1], [0, 2], [1, 3], [2, 4], [3, 5], [4, 6], [2, 7]],
};

/** Level, `degrees` round to the right from Cthulhu (`y`: up a little). */
const round = (degrees, y = 0) => [Math.sin((degrees * Math.PI) / 180), y, -Math.cos((degrees * Math.PI) / 180)];
/** Where they are, in the void's frame (five in a ring, one overhead, one below): looked at along `ahead`, `up` up (`size`: the tangent their measure is one of; `y`: their name's height in it). */
const GODS = [
  { name: 'C’THULHU', figure: CTHULHU, ahead: [0, 0, -1], up: [0, 1, 0], size: SIZE[0], y: -0.74 },
  { name: 'AZATHOTH', figure: AZATHOTH, ahead: [0, 1, 0], up: [0, 0, 1], size: 0.62, y: -0.79 },
  { name: 'YOG-SOTHOTH', figure: GATE, ahead: round(78), up: [0, 1, 0], size: 0.5, y: -1.02 },
  { name: 'SHUB-N’GGURATH', figure: GOAT, ahead: round(-78), up: [0, 1, 0], size: 0.45, y: -1.13 },
  { name: 'UBBO-SATH’LA', figure: UBBO_SATHLA, ahead: [0, -1, 0], up: [0, 0, -1], size: 0.55, y: -0.92 },
  { name: 'TUL’ZSCHA', figure: TULZSCHA, ahead: round(-147), up: [0, 1, 0], size: 0.5, y: -1.08 },
  { name: 'AB’HOTH', figure: ABHOTH, ahead: round(147), up: [0, 1, 0], size: 0.42, y: -0.95 },
  { name: 'NYARLAT’HOTEP', figure: NYARLATHOTEP, ahead: round(46, 0.14), up: [0, 1, 0], size: 0.2, y: -1.25 },
];
const STALKER = GODS.length - 1; // (the last of them...)
const STALKS = [0.17, 0.42]; // ...how big he is, the first time and the last
const NEARER = 0.035; // ...each time he's moved
const UNSEEN = Math.cos((62 * Math.PI) / 180); // (this far off the view's middle, he may)
const PLACES = [round(46, 0.14), round(-46, 0.09), round(-112, 0.18), round(180, 0.1), round(113, 0.07)]; // (between the others)

// Smooth noise, its lattice worked out once into a texture LATTICE points a side (repeating): worked out in the shader, the gods took
// half a minute to compile, and most of a frame to draw.
const LATTICE = 128;
function lattice() {
  const f = Math.fround;
  const part = Array.from({ length: LATTICE }, (_, i) => {
    const v = f((i < LATTICE / 2 ? i : i - LATTICE) * 0.3183099 + 0.1);
    return f((v - Math.floor(v)) * 17);
  });
  const data = new Uint16Array(LATTICE ** 3);
  let at = 0;
  for (const z of part) for (const y of part) for (const x of part) {
    const v = f(f(f(x * y) * z) * f(f(x + y) + z));
    data[at++] = THREE.DataUtils.toHalfFloat(v - Math.floor(v));
  }
  const texture = new THREE.Data3DTexture(data, LATTICE, LATTICE, LATTICE);
  Object.assign(texture, { format: THREE.RedFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true });
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  return texture;
}

const NOISE = /* glsl */ `
  uniform highp sampler3D lattice;
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return textureLod(lattice, (i + f + 0.5) / ${LATTICE}.0, 0.0).r;
  }
  float fbm(vec3 p, int octaves) {
    float sum = 0.0, by = 0.5;
    for (int i = 0; i < octaves; i++) { sum += by * noise(p); p = p.yzx * 2.03 + 7.1; by *= 0.5; }
    return sum;
  }`;

// (the shader's `seen`, for the god called `name`)
function seen(name) {
  const { ahead, up, size } = GODS.find((god) => god.name === name);
  const z = new THREE.Vector3(...ahead).normalize();
  const x = new THREE.Vector3().crossVectors(z, new THREE.Vector3(...up)).normalize();
  const y = new THREE.Vector3().crossVectors(x, z);
  return `seen(d, ${[x, y, z].map((v) => `vec3(${v.toArray().map((n) => n.toFixed(5)).join(', ')})`).join(', ')}, ${size.toFixed(3)})`;
}

// a face of the cube: `vDir`'s frame has Cthulhu along -z, up y, and Azathoth along it
const FACE_FRAGMENT = /* glsl */ `
  uniform float time;
  uniform float size;
  uniform float eyes;
  uniform mat3 stalker; // (Nyarlathotep's right, up and ahead)
  uniform float stalks;
  varying vec3 vDir;
  ${NOISE}
  float ellipse(vec2 p, vec2 c, vec2 r) { return (length((p - c) / r) - 1.0) * min(r.x, r.y); }
  float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }

  // the distance to his outline, over 0 outside it: head, shoulders, and what hangs from the face
  float body(vec2 p) {
    float d = ellipse(p, vec2(0.0, 0.42), vec2(0.33, 0.36));
    d = smin(d, ellipse(p, vec2(0.0, 0.14), vec2(0.27, 0.22)), 0.18);
    d = smin(d, ellipse(p, vec2(0.0, -1.05), vec2(1.0, 0.66)), 0.3);
    for (int i = 0; i < 9; i++) {
      float k = float(i) - 4.0;
      float s = clamp((0.08 - p.y) / (0.62 + 0.16 * sin(k * 2.4)), 0.0, 1.0);
      float x = k * (0.055 + 0.06 * s) + s * (0.1 * sin(5.0 * s - time * 0.35 + k * 1.7) + 0.05 * sin(9.0 * s + time * 0.23 + k * 3.1));
      float along = max(p.y - 0.08, -0.54 - 0.16 * sin(k * 2.4) - p.y);
      d = smin(d, max(abs(p.x - x) * 0.85 - mix(0.05, 0.008, s), along), 0.035);
    }
    return d;
  }
  // his wings, too big for the rest: ragged below
  float wings(vec2 p) {
    float x = abs(p.x);
    float beat = 0.05 * sin(time * 0.11);
    float top = 0.52 + beat - 0.9 * (x - 1.05) * (x - 1.05);
    float under = -0.62 + 0.75 * smoothstep(0.5, 1.6, x) - 0.16 * abs(sin(x * 7.5));
    return smoothstep(0.0, 0.16, top - p.y) * smoothstep(0.0, 0.2, p.y - under) * smoothstep(0.2, 0.5, x) * smoothstep(1.75, 1.3, x);
  }

  /** d as looked at along ahead, in the measure by; z: how much of it's there, none toward the sides. */
  vec3 seen(vec3 d, vec3 right, vec3 up, vec3 ahead, float by) {
    float z = dot(d, ahead);
    return vec3(vec2(dot(d, right), dot(d, up)) / max(z, 0.05) / by, smoothstep(0.55, 0.78, z));
  }

  // gates within gates, and something past the last
  vec3 gate(vec2 p, vec3 warp, float mist) {
    vec3 col = vec3(0.0);
    p += 0.34 * (warp.xy - 0.44) + 0.07 * (vec2(noise(vec3(p * 4.0, time * 0.05)), noise(vec3(p * 4.0 + 5.0, time * 0.05))) - 0.5);
    float smoke = smoothstep(0.3, 0.7, fbm(vec3(p * 3.4, 11.0 + time * 0.03), 5));
    for (int i = 0; i < 6; i++) {
      float n = float(i);
      vec2 q = p - 0.035 * vec2(sin(time * 0.07 + n * 1.3), cos(time * 0.05 + n * 2.1)) * n;
      float r = length(q) - (0.12 + 0.165 * n) * (1.0 + 0.03 * sin(time * 0.13 - n * 0.9));
      float broken = smoothstep(0.32, 0.66, noise(vec3(normalize(q + 1e-4) * 2.2, n * 7.0 + time * 0.03 * (mod(n, 2.0) * 2.0 - 1.0))));
      vec3 oil = 0.5 + 0.5 * cos(6.2831 * (0.9 * length(q) + 0.13 * n + vec3(0.0, 0.33, 0.62)) + time * 0.05);
      col += broken * (0.05 + smoke) * (exp(-pow(r / 0.022, 2.0)) * 0.34 + 0.30 * exp(-abs(r) / 0.075)) * mix(vec3(0.019, 0.025, 0.027), 0.034 * oil, 0.35);
    }
    // (ajar)
    float ajar = 0.012 + 0.016 * smoothstep(-0.6, 1.0, sin(time * 0.09));
    float slit = abs(p.x + 0.02 * sin(p.y * 9.0)) / (ajar * (1.0 - smoothstep(0.0, 0.17, abs(p.y))) + 1e-4);
    col += vec3(0.050, 0.056, 0.044) * (1.0 - smoothstep(0.0, 1.7, slit)) * (1.0 - smoothstep(0.11, 0.155, abs(p.y))) + vec3(0.010, 0.012, 0.012) * exp(-dot(p, p) / 0.02);
    return col * (0.5 + mist);
  }

  // (rgb: light added; a: how dark it is before the haze) a black cloud, horned, on too many legs, its young dropping from it
  vec4 goat(vec2 p, vec3 warp) {
    vec2 q = p + 0.24 * (warp.xy - 0.44) + 0.10 * (vec2(noise(vec3(p * 5.0, time * 0.16)), noise(vec3(p * 5.0 + 9.0, time * 0.16))) - 0.5);
    float cloud = ellipse(q, vec2(0.0, 0.08), vec2(0.6, 0.4)) + 0.20 * (0.5 - fbm(vec3(q * 4.0, time * 0.07), 4));
    for (int i = 0; i < 7; i++) {
      float n = float(i) - 3.0;
      float s = clamp((-0.1 - q.y) / 0.95, 0.0, 1.0);
      float x = n * (0.15 + 0.03 * s) + 0.05 * sin(q.y * 7.0 + n * 2.3 + time * 0.14) + 0.06 * sign(sin(n * 5.0)) * step(0.45, s) * (s - 0.45);
      cloud = smin(cloud, max(abs(q.x - x) - mix(0.055, 0.014, s) - 0.02 * smoothstep(0.93, 1.0, s), max(q.y + 0.1, -1.0 - 0.1 * sin(n * 3.0) - q.y)), 0.07);
    }
    float h = clamp((q.y - 0.38) / 0.52, 0.0, 1.0);
    float horn = abs(abs(q.x) - (0.17 + 0.62 * h - 0.34 * h * h + 0.03 * sin(h * 11.0)));
    cloud = smin(cloud, max(horn - mix(0.05, 0.006, h), max(0.36 - q.y, q.y - 0.92)), 0.06);
    float back = exp(-0.9 * dot(p, p));
    vec3 col = vec3(0.0240, 0.0105, 0.0075) * exp(-pow(cloud / 0.05, 2.0)) * back * smoothstep(0.3, 0.6, warp.z);
    float dark = 1.0 - smoothstep(-0.04, 0.05, cloud);
    for (int i = 0; i < 16; i++) {
      float n = float(i);
      float fall = fract(n * 0.618 + time * (0.010 + 0.008 * fract(n * 0.37)));
      vec2 c = vec2((fract(n * 0.754) - 0.5) * 1.5 * (0.6 + 0.6 * fall) + 0.05 * sin(time * 0.3 + n), -0.05 - 1.25 * fall);
      float w = 0.022 + 0.03 * fract(n * 0.29);
      vec2 e = p - c;
      float there = smoothstep(0.0, 0.15, fall) * smoothstep(1.0, 0.8, fall);
      dark = max(dark, there * (1.0 - smoothstep(0.5, 1.2, length(e / vec2(w, w * 1.3)))));
      // (two points of light each, now and then)
      vec2 g = vec2(abs(e.x) - 0.33 * w, e.y - 0.3 * w) / (0.17 * w);
      col += there * smoothstep(0.1, 0.8, sin(time * 0.35 + n * 2.7)) * exp(-dot(g, g)) * vec3(0.060, 0.026, 0.012);
    }
    return vec4(col, dark);
  }

  // (fbm, its grid turned at every scale: no straight edges where it's cut off at a level)
  float turned(vec3 p) {
    const mat3 m = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
    float sum = 0.0, by = 0.5;
    p = m * p + 3.7;
    for (int i = 0; i < 5; i++) { sum += by * noise(p); p = m * p * 2.03 + 7.1; by *= 0.5; }
    return sum;
  }

  // a green flame, cold: it lights nothing round it, and there's nothing it burns. It goes up, and curls out and over on both sides, coming apart into the haze
  vec4 flame(vec2 p, vec3 warp, float mist) {
    p += 0.20 * (warp.xy - 0.44);
    vec2 own = p;
    p += 0.13 * (vec2(turned(vec3(p * 3.8, time * 0.05)), turned(vec3(p * 3.8 + 11.0, time * 0.05))) - 0.47);
    // (each curl: the column wound round a point beside it, tighter the nearer)
    for (int i = 0; i < 6; i++) {
      float n = float(i), side = mod(n, 2.0) * 2.0 - 1.0;
      vec2 at = vec2(side * (0.30 + 0.075 * n), -0.50 + 0.25 * n) + 0.05 * vec2(sin(time * 0.05 + n * 2.1), cos(time * 0.043 + n * 1.3));
      float wide = 0.20 + 0.045 * n;
      vec2 u = p - at;
      float turn = side * (5.2 + 0.6 * sin(time * 0.06 + n)) * exp(-dot(u, u) / (wide * wide));
      p = at + mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * u;
    }
    float up = smoothstep(-0.95, 1.05, p.y);
    float wide = 0.23 + 0.14 * exp(-9.0 * (p.y + 0.95) * (p.y + 0.95)) + 0.16 * up;
    float x = p.x / wide;
    float rise = time * 0.13;
    float lick = turned(vec3(p.x * 4.2, p.y * 1.8 - rise, time * 0.04));
    float fine = turned(vec3(p.x * 9.0 + 3.0 * lick, p.y * 3.4 - 1.7 * rise, 5.0 + time * 0.05));
    float frayed = turned(vec3(own.x * 6.5, own.y * 4.5 - rise, 15.0 + time * 0.06));
    float d = abs(x) + (1.5 + 1.6 * up) * (0.48 - lick) + 1.1 * (0.48 - fine) + 1.9 * (0.48 - frayed);
    float fire = 1.0 - smoothstep(-0.10, 1.35, d);
    fire *= (0.35 + 0.65 * fire) * smoothstep(-1.2, -0.7, p.y) * smoothstep(1.35, 0.1, p.y + 0.6 * (0.48 - lick)) * (0.75 + 0.5 * mist);
    float hollow = exp(-7.0 * x * x) * smoothstep(0.9, -0.5, p.y) * smoothstep(0.62, 0.4, fine); // (dark at its heart)
    vec3 col = fire * mix(vec3(0.0055, 0.0230, 0.0120), vec3(0.0290, 0.0520, 0.0250), smoothstep(0.40, 0.70, fine) * fire) * (1.0 - 0.7 * hollow);
    return vec4(col, 0.8 * fire);
  }

  // a grey pool, heaving: what it puts out over its edge goes a little way, and mostly doesn't get far
  vec4 pool(vec2 p, vec3 warp) {
    p += 0.16 * (warp.xy - 0.44);
    vec2 q = vec2(p.x, (p.y + 0.12) * 2.1); // (seen from low down)
    float a = atan(q.y, q.x);
    float r = length(q);
    float worn = turned(vec3(q * 2.6, time * 0.03));
    float edge = 0.74 + 0.55 * (turned(vec3(cos(a) * 1.9, sin(a) * 1.9, time * 0.022)) - 0.47);
    // what crawls out: reaching, and drawn back in
    float reach = -1.0;
    for (int i = 0; i < 13; i++) {
      float n = float(i);
      float at = n * 0.4833 + 0.25 * sin(n * 2.7);
      float out_ = 0.05 + 0.36 * (0.5 + 0.5 * sin(time * (0.09 + 0.05 * fract(n * 0.618)) + n * 2.3));
      float off = mod(a - at + 0.75 * sin(r * 7.0 + n * 1.7 + time * 0.13) * (r - 0.6) + 3.1416, 6.2832) - 3.1416;
      float along = (r - edge) / out_;
      float w = 0.085 * (1.0 - 0.9 * clamp(along, 0.0, 1.0)) * (0.7 + 0.6 * noise(vec3(r * 14.0, n * 5.0, time * 0.1)));
      reach = max(reach, min(1.0 - abs(off) * r / w, (1.0 - along) * 6.0));
    }
    float body = max(1.0 - smoothstep(-0.10, 0.07, r - edge), smoothstep(-0.25, 0.75, reach));
    float swell = turned(vec3(q * 3.2 + 1.3 * worn, 8.0 + time * 0.05));
    float ring = 1.0 - abs(2.0 * fract(1.7 * r - time * 0.02 + 1.5 * swell) - 1.0);
    vec3 col = vec3(0.0225, 0.0230, 0.0215) * (0.22 + smoothstep(0.22, 0.62, swell)) * (0.35 + 0.85 * ring * ring) + vec3(0.0230, 0.0230, 0.0210) * smoothstep(0.54, 0.72, swell);
    col *= 0.55 + 0.45 * smoothstep(0.9, 0.1, r);
    col += vec3(0.0065, 0.0066, 0.0060) * exp(-pow((r - edge) / 0.035, 2.0)) * smoothstep(0.4, 0.6, worn);
    // (the haze over it, so what's reaching shows against it)
    vec3 behind = vec3(0.0078, 0.0085, 0.0082) * exp(-1.1 * dot(q, q) * 0.8) * (0.4 + worn);
    return vec4(mix(behind, col, body), max(0.92 * body, 0.6 * exp(-1.4 * dot(p, p))));
  }

  // no shape at all, and slow: something under steam, that starts to be a back, a brow, a hand, and forgets
  vec4 source(vec2 p, vec3 warp, float mist) {
    p += 0.42 * (warp.xy - 0.44);
    float slow = time * 0.018;
    vec2 q = p + 0.5 * (vec2(turned(vec3(p * 1.6, slow)), turned(vec3(p * 1.6 + 9.0, slow))) - 0.47);
    float lumps = turned(vec3(q * 2.3, 3.0 + slow));
    float lay = turned(vec3(q * 5.5 + 2.0 * lumps, 6.0 - slow));
    float d = length(q * vec2(0.80, 1.12)) - 0.74 - 0.75 * (lumps - 0.47) - 0.25 * (lay - 0.47);
    float mass = 1.0 - smoothstep(-0.42, 0.14, d);
    // (lit as if wet, from one side: its own slope)
    float beside = turned(vec3((q + vec2(0.035, -0.045)) * 5.5 + 2.0 * lumps, 6.0 - slow));
    float wet = smoothstep(0.0, 0.11, beside - lay);
    float fold = pow(1.0 - abs(2.0 * lay - 0.94), 9.0);
    vec3 col = vec3(0.0115, 0.0088, 0.0072) * (0.55 + 1.1 * smoothstep(0.3, 0.7, lumps)) + vec3(0.0230, 0.0180, 0.0145) * wet * smoothstep(0.35, 0.6, lumps);
    col *= 1.0 - 0.75 * fold;
    // from deep in it, a dull warmth, coming and going
    col += vec3(0.0200, 0.0065, 0.0035) * smoothstep(0.10, -0.55, d) * pow(smoothstep(0.42, 0.72, turned(vec3(q * 1.9 + 20.0, 2.0 * slow))), 2.0) * (0.6 + 0.4 * sin(time * 0.19));
    float steam = smoothstep(0.36, 0.64, turned(vec3(p.x * 2.4, p.y * 1.7 - time * 0.03, 12.0 + slow)));
    col = mix(col, vec3(0.0088, 0.0092, 0.0090) * (0.5 + mist), 0.93 * steam);
    return vec4(col * mass, mass);
  }

  // a man's shape, or nearly: too tall, too thin, and no face
  vec4 crawling(vec2 p, vec3 warp) {
    p.x += 0.10 * (warp.x - 0.44) + 0.012 * sin(p.y * 6.0 + time * 0.3);
    p.x += 0.05 * (noise(vec3(p * 5.0, time * 0.12)) - 0.5) * smoothstep(0.3, -0.6, p.y);
    float d = ellipse(p, vec2(0.0, 0.76), vec2(0.082, 0.15)); // the head
    d = smin(d, max(abs(p.x) - 0.03, max(0.45 - p.y, p.y - 0.68)), 0.04);
    float w = 0.15 - 0.05 * smoothstep(0.4, -1.0, p.y);
    d = smin(d, max(abs(p.x) - w, p.y - 0.53 + 0.9 * abs(p.x)), 0.06);
    float s = clamp((0.4 - p.y) / 0.95, 0.0, 1.0); // (arms to the knees)
    d = smin(d, max(abs(abs(p.x) - 0.165 - 0.045 * s) - mix(0.027, 0.008, s), max(p.y - 0.4, -0.72 - p.y)), 0.05);
    float dark = (1.0 - smoothstep(-0.02, 0.03, d)) * smoothstep(-1.25, -0.5, p.y + 0.3 * (warp.z - 0.44)); // (no feet: he thins away)
    vec3 col = vec3(0.0110, 0.0095, 0.0070) * exp(-pow(d / 0.03, 2.0)) * smoothstep(0.3, 0.6, warp.y) * smoothstep(-1.1, 0.4, p.y);
    return vec4(col, dark);
  }

  void main() {
    vec3 d = normalize(vDir);
    float t = time * 0.02;
    vec3 warp = vec3(fbm(d * 2.1 + t, 3), fbm(d * 2.1 + 31.0 - t, 3), fbm(d * 2.1 + 67.0, 3));
    float mist = fbm(d * 2.6 + 2.4 * warp + vec3(0.0, t, 0.0), 6);
    float thin = smoothstep(0.38, 0.8, mist);
    vec3 col = mix(vec3(0.0016, 0.0024, 0.0030), vec3(0.0060, 0.0110, 0.0085), thin) * (0.35 + thin);
    col += vec3(0.0085, 0.0035, 0.0105) * smoothstep(0.42, 0.72, warp.y) * mist;

    if (d.z < -0.15) {
      vec2 p = d.xy / -d.z / size;
      float near = smoothstep(-0.15, -0.4, d.z);
      p += 0.2 * (warp.xy - 0.44) + 0.05 * (vec2(noise(d * 16.0 + t * 5.0), noise(d * 16.0 + 40.0 - t * 5.0)) - 0.5);
      p.y -= 0.012 * sin(time * 0.25); // (breathing)
      // what light there is, is behind him
      float back = exp(-1.1 * dot(p - vec2(0.0, 0.1), p - vec2(0.0, 0.1)));
      col += near * (0.25 + 1.5 * thin) * back * vec3(0.0150, 0.0290, 0.0200);
      float shape = body(p);
      float dark = max(1.0 - smoothstep(-0.05, 0.06, shape), 0.72 * wings(p));
      col *= 1.0 - 0.94 * near * dark;
      // his skin, barely: folds, wet where they catch it
      float folds = fbm(vec3(p * 7.0, 3.0 + t), 4);
      col += near * dark * (0.3 + back) * vec3(0.0020, 0.0045, 0.0034) * smoothstep(0.42, 0.7, folds);
      col += near * vec3(0.0050, 0.0105, 0.0072) * exp(-pow(shape / 0.028, 2.0)) * smoothstep(0.35, 0.65, folds) * back;
      // the eyes
      vec2 e = vec2(abs(p.x) - 0.145, p.y - 0.235);
      e = mat2(0.94, -0.34, 0.34, 0.94) * e;
      float lids = eyes * (0.86 + 0.14 * sin(time * 0.4)) * (1.0 - smoothstep(0.985, 0.998, sin(time * 0.31)));
      float slit = length(e / vec2(0.075, 0.004 + 0.034 * lids));
      float glow = exp(-dot(e, e) / 0.012);
      vec2 pupilAt = (e - vec2(0.006 * sin(time * 0.17), 0.0)) / vec2(0.042, 0.0085);
      float pupil = smoothstep(0.35, 1.5, length(pupilAt)); // (flat, an octopus's)
      float veil = smoothstep(0.25, 0.7, fbm(vec3(p * 5.0, 20.0 + 3.0 * t), 4)); // (haze drifting over them)
      col += near * lids * (0.3 + 0.7 * veil) * (vec3(0.105, 0.076, 0.020) * (1.0 - smoothstep(0.1, 1.25, slit)) * (0.06 + 0.94 * pupil) + vec3(0.0085, 0.0062, 0.0018) * glow);
    }
    if (d.y > 0.0) {
      // the daemon sultan: a slow churning about nothing
      vec2 p = vec2(d.x, d.z) / max(d.y, 0.05) / 0.62;
      float near = smoothstep(0.0, 0.35, d.y);
      float r = length(p) + 0.22 * (warp.x - 0.44);
      float a = 1.9 / (r + 0.28) + time * 0.018;
      vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
      float churn = fbm(vec3(q * 2.6 + 1.6 * warp.yz, t * 2.0), 6);
      float ridge = 1.0 - abs(2.0 * fbm(vec3(q * 3.6, 9.0 - t * 2.0), 4) - 0.94);
      float mass = exp(-1.25 * r * r) * smoothstep(0.1, 0.36, r);
      col += near * mass * (vec3(0.036, 0.015, 0.040) * smoothstep(0.34, 0.75, churn) + vec3(0.030, 0.020, 0.0065) * pow(max(ridge, 0.0), 7.0) * churn);
      col *= 1.0 - 0.97 * near * (1.0 - smoothstep(0.06, 0.3, r));
      // eyes, or mouths, that come and go in it
      for (int i = 0; i < 15; i++) {
        float n = float(i);
        float at = n * 2.4 + time * 0.012 * (1.0 + 0.4 * sin(n));
        vec2 c = (0.34 + 0.6 * fract(n * 0.618)) * vec2(cos(at), sin(at));
        vec2 e = mat2(cos(n), -sin(n), sin(n), cos(n)) * (p + 0.16 * (warp.xy - 0.44) - c);
        float lid = smoothstep(0.25, 0.9, sin(time * (0.1 + 0.05 * fract(n * 0.37)) + n * 1.9));
        float w = 0.03 + 0.03 * fract(n * 0.77);
        float in_ = 1.0 - smoothstep(0.0, 1.3, length(e / vec2(w, 0.002 + 0.5 * w * lid)));
        col += near * lid * in_ * vec3(0.030, 0.023, 0.015) * (0.3 + churn) * smoothstep(0.0, 0.55, length(e / vec2(1.0, 0.6)) / w);
      }
    }
    // the others, each only where it is
    vec3 at = ${seen('YOG-SOTHOTH')};
    if (at.z > 0.0) col = col * (1.0 - 0.5 * at.z * exp(-1.5 * dot(at.xy, at.xy))) + at.z * gate(at.xy, warp, thin);
    at = ${seen('SHUB-N’GGURATH')};
    if (at.z > 0.0) {
      col += at.z * (0.2 + thin) * exp(-0.8 * dot(at.xy, at.xy)) * vec3(0.0240, 0.0125, 0.0095);
      vec4 g = goat(at.xy, warp);
      col = col * (1.0 - 0.95 * at.z * g.a) + at.z * g.rgb;
    }
    at = ${seen('UBBO-SATH’LA')};
    if (at.z > 0.0) {
      vec4 g = source(at.xy, warp, thin);
      col = col * (1.0 - 0.95 * at.z * g.a) + at.z * g.rgb;
    }
    at = ${seen('TUL’ZSCHA')};
    if (at.z > 0.0) {
      vec4 g = flame(at.xy, warp, thin);
      col = col * (1.0 - 0.9 * at.z * g.a) + at.z * g.rgb;
    }
    at = ${seen('AB’HOTH')};
    if (at.z > 0.0) {
      vec4 g = pool(at.xy, warp);
      col = col * (1.0 - 0.92 * at.z * g.a) + at.z * g.rgb;
    }
    at = seen(d, stalker[0], stalker[1], stalker[2], stalks);
    if (at.z > 0.0 && abs(at.x) < 0.8 && abs(at.y) < 1.5) {
      col += at.z * (0.35 + thin) * exp(-5.0 * at.x * at.x - 1.3 * at.y * at.y) * vec3(0.0120, 0.0115, 0.0085);
      vec4 g = crawling(at.xy, warp);
      col = col * (1.0 - 0.97 * at.z * g.a) + at.z * g.rgb;
    }
    gl_FragColor = vec4(col, 1.0);
  }`;

const FACE_VERTEX = /* glsl */ `
  uniform int face;
  varying vec3 vDir;
  void main() {
    float s = position.x, t = position.y; // (as a cube texture's faces lie)
    vDir = face == 0 ? vec3(1.0, -t, -s) : face == 1 ? vec3(-1.0, -t, s) : face == 2 ? vec3(s, 1.0, t) : face == 3 ? vec3(s, -1.0, -t) : face == 4 ? vec3(s, -t, 1.0) : vec3(-s, -t, -1.0);
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

const GRAIN = /* glsl */ `
  uniform float turn;
  float grain(vec2 p) {
    vec3 q = fract((p + turn).xyx * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  // (the screen's levels are far apart in the dark: a grain hides their bands)
  vec3 grained(vec3 c, vec2 at) {
    vec3 g = vec3(grain(at), grain(at + 57.3), grain(at + 113.9)) + vec3(grain(at + 171.1), grain(at + 229.7), grain(at + 283.3)) - 1.0;
    return c + g * min(vec3(1.4), 255.0 * c) / 255.0;
  }`;

const ADDED = { transparent: false, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor };
const AT_INFINITY = 'gl_Position.z = gl_Position.w * 0.999999;';

/** A god's stars and the lines between (none but while STARS_SHOWN), `god` as CTHULHU, looking down -z; `u`: the uniforms they share. */
function figure(god, u, order) {
  const group = new THREE.Group();
  if (!STARS_SHOWN) return group;
  const at = god.stars.flatMap(([x, y]) => [x, y, -1]);
  const points = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3)).setAttribute('own', new THREE.Float32BufferAttribute(god.stars.map((_, i) => (i * 0.618) % 1), 1));
  const lines = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(god.lines.flat().flatMap((i) => at.slice(3 * i, 3 * i + 3)), 3));
  const vertex = (body) => `uniform float size; uniform float px; uniform float time; attribute float own; varying float vOwn;
    void main() { vOwn = own; gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy * size, -1.0, 1.0); ${AT_INFINITY} ${body} }`;
  const stars = new THREE.Points(points, new THREE.ShaderMaterial({
    ...ADDED,
    uniforms: u,
    vertexShader: vertex('gl_PointSize = px * (3.5 + 3.5 * own);'),
    fragmentShader: `uniform float shown; uniform float time; varying float vOwn;
      void main() {
        float r = 2.0 * length(gl_PointCoord - 0.5);
        float lit = exp(-5.0 * r * r) * (1.0 - smoothstep(0.8, 1.0, r)) * (0.75 + 0.25 * sin(time * (0.5 + vOwn) + 40.0 * vOwn));
        gl_FragColor = vec4(shown * lit * vec3(0.85, 0.62, 0.42), 1.0);
      }`,
  }));
  const joined = new THREE.LineSegments(lines, new THREE.ShaderMaterial({
    ...ADDED,
    uniforms: u,
    vertexShader: vertex('').replace('attribute float own;', 'const float own = 0.0;'),
    fragmentShader: 'uniform float shown; void main() { gl_FragColor = vec4(shown * vec3(0.105, 0.070, 0.045), 1.0); }',
  }));
  for (const o of [stars, joined]) Object.assign(o, { frustumCulled: false, renderOrder: order });
  group.add(joined, stars);
  return group;
}

/** `text`, thin and widely spaced, under a figure: a mesh `wide` across, its opacity its own. */
function nameplate(text, wide, y, order) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [1024, 128];
  const g = canvas.getContext('2d');
  g.font = '300 60px Georgia, "Times New Roman", serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#d8c3a5';
  const apart = Math.min(92, 980 / text.length); // (a long one closer, and smaller)
  g.font = g.font.replace('60px', `${Math.round(Math.min(60, 1.25 * apart))}px`);
  [...text].forEach((c, i) => g.fillText(c, 512 + (i - (text.length - 1) / 2) * apart, 64));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(wide, wide / 8), new THREE.ShaderMaterial({
    ...ADDED,
    uniforms: { map: { value: map }, shown: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); ${AT_INFINITY} }`,
    fragmentShader: 'uniform sampler2D map; uniform float shown; varying vec2 vUv; void main() { vec4 c = texture2D(map, vUv); gl_FragColor = vec4(shown * c.a * vec3(0.62, 0.52, 0.40), 1.0); }',
  }));
  mesh.position.set(0, y, -1);
  Object.assign(mesh, { frustumCulled: false, renderOrder: order });
  return mesh;
}

const _m = new THREE.Matrix4();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _way = new THREE.Vector3();
const _look = new THREE.Vector3();
const _q = new THREE.Quaternion();
const { smoothstep, lerp } = THREE.MathUtils;

export class TheVoid {
  constructor(order) {
    this.group = new THREE.Group(); // (at the viewer)
    this.group.name = 'theVoid';
    this.group.visible = false;
    this.order = order;
    this.turn = null; // its frame into the stars': set as you come out
    this.time = 0;
    this.looked = 0; // s Cthulhu's been looked at
    this.unseen = 0; // s Nyarlathotep hasn't been
    this.met = 0; // times he's moved
    this.ready = false; // (its shaders)
    this.there = 0; // 0 to 1: how far it's come in since
    this.place = 0; // (of PLACES)
    this.next = 0; // the face to draw next
  }

  /** Its drawing made, the first time it's wanted. */
  make() {
    this.made = true;
    const { order } = this;
    this.target = new THREE.WebGLCubeRenderTarget(FACE, { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    this.lattice = lattice();
    this.faceMaterial = new THREE.ShaderMaterial({ uniforms: { lattice: { value: this.lattice }, face: { value: 0 }, time: { value: 0 }, size: { value: SIZE[0] }, eyes: { value: 0 }, stalker: { value: new THREE.Matrix3() }, stalks: { value: STALKS[0] } }, vertexShader: FACE_VERTEX, fragmentShader: FACE_FRAGMENT, depthTest: false, depthWrite: false });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.faceMaterial);
    this.quad.frustumCulled = false;
    this.flat = new THREE.Camera();
    this.haze = new THREE.Mesh(new THREE.SphereGeometry(1000, 48, 24), new THREE.ShaderMaterial({
      ...ADDED,
      side: THREE.BackSide,
      uniforms: { cube: { value: this.target.texture }, strength: { value: 0 }, turn: { value: 0 } },
      vertexShader: `varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); ${AT_INFINITY} }`,
      fragmentShader: `uniform samplerCube cube; uniform float strength; varying vec3 vAt; ${GRAIN}
        void main() {
          gl_FragColor = vec4(textureCube(cube, vAt).rgb, 1.0);
          #include <colorspace_fragment>
          gl_FragColor.rgb = grained(gl_FragColor.rgb * strength, gl_FragCoord.xy);
        }`,
    }));
    // all there is, from out here
    this.ember = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      ...ADDED,
      uniforms: { strength: { value: 0 }, time: { value: 0 }, turn: { value: 0 } },
      vertexShader: `varying vec2 vAt; void main() { vAt = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); ${AT_INFINITY} }`,
      fragmentShader: `uniform float strength; uniform float time; varying vec2 vAt; ${GRAIN}
        void main() {
          float r = length(vAt);
          float light = 0.75 * exp(-14.0 * r * r) + 0.16 * exp(-3.0 * r * r);
          light *= (1.0 - smoothstep(0.75, 1.0, r)) * (0.9 + 0.1 * sin(time * 0.9));
          gl_FragColor = vec4(grained(strength * light * mix(vec3(0.62, 0.72, 1.0), vec3(1.0, 0.86, 0.66), exp(-7.0 * r * r)), gl_FragCoord.xy), 1.0);
        }`,
    }));
    this.shared = GODS.map((god) => ({ size: { value: god.size }, px: { value: 1 }, time: { value: 0 }, shown: { value: 0 } }));
    this.figures = GODS.map((god, i) => figure(god.figure, this.shared[i], order + 0.2));
    this.names = GODS.map((god) => nameplate(god.name, 0.62, god.y * god.size, order + 0.3));
    this.figures.forEach((f, i) => {
      f.add(this.names[i]);
      this.stand(i, GODS[i].ahead, GODS[i].up);
    });
    this.frame = new THREE.Group();
    this.frame.add(this.haze, ...this.figures);
    for (const [o, k] of [[this.haze, 0], [this.ember, 0.1]]) Object.assign(o, { frustumCulled: false, renderOrder: order + k });
    this.group.add(this.frame, this.ember);
    this.group.traverse((o) => (o.raycast = () => {}));
  }

  /** Its shaders made ready behind the scenes, as you near the edge: they take seconds, and would stop the view. */
  prepare(gl, camera) {
    this.make();
    const [target, face, level] = [gl.getRenderTarget(), gl.getActiveCubeFace(), gl.getActiveMipmapLevel()];
    gl.setRenderTarget(this.target, 0);
    const faces = gl.compileAsync(this.quad, this.flat);
    gl.setRenderTarget(target, face, level);
    const rest = gl.compileAsync(this.group, camera);
    const ready = () => (this.ready = true);
    Promise.all([faces, rest]).then(ready, ready);
  }

  /** God `i` put along `ahead`, `up` up (the void's frame). */
  stand(i, ahead, up) {
    _z.fromArray(ahead).normalize();
    _x.crossVectors(_z, _y.fromArray(up)).normalize();
    _y.crossVectors(_x, _z);
    if (i === STALKER) this.faceMaterial.uniforms.stalker.value.set(_x.x, _y.x, _z.x, _x.y, _y.y, _z.y, _x.z, _y.z, _z.z);
    this.figures[i].quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, _z.negate()));
  }

  /** How near the middle of the view (`_look`) god `i` is: 1, right in it. */
  facing(i) {
    return _look.dot(_way.set(0, 0, -1).applyQuaternion(this.figures[i].quaternion).applyQuaternion(this.frame.quaternion));
  }

  /** Per frame, at the viewer: in Space or not (`shown`), `ly` light years from the Sun, which is `eye` away the other way (the stars' frame); `starsToWorld`; `dpr`, a pixel's size. */
  update(shown, gl, camera, dt, ly, eye, starsToWorld, dpr) {
    if (!shown || ly < SHUT_LY) {
      setOpen(false);
      theVoid.push = 0;
      this.turn = null;
      this.looked = this.met = 0;
    }
    if (shown && inVoid(ly)) setOpen(true); // (a view saved out there)
    const deep = (theVoid.deep = shown ? smoothstep(Math.log10(Math.max(1, ly)), ...COMES_IN) : 0);
    // (the edge, pushed against, is heard before it gives)
    const pushed = performance.now() - theVoid.last < PUSH_GAP_MS ? Math.min(1, theVoid.push / PUSH_S) : 0;
    murmur(Math.max(deep, 0.35 * pushed), smoothstep(this.looked, ...EYES_S) * deep, dt);
    if (shown && ly > SHUT_LY && !this.made) this.prepare(gl, camera);
    this.there = this.ready && deep > 0.002 ? Math.min(1, this.there + Math.min(dt, 0.1) / 2) : 0; // (come in gently, if they were late)
    this.group.visible = this.there > 0;
    if (!this.group.visible) return;
    dt = Math.min(dt, 0.1);
    this.time += dt;
    if (!this.turn) {
      // he's right behind it all, upright as you came out
      _z.copy(eye).normalize();
      _y.set(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(_q)).applyQuaternion(_q.copy(starsToWorld).invert());
      _x.crossVectors(_y, _z);
      if (_x.lengthSq() < 1e-4) _x.set(_z.y, -_z.x, 0.01);
      _x.normalize();
      this.turn = new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(_x, _y.crossVectors(_z, _x), _z));
      this.fresh = 6;
    }
    this.frame.quaternion.multiplyQuaternions(starsToWorld, this.turn);
    camera.getWorldDirection(_look);
    if (deep > 0.5 && this.facing(0) > LOOKED_AT) this.looked += dt;
    else this.looked = Math.max(0, this.looked - 0.3 * dt); // (they close again, slowly)
    const size = lerp(...SIZE, THREE.MathUtils.clamp((Math.log10(ly) - COMES_IN[0]) / (Math.log10(VOID_LY) - COMES_IN[0]), 0, 1));
    const { time } = this;
    // once he's been seen and then hasn't for a while, he's somewhere else: nearer
    if (this.facing(STALKER) > 0.9 && deep > 0.5) this.noticed = true;
    this.unseen = this.noticed && this.facing(STALKER) < UNSEEN ? this.unseen + dt : 0;
    if (this.unseen > 2.5) {
      // (where you aren't looking)
      const free = PLACES.map((_, i) => i).filter((i) => i !== this.place && _look.dot(_way.fromArray(PLACES[i]).normalize().applyQuaternion(this.frame.quaternion)) < UNSEEN);
      if (free.length) {
        this.place = free[Math.floor(free.length * Math.random())];
        this.met++;
        this.unseen = 0;
        this.noticed = false;
        this.stand(STALKER, PLACES[this.place], [0, 1, 0]);
      }
    }
    const stalks = Math.min(STALKS[1], STALKS[0] + NEARER * this.met);

    // the cube, a face a frame (all of them, to begin with)
    const u = this.faceMaterial.uniforms;
    u.time.value = time;
    u.size.value = size;
    u.eyes.value = smoothstep(this.looked, ...EYES_S);
    u.stalks.value = stalks;
    const [target, xr] = [gl.getRenderTarget(), gl.xr.enabled];
    const [face, level] = [gl.getActiveCubeFace(), gl.getActiveMipmapLevel()];
    gl.xr.enabled = false;
    for (let i = this.fresh || 1; i > 0; i--) {
      u.face.value = this.next;
      gl.setRenderTarget(this.target, this.next);
      gl.render(this.quad, this.flat);
      this.next = (this.next + 1) % 6;
    }
    this.fresh = 0;
    gl.setRenderTarget(target, face, level);
    gl.xr.enabled = xr;

    const turn = xr && gl.xr.isPresenting ? (this.haze.material.uniforms.turn.value + 61.7) % 977 : 0;
    this.haze.material.uniforms.strength.value = deep * this.there;
    this.haze.material.uniforms.turn.value = this.ember.material.uniforms.turn.value = turn;

    // the figures' stars, first of all; fainter once what they're of is seen
    this.shared.forEach((s, i) => {
      s.size.value = i === 0 ? size : i === STALKER ? stalks : GODS[i].size;
      s.px.value = dpr;
      s.time.value = time;
      s.shown.value = this.there * smoothstep(deep, 0.15, 0.7) * (i === STALKER ? 0.35 : i ? 0.8 : 1 - 0.55 * u.eyes.value);
    });
    this.names.forEach((name, i) => {
      if (i === 0 || i === STALKER) name.position.y = GODS[i].y * this.shared[i].size.value;
      name.material.uniforms.shown.value = deep * this.there * (i ? smoothstep(this.facing(i), 0.88, 0.97) : smoothstep(this.looked, NAMED_S, NAMED_S + 4));
    });

    // the ember: as big as it is, but always a spark
    _way.copy(eye).normalize().negate().applyQuaternion(starsToWorld);
    this.ember.position.copy(_way).multiplyScalar(100);
    this.ember.lookAt(this.group.getWorldPosition(_look));
    this.ember.scale.setScalar(100 * Math.max(0.028, (2.2 * EMBER_LY) / ly));
    this.ember.material.uniforms.strength.value = smoothstep(deep, 0, 0.6) * 0.55 * this.there;
    this.ember.material.uniforms.time.value = time;
  }

  dispose() {
    murmur(0, 0, 1);
    if (!this.made) return;
    this.target.dispose();
    this.quad.geometry.dispose();
    this.faceMaterial.dispose();
    this.lattice.dispose();
    this.group.traverse((o) => {
      o.geometry?.dispose();
      o.material?.uniforms.map?.value.dispose();
      o.material?.dispose();
    });
  }
}

// What's heard: a drone too low to be sure of, something breathing, and, once in a while, a thin flute, out of tune
let heard = null;
let nextNote = 0;
function murmur(level, awake, dt) {
  if (!heard && level < 0.01) return;
  const s = soundOut();
  if (!s) return;
  const { ctx, out } = s;
  if (!heard) {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(out);
    const low = ctx.createBiquadFilter();
    Object.assign(low, { type: 'lowpass' });
    low.frequency.value = 210;
    low.connect(gain);
    const nodes = [[55, 'sawtooth', 0.35], [58.1, 'sawtooth', 0.28], [82.6, 'sine', 0.5], [110.9, 'triangle', 0.18]].map(([f, type, by]) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.value = f;
      g.gain.value = by;
      o.connect(g).connect(low);
      o.start();
      return o;
    });
    const noise = ctx.createBufferSource();
    noise.buffer = ctx.createBuffer(1, 4 * ctx.sampleRate, ctx.sampleRate);
    const data = noise.buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = 2 * Math.random() - 1;
    noise.loop = true;
    const band = ctx.createBiquadFilter();
    Object.assign(band, { type: 'bandpass' });
    band.frequency.value = 260;
    band.Q.value = 0.8;
    const breath = ctx.createGain();
    breath.gain.value = 0;
    noise.connect(band).connect(breath).connect(gain);
    noise.start();
    heard = { gain, breath, nodes: [...nodes, noise], quiet: 0 };
    nextNote = ctx.currentTime + 6;
  }
  const t = ctx.currentTime;
  heard.gain.gain.setTargetAtTime(0.075 * level, t, 0.6);
  heard.breath.gain.setTargetAtTime((0.25 + 0.5 * awake) * (0.5 + 0.5 * Math.sin(t * 0.9)) ** 2, t, 0.2);
  if (level > 0.6 && t > nextNote) {
    let at = t + 0.05;
    for (let i = 2 + Math.floor(3 * Math.random()); i > 0; i--) {
      const [o, g] = [ctx.createOscillator(), ctx.createGain()];
      const long = 0.5 + 0.9 * Math.random();
      const f = [880, 932, 1047, 1109, 1319, 1397][Math.floor(6 * Math.random())] * (0.985 + 0.03 * Math.random());
      o.frequency.setValueAtTime(f, at);
      o.frequency.linearRampToValueAtTime(f * 0.985, at + long);
      g.gain.setValueAtTime(0.0001, at);
      g.gain.linearRampToValueAtTime(0.0045, at + 0.3 * long);
      g.gain.linearRampToValueAtTime(0.0001, at + long);
      o.connect(g).connect(out);
      o.start(at);
      o.stop(at + long + 0.05);
      at += 0.8 * long;
    }
    nextNote = at + 7 + 14 * Math.random();
  }
  // (gone a while: nothing left running)
  heard.quiet = level < 0.01 ? heard.quiet + dt : 0;
  if (heard.quiet > 4) {
    for (const n of heard.nodes) n.stop();
    heard.gain.disconnect();
    heard = null;
  }
}
