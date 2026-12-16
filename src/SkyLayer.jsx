import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { GALACTIC_FROM_SKYBOX, J2000_FROM_GALACTIC, MOON_RADIUS, SUN_ANGULAR_RADIUS, fromRaDec, sky, updateSky } from './sky.js';
import { LINES, NAMES } from './constellations.js';
import { ATMOSPHERE_GLSL, RT, altitudeKm, atmosphereUniforms, sunColorFrom } from './atmosphere.js';
import { WGS84_A, WGS84_B } from './geo.js';
import { MOON, bodyToEcef } from './bodies.js';

// The sky in its place now (see sky.js): the stars (the skybox, turned to
// them), Map → Constellations (their figures and names), the Sun and the
// Moon, and the air's light (see atmosphere.js): a blue sky by day, sunrise
// and sunset, none above the air. The stars and the rest at infinity: drawn
// round the viewer on a sphere far enough out that the eyes' separation
// doesn't show. The air on the Earth itself (a shell round it, its far side:
// what's worked out is along each eye's way through it).
//
// All drawn first, before the ground (as opaque things, in their own order,
// not depth-tested), so the Earth and its clouds go over them however coarse
// the depth buffer is, and they never need the far plane moved. The air goes
// over the stars, the Moon's dark disc and the constellations, hiding them
// as it brightens (as the eye, used to the daylight, can't see them); the Sun
// and the Moon's light are added after it.

const DEG = Math.PI / 180;
const RADIUS = 1e5; // m: the sphere they're drawn on, round the viewer
const FAR_DEPTH = '0.999999'; // (in front of the background's 1.0; behind everything else)
const BASE = import.meta.env.BASE_URL;
const MOON_URL = `${BASE}img/moon.jpg`; // NASA SVS CGI Moon Kit (LRO), public domain

const LINE_COLOR = new THREE.Color('#7f9cc8');
const LINE_OPACITY = 0.45;
const LABEL_COLOR = '#a9bfe0';
const LABEL_DEG = 1.0; // a name's height (its letters') in the sky
const LABEL_FONT_PX = 34;
const LABEL_ROW_PX = 48;
const ATLAS = [1024, 2048]; // the names' texture: two columns
const GLOW_DEG = 9; // the Sun's glow reaches this far out
const EARTHSHINE = 0.025; // the Moon's dark side, lit faintly by the Earth

// drawn first (the ground goes over them), in this order
const ORDER = { lines: -1040, names: -1039, moonDisc: -1020, air: -1010, sun: -1005, moon: -1000, earth: -1000, bodyNames: -999 };
const FIRST = { transparent: false, depthTest: false, depthWrite: false }; // (opaque, so before the ground; blending as set)
const OVER = { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
const AIR_STEPS = 12;
const DAY_HIDES = [6, 0.995]; // the air hides what's behind it by its brightness (luminance) times this, up to this much
const GLOW_IN_AIR = 0.6; // the Sun's glow, under the sky (which has its own, round it)
// The Earth, seen from the Moon: NASA's Blue Marble (day) and Black Marble (night lights), one picture each from GIBS (equirectangular)
const gibsWorld = (layer, w, extra = '') => `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=${layer}&CRS=EPSG:4326&BBOX=-90,-180,90,180&WIDTH=${w}&HEIGHT=${w / 2}&FORMAT=image/jpeg${extra}`;
const EARTH_DAY_URL = gibsWorld('BlueMarble_ShadedRelief_Bathymetry', 2048);
const EARTH_NIGHT_URL = gibsWorld('VIIRS_Black_Marble', 1024, '&TIME=2016-01-01');
// Map → Location Markers: the Earth, the Moon and the Sun named, once they're this small in the sky (an angular radius)
const BODY_NAMED_UNDER = 5 * DEG;
const BODY_NAME_FADE_S = 0.35; // a name's fade in or out, s
const BODY_NAME_DEG = 0.9; // the names' letters' height in the sky
const BODY_NAME_GAP = 0.6 * DEG; // from the body's edge to its name
const BODY_NAMES = ['Earth', 'Moon', 'Sun'];

/** A vertex shader's end: at the far plane. */
const AT_INFINITY = /* glsl */ `gl_Position.z = gl_Position.w * ${FAR_DEPTH};`;

const lineMaterial = () =>
  new THREE.ShaderMaterial({
    name: 'ConstellationLines',
    uniforms: { color: { value: LINE_COLOR }, opacity: { value: LINE_OPACITY } },
    vertexShader: /* glsl */ `
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position * ${RADIUS.toFixed(1)}, 1.0);
        ${AT_INFINITY}
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform float opacity;
      void main() {
        gl_FragColor = vec4(color, opacity);
        #include <colorspace_fragment>
      }`,
    ...FIRST,
    ...OVER,
  });

// Billboards (the names, the Sun): each vertex at a direction (`position`),
// put out by `corner` (rad, across and up the view), so they keep their size
// in the sky and stand upright on the screen.
const BILLBOARD_VERTEX = /* glsl */ `
  attribute vec2 corner;
  varying vec2 vUv;
  varying vec2 vCorner;
  void main() {
    vUv = uv;
    vCorner = corner;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position * ${RADIUS.toFixed(1)}, 1.0);
    gl_Position.xy += vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * corner * gl_Position.w;
    ${AT_INFINITY}
  }`;

/** The constellations' names: one quad each, their letters from one canvas. */
function namesMesh() {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = ATLAS;
  const ctx = canvas.getContext('2d');
  ctx.font = `500 ${LABEL_FONT_PX}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.fillStyle = LABEL_COLOR;
  ctx.textBaseline = 'middle';
  const columnW = ATLAS[0] / 2;
  const positions = [];
  const corners = [];
  const uvs = [];
  const index = [];
  const dir = new THREE.Vector3();
  const perPx = (LABEL_DEG * DEG) / LABEL_FONT_PX; // (radians a canvas pixel)
  NAMES.forEach(([name, ra, dec], i) => {
    const column = i % 2;
    const row = Math.floor(i / 2);
    const x0 = column * columnW + 8;
    const y0 = row * LABEL_ROW_PX;
    const w = Math.min(columnW - 16, Math.ceil(ctx.measureText(name).width) + 4);
    ctx.fillText(name, x0 + 2, y0 + LABEL_ROW_PX / 2, columnW - 20);
    fromRaDec(ra * DEG, dec * DEG, dir);
    const hw = (w / 2) * perPx;
    const hh = (LABEL_ROW_PX / 2) * perPx;
    const base = positions.length / 3;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      positions.push(dir.x, dir.y, dir.z);
      corners.push(sx * hw, sy * hh);
      uvs.push((x0 + (sx > 0 ? w : 0)) / ATLAS[0], 1 - (y0 + (sy > 0 ? 0 : LABEL_ROW_PX)) / ATLAS[1]);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('corner', new THREE.Float32BufferAttribute(corners, 2));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.ShaderMaterial({
    name: 'ConstellationNames',
    uniforms: { map: { value: texture } },
    vertexShader: BILLBOARD_VERTEX,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      varying vec2 vUv;
      void main() {
        vec4 t = texture2D(map, vUv);
        if (t.a < 0.01) discard;
        gl_FragColor = vec4(t.rgb, t.a * 0.85);
        #include <colorspace_fragment>
      }`,
    ...FIRST,
    ...OVER,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = ORDER.names;
  return mesh;
}

/** The constellations' figures and names, in the stars' frame (J2000). */
function constellationsGroup() {
  const group = new THREE.Group();
  group.name = 'constellations';
  const positions = new Float32Array((LINES.length / 2) * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < LINES.length / 2; i++) {
    fromRaDec(LINES[i * 2] * DEG, LINES[i * 2 + 1] * DEG, v);
    positions.set([v.x, v.y, v.z], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const lines = new THREE.LineSegments(geometry, lineMaterial());
  lines.frustumCulled = false;
  lines.renderOrder = ORDER.lines;
  group.add(lines, namesMesh());
  return group;
}

/** The Sun: a disc its true size, and a glow round it (added to what's behind), coloured by the air it's seen through. */
function sunMesh() {
  const g = GLOW_DEG * DEG;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Array(12).fill(0), 3));
  geometry.setAttribute('corner', new THREE.Float32BufferAttribute([-g, -g, g, -g, g, g, -g, g], 2));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const material = new THREE.ShaderMaterial({
    name: 'Sun',
    uniforms: { tint: { value: new THREE.Color(1, 1, 1) }, glowScale: { value: 1 } },
    vertexShader: BILLBOARD_VERTEX,
    fragmentShader: /* glsl */ `
      uniform vec3 tint;
      uniform float glowScale;
      varying vec2 vCorner;
      void main() {
        float r = length(vCorner) / ${DEG.toFixed(8)}; // degrees from its centre
        float disc = 1.0 - smoothstep(${(SUN_ANGULAR_RADIUS / DEG) * 0.92}, ${(SUN_ANGULAR_RADIUS / DEG) * 1.06}, r);
        float glow = 0.55 * exp(-r / 0.35) + 0.14 * exp(-r / 1.6) + 0.04 * exp(-r / 4.5);
        glow *= 1.0 - smoothstep(${GLOW_DEG * 0.7}, ${GLOW_DEG}.0, r);
        // (its disc keeps its brightness as the air dims it, till it's well down: only its colour goes)
        float most = max(tint.r, max(tint.g, tint.b));
        vec3 seen = tint / max(most, 0.05) * smoothstep(0.0, 0.05, most);
        vec3 color = vec3(1.0, 0.97, 0.9) * seen * disc * 1.6 + vec3(1.0, 0.86, 0.62) * tint * glow * glowScale;
        gl_FragColor = vec4(color, 1.0);
      }`,
    ...FIRST,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = ORDER.sun;
  return mesh;
}

/**
 * The Moon: a sphere (its near side, lon 0, toward the Earth), lit by the Sun,
 * so in its phase: its light added over the sky (by day it shows pale through
 * the blue); and its disc, dark, under the sky (hiding the stars behind it).
 */
function moonMesh() {
  const texture = new THREE.TextureLoader().load(MOON_URL);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.ShaderMaterial({
    name: 'Moon',
    uniforms: { map: { value: texture }, sun: { value: new THREE.Vector3(1, 0, 0) } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      void main() {
        vUv = uv;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${AT_INFINITY}
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform vec3 sun; // (world)
      varying vec2 vUv;
      varying vec3 vNormal;
      void main() {
        vec3 albedo = texture2D(map, vUv).rgb;
        float light = max(dot(normalize(vNormal), sun), 0.0);
        gl_FragColor = vec4(albedo * (1.25 * light + ${EARTHSHINE}), 1.0);
        #include <colorspace_fragment>
      }`,
    ...FIRST,
    blending: THREE.AdditiveBlending,
  });
  // (three's sphere: u = 0.5 along +X, the map's longitude 0; +Y north)
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = ORDER.moon;
  const disc = new THREE.Mesh(
    mesh.geometry,
    new THREE.ShaderMaterial({
      name: 'MoonDisc',
      vertexShader: /* glsl */ `
        void main() {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          ${AT_INFINITY}
        }`,
      fragmentShader: /* glsl */ `void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }`,
      ...FIRST,
    }),
  );
  disc.frustumCulled = false;
  disc.renderOrder = ORDER.moonDisc;
  mesh.userData.disc = disc;
  return mesh;
}

/**
 * The Earth, seen from the Moon (or on the way): a sphere in its own frame
 * (ECEF), its day side Blue Marble lit by the Sun, its night side faint city
 * lights, a thin blue rim of air on the lit side. Drawn over the stars, as
 * the Moon is from the Earth.
 */
function earthMesh() {
  const loader = new THREE.TextureLoader().setCrossOrigin('anonymous');
  const day = loader.load(EARTH_DAY_URL);
  day.colorSpace = THREE.SRGBColorSpace;
  day.anisotropy = 4;
  const night = loader.load(EARTH_NIGHT_URL);
  night.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.ShaderMaterial({
    name: 'SkyEarth',
    uniforms: { day: { value: day }, night: { value: night }, sun: { value: new THREE.Vector3(1, 0, 0) } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vUv = uv;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vec4 world = modelMatrix * vec4(position, 1.0);
        vView = normalize(cameraPosition - world.xyz);
        gl_Position = projectionMatrix * viewMatrix * world;
        ${AT_INFINITY}
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D day;
      uniform sampler2D night;
      uniform vec3 sun; // (world)
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec3 n = normalize(vNormal);
        float mu = dot(n, sun);
        float lit = smoothstep(-0.08, 0.12, mu);
        vec3 c = texture2D(day, vUv).rgb * (1.1 * max(mu, 0.0) + 0.04 * lit);
        c += texture2D(night, vUv).rgb * 0.35 * (1.0 - lit);
        // the air's rim, blue, where it's lit
        float edge = pow(1.0 - max(dot(n, normalize(vView)), 0.0), 3.0);
        c += vec3(0.3, 0.5, 1.0) * edge * 0.8 * smoothstep(-0.2, 0.3, mu);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    ...FIRST,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = ORDER.earth;
  return mesh;
}

/**
 * Map → Location Markers, in the sky: the Earth, the Moon and the Sun named
 * beside them (a billboard each, as the constellations' names), once they're
 * small (BODY_NAMED_UNDER) and not behind the body you're at.
 */
function bodyNamesMesh() {
  const rowPx = 64;
  const fontPx = 40;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = rowPx * BODY_NAMES.length;
  const ctx = canvas.getContext('2d');
  ctx.font = `700 ${fontPx}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const widths = BODY_NAMES.map((name, i) => {
    const y = i * rowPx + rowPx / 2;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.lineWidth = 6;
    ctx.strokeText(name, 6, y);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(name, 6, y);
    return Math.ceil(ctx.measureText(name).width) + 12;
  });
  const geometry = new THREE.BufferGeometry();
  const n = BODY_NAMES.length;
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 12), 3));
  geometry.setAttribute('corner', new THREE.Float32BufferAttribute(new Float32Array(n * 8), 2));
  geometry.setAttribute('fade', new THREE.Float32BufferAttribute(new Float32Array(n * 4), 1));
  const uvs = [];
  const index = [];
  BODY_NAMES.forEach((_, i) => {
    const u1 = widths[i] / canvas.width;
    const v0 = 1 - ((i + 1) * rowPx) / canvas.height;
    const v1 = 1 - (i * rowPx) / canvas.height;
    uvs.push(0, v0, u1, v0, u1, v1, 0, v1);
    index.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
  });
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.ShaderMaterial({
    name: 'BodyNames',
    uniforms: { map: { value: texture } },
    vertexShader: BILLBOARD_VERTEX.replace('void main() {', 'attribute float fade;\n  varying float vFade;\n  void main() {\n    vFade = fade;'),
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vec4 t = texture2D(map, vUv);
        t.a *= vFade;
        if (t.a < 0.01) discard;
        gl_FragColor = t;
        #include <colorspace_fragment>
      }`,
    ...FIRST,
    ...OVER,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = ORDER.bodyNames;
  mesh.userData.fade = BODY_NAMES.map(() => 0); // (each name's, 0–1: fading in and out)
  mesh.userData.size = BODY_NAMES.map((_, i) => [(widths[i] / rowPx) * (BODY_NAME_DEG * DEG) * (rowPx / fontPx), BODY_NAME_DEG * DEG * (rowPx / fontPx)]); // (rad: across, up)
  return mesh;
}

/** Body `i`'s name at world direction `dir`, past a disc `radius` (rad) wide, fading in while `shown`, out while not (over `dt` s). */
function placeName(mesh, i, dir, radius, shown, dt) {
  const p = mesh.geometry.attributes.position;
  const c = mesh.geometry.attributes.corner;
  const f = mesh.geometry.attributes.fade;
  const fades = mesh.userData.fade;
  fades[i] = THREE.MathUtils.clamp(fades[i] + (shown ? 1 : -1) * Math.min(0.1, dt) / BODY_NAME_FADE_S, 0, 1);
  const on = fades[i] > 0;
  const [w, h] = mesh.userData.size[i];
  const x0 = radius + BODY_NAME_GAP;
  for (let k = 0; k < 4; k++) {
    p.setXYZ(i * 4 + k, dir.x, dir.y, dir.z);
    const right = k === 1 || k === 2;
    const top = k >= 2;
    c.setXY(i * 4 + k, on ? x0 + (right ? w : 0) : 0, on ? (top ? h / 2 : -h / 2) : 0);
    f.setX(i * 4 + k, fades[i]);
  }
  p.needsUpdate = true;
  c.needsUpdate = true;
  f.needsUpdate = true;
}

/** Whether the ray from `from` along unit `dir` passes through the sphere of `radius` round `centre` (in front) before `reach`. */
function blocked(from, dir, centre, radius, reach) {
  _rel.copy(centre).sub(from);
  const t = _rel.dot(dir);
  if (t <= 0 || t > reach) return false;
  return _rel.lengthSq() - t * t < radius * radius;
}

/**
 * The air: the far side of a shell round the Earth at the atmosphere's top
 * (ECEF, its matrix the Earth's pose), each pixel the light along the eye's
 * way through the air there (premultiplied: over what's behind, hiding it by
 * its brightness).
 */
function airMesh() {
  const geometry = new THREE.SphereGeometry(RT * 1000, 128, 64);
  geometry.scale(1, 1, WGS84_B / WGS84_A); // (an ellipsoid as the Earth's, about its axis: ECEF z)
  const material = new THREE.ShaderMaterial({
    name: 'Air',
    uniforms: { ...atmosphereUniforms },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${AT_INFINITY}
      }`,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE_GLSL}
      varying vec3 vWorld;
      void main() {
        vec3 L, T;
        atmosphere(atmoCamera(), atmoDirection(vWorld - cameraPosition), 1e9, ${AIR_STEPS}, L, T);
        vec3 c = atmoTone(L);
        float hides = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)) * ${DAY_HIDES[0].toFixed(2)}, 0.0, ${DAY_HIDES[1].toFixed(2)});
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
        gl_FragColor.a = hides;
      }`,
    side: THREE.BackSide,
    ...FIRST,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = ORDER.air;
  mesh.raycast = () => {};
  return mesh;
}

const _cam = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const _sun = new THREE.Vector3();
const _bg = new THREE.Quaternion();
const _viewer = new THREE.Vector3();
const _moon = new THREE.Vector3();
const _earth = new THREE.Vector3();
const _earthWorld = new THREE.Vector3();
const _moonDir = new THREE.Vector3();
const _rel = new THREE.Vector3();
const _origin = new THREE.Vector3();
const SKYBOX_TO_J2000 = J2000_FROM_GALACTIC.clone().multiply(GALACTIC_FROM_SKYBOX);
const SPHERE_TO_MOON = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0)));

/**
 * `pose`: the Earth's (EarthPose); `stars`: the starry background shows
 * (turn the constellations off with it); `constellations`: Map →
 * Constellations; `bodies`: the Sun and the Moon show (not over passthrough).
 */
export function SkyLayer({ pose, stars, constellations, bodies, markers = true }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const things = useMemo(() => ({ constellations: constellationsGroup(), sun: sunMesh(), moon: moonMesh(), air: airMesh(), earth: earthMesh(), names: bodyNamesMesh() }), []);
  const root = useRef(null);

  useEffect(
    () => () => {
      things.constellations.traverse((o) => {
        o.geometry?.dispose();
        o.material?.uniforms?.map?.value?.dispose();
        o.material?.dispose();
      });
      for (const mesh of [things.sun, things.moon, things.air, things.earth, things.names]) {
        mesh.geometry.dispose();
        mesh.material.uniforms?.map?.value?.dispose();
        mesh.material.uniforms?.day?.value?.dispose();
        mesh.material.uniforms?.night?.value?.dispose();
        mesh.material.dispose();
      }
      things.moon.userData.disc.material.dispose();
    },
    [things],
  );

  useFrame((state, dt) => {
    updateSky();
    // the stars' frame (J2000) in the world: the Earth's turn (from wherever you are: see EarthPose ecefTurn), after the sky's turn into the Earth's frame now
    const ecefToWorld = pose.ecefTurn(_turn);
    const atMoon = pose.body === MOON;
    const starsToWorld = _q.multiplyQuaternions(ecefToWorld, sky.stars);
    // the skybox behind (three.js looks a world direction up as the background's rotation, transposed: so, the texture's frame into the world's)
    scene.backgroundRotation.setFromQuaternion(_bg.multiplyQuaternions(starsToWorld, SKYBOX_TO_J2000));
    const camera = gl.xr.isPresenting ? gl.xr.getCamera() : state.camera;
    camera.getWorldPosition(_cam);
    root.current?.position.copy(_cam);

    const c = things.constellations;
    c.visible = stars && constellations;
    c.quaternion.copy(starsToWorld);

    // the air, on the Earth
    const air = things.air;
    air.visible = bodies && !atMoon; // (none at the Moon; the Earth's, seen from there, is in the Earth's own look)
    air.matrix.copy(pose.matrix);
    air.matrixWorldNeedsUpdate = true;

    _sun.copy(sky.sun).applyQuaternion(ecefToWorld); // (world)
    things.sun.visible = bodies;
    // its colour: through the air from where you are; its glow less under the sky (the sky has its own)
    bodyToEcef(pose.body, pose.toEcef(_cam, _viewer));
    const sunMaterial = things.sun.material.uniforms;
    sunColorFrom(_viewer, sky.sun, sunMaterial.tint.value);
    sunMaterial.glowScale.value = THREE.MathUtils.lerp(1, GLOW_IN_AIR, 1 - THREE.MathUtils.smoothstep(altitudeKm(_viewer), 20, 100));
    // (the quad's four corners all at the Sun's direction; `corner` spreads them)
    const p = things.sun.geometry.attributes.position;
    for (let i = 0; i < 4; i++) p.setXYZ(i, _sun.x, _sun.y, _sun.z);
    p.needsUpdate = true;

    // the Moon, seen from where you are (it's near enough that that matters: up to a degree)
    const moon = things.moon;
    moon.visible = moon.userData.disc.visible = bodies && !atMoon; // (at the Moon, it's the ground)
    _moon.copy(sky.moon).sub(_viewer); // (ECEF, m)
    const distance = _moon.length();
    _moon.divideScalar(distance).applyQuaternion(ecefToWorld); // (world, a unit vector)
    moon.position.copy(_moon).multiplyScalar(RADIUS);
    moon.scale.setScalar(RADIUS * Math.tan(Math.asin(Math.min(1, MOON_RADIUS / distance))));
    // its own frame (sky.js moonTurn: its near side toward the Earth's centre, the same as its tiles'), from three's sphere's (longitude 0 along +X, north +Y, longitude -90° +Z)
    moon.quaternion.multiplyQuaternions(ecefToWorld, sky.moonTurn).multiply(SPHERE_TO_MOON);
    moon.material.uniforms.sun.value.copy(_sun);
    const disc = moon.userData.disc;
    disc.position.copy(moon.position);
    disc.quaternion.copy(moon.quaternion);
    disc.scale.copy(moon.scale);
    const moonRadius = Math.asin(Math.min(1, MOON_RADIUS / distance));

    // the Earth, from the Moon (at the Earth, it's the ground)
    const earth = things.earth;
    const fromEarth = _viewer.length();
    _earth.copy(_viewer).negate().divideScalar(fromEarth); // (ECEF, unit: toward the Earth's centre)
    const earthRadius = Math.asin(Math.min(1, WGS84_A / fromEarth));
    earth.visible = bodies && atMoon;
    _earthWorld.copy(_earth).applyQuaternion(ecefToWorld);
    earth.position.copy(_earthWorld).multiplyScalar(RADIUS);
    earth.scale.setScalar(RADIUS * Math.tan(earthRadius));
    earth.quaternion.multiplyQuaternions(ecefToWorld, SPHERE_TO_MOON); // (the same sphere's frame into the Earth's: x longitude 0, y north… as the Moon's into its own)
    earth.material.uniforms.sun.value.copy(_sun);

    // their names (Map → Location Markers), once small, and not behind the body you're at
    const names = things.names;
    names.visible = bodies && markers;
    if (names.visible) {
      const homeCentre = atMoon ? sky.moon : _origin;
      const homeR = atMoon ? MOON_RADIUS : WGS84_A;
      const far = 1e13;
      // (directions ECEF, from the viewer)
      _moonDir.copy(sky.moon).sub(_viewer).normalize();
      placeName(names, 0, _earthWorld, earthRadius, earthRadius < BODY_NAMED_UNDER && !(atMoon && blocked(_viewer, _earth, homeCentre, homeR, fromEarth)), dt);
      placeName(names, 1, _moon, moonRadius, moonRadius < BODY_NAMED_UNDER && !(!atMoon && blocked(_viewer, _moonDir, homeCentre, homeR, distance)), dt);
      placeName(names, 2, _sun, SUN_ANGULAR_RADIUS, !blocked(_viewer, sky.sun, homeCentre, homeR, far), dt);
    }
  });

  return (
    <>
      <group ref={root}>
        <primitive object={things.constellations} />
        <primitive object={things.sun} />
        <primitive object={things.moon} />
        <primitive object={things.moon.userData.disc} />
        <primitive object={things.earth} />
        <primitive object={things.names} />
      </group>
      {/* (in the world: its matrix the Earth's pose) */}
      <primitive object={things.air} />
    </>
  );
}

/** The Sun's direction in the world (a unit vector), into `out`: for lights. */
export const sunInWorld = (pose, out = new THREE.Vector3()) => out.copy(sky.sun).applyQuaternion(pose.ecefTurn(_turnOut));
const _turnOut = new THREE.Quaternion();
