import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { GALACTIC_FROM_SKYBOX, J2000_FROM_GALACTIC, SUN_ANGULAR_RADIUS, fromRaDec, sky, updateSky } from './sky.js';
import { LIT, inView, worldNames } from './labelAim.js';
import { CONSTELLATION_STYLES, FiguresAmongStars, SkyNames, loadConstellations, skyNames } from './constellations.js';
import { ATMOSPHERE_GLSL, RT, altitudeKm, atmosphereUniforms, sunColorFrom } from './atmosphere.js';
import { WGS84_A, WGS84_B } from './geo.js';
import { SKY_MAPS } from './sources.js';
import { CosmicFlows } from './cosmicFlows.js';
import { Quasars } from './quasars.js';
import { SkyMap } from './skyMap.js';
import { TheVoid, theVoid } from './theVoid.js';
import { skyMarkers } from './skyMarkers.js';
import { StarCloud, limitFrom, seenFrom, skyLeft, starScale } from './starCloud.js';
import { getLabelScale } from './places.js';
import { GalaxyCloud } from './galaxyCloud.js';
import { GalaxyModel } from './galaxyModel.js';
import { SKY_LY } from './EarthPose.js';
import { BODIES, EARTH, MOON, SKY, SUN, bodyCentre, bodyToEcef, bodyTurn, planetOf, SUN_SMALL } from './bodies.js';
import { worldPicture } from './worldPictures.js';
import { overhead } from './lighting.js';
import { RINGED, RINGS, RING_SHADOW_GLSL, loadRings, placeRings, ringUniforms, ringsMesh } from './rings.js';
import { EARTH_ORDER } from './earthDepth.js';
import { WIDE_LABEL, WIDE_PARS, bendSprite, isWide, overlay, wideUniforms } from './wideView.js';

// The sky in its place now (see sky.js): the stars (the skybox, turned to
// them), Layers → Constellations (their figures and names), the Sun, the Moon,
// the Earth and the other worlds (bodies.js: each a sphere in its own frame,
// lit by the Sun, a dot once it's smaller than a few pixels), and the air's light (see atmosphere.js): a blue sky by day, sunrise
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
const RETRY_MS = 10000;
const GLOW_DEG = 9; // the Sun's glow reaches this far out
const EARTHSHINE = 0.025; // the Moon's dark side, lit faintly by the Earth

// drawn first (the ground goes over them), in this order
const ORDER = { skybox: -1060, skyMap: -1050, cmb: -1049, theVoid: -1048, galaxy: -1043, starCloud: -1042, lines: -1040, names: -1039, dots: -1030, moonDisc: -1020, air: -1010, sun: -1005, moon: -1000, earth: -1000, worlds: -1000, bodyNames: -999 }; // (the worlds: the furthest first, a hundredth apart, each one's rings just after it)
const RINGS_AT_HOME = EARTH_ORDER.tiles + 5; // (at their planet: over its globe, before the depth's cleared for what's near)
const FIRST = { transparent: false, depthTest: false, depthWrite: false }; // (opaque, so before the ground; blending as set)
const OVER = { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
const AIR_STEPS = 12;
const DAY_HIDES = [6, 0.995]; // the air hides what's behind it by its brightness (luminance) times this, up to this much
const SUN_DIMS = [12.5, 14.6]; // m from it (log10): from here to here its glare goes
const BY_THE_SUN = 2.5 * DEG; // a planet nearer the Sun than this, seen from outside them all, isn't named (they've shrunk together)
const GLOW_IN_AIR = 0.6; // the Sun's glow, under the sky (which has its own, round it)
// The Earth, seen from the Moon: NASA's Blue Marble (day) and Black Marble (night lights), one picture each from GIBS (equirectangular)
const gibsWorld = (layer, w, extra = '') => `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=${layer}&CRS=EPSG:4326&BBOX=-90,-180,90,180&WIDTH=${w}&HEIGHT=${w / 2}&FORMAT=image/jpeg${extra}`;
export const EARTH_DAY_URL = gibsWorld('BlueMarble_ShadedRelief_Bathymetry', 2048);
const EARTH_NIGHT_URL = gibsWorld('VIIRS_Black_Marble', 1024, '&TIME=2016-01-01');
// Layers → Location Markers: the worlds and the Sun named, once they're this small in the sky (an angular radius)
const BODY_NAMED_UNDER = 5 * DEG;
const BODY_NAME_FADE_S = 0.35; // a name's fade in or out, s
const BODY_NAME_DEG = 0.9; // the names' letters' height in the sky
const BODY_NAME_GAP = 0.6 * DEG; // from the body's edge to its name
// every world in the sky, the Earth and the Moon first (their meshes their own), the rest as worldMesh draws them
const SKY_IDS = ['earth', 'moon', 'mercury', 'venus', 'mars', 'phobos', 'vesta', 'ceres', 'jupiter', 'io', 'europa', 'ganymede', 'saturn', 'enceladus', 'uranus', 'neptune', 'pluto', 'charon'];
const BODY_NAMES = ['Earth', 'Moon', 'Sun', ...SKY_IDS.slice(2).map((id) => BODIES[id].name)];
const NAME_IDS = ['earth', 'moon', 'sun', ...SKY_IDS.slice(2)]; // (theirs)
const NAMED_FIRST = ['Sun', 'Earth', 'Jupiter', 'Saturn', 'Venus', 'Mars', 'Mercury', 'Uranus', 'Neptune', 'Pluto', 'Moon', ...BODY_NAMES].map((name) => BODY_NAMES.indexOf(name)).filter((i, k, all) => all.indexOf(i) === k);
const _camTurn = new THREE.Quaternion();
const nameIndex = (k) => (k < 2 ? k : k + 1); // (SKY_IDS' k-th's name: the Sun's is the third)
const SUN_RADIUS = 696.34e6; // m
const DOT_PX = 3.5; // a world's dot, across (CSS px)
const DOT_UNDER_PX = 2.5; // a world's dot shows while its disc is narrower than this (px across), its sphere once wider than DISC_OVER_PX
const DISC_OVER_PX = 1;
const MOON_NAME_APART = 1 * DEG; // a moon's name only once it's this far from its planet in the sky (from the Earth, Jupiter's are huddled round it), or you're in that planet's family

/** A vertex shader's end: at the far plane. */
const AT_INFINITY = /* glsl */ `gl_Position.z = gl_Position.w * ${FAR_DEPTH};`;

/** The figures' lines out among the 3D stars, their ends in light years: from `eye`, `scale` world m a light year. */
const farLineMaterial = () => {
  const m = lineMaterial();
  m.name = 'ConstellationLinesFar';
  Object.assign(m.uniforms, { eye: { value: new THREE.Vector3() }, scale: { value: 1 } });
  m.vertexShader = /* glsl */ `
      uniform vec3 eye;
      uniform float scale;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4((position - eye) * scale, 1.0);
        ${AT_INFINITY}
      }`;
  return m;
};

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

// Billboards (the worlds' names, the Sun): each vertex at a direction (`position`),
// put out by `corner` (rad, across and up the view), so they keep their size
// in the sky and stand upright on the screen.
const BILLBOARD_VERTEX = /* glsl */ `
  attribute vec2 corner;
  varying vec2 vUv;
  varying vec2 vCorner;
  ${WIDE_PARS}
  void main() {
    vUv = uv;
    vCorner = corner;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position * ${RADIUS.toFixed(1)}, 1.0);
    gl_Position.xy += vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * corner * gl_Position.w;
    ${WIDE_LABEL(`(modelViewMatrix * vec4(position * ${RADIUS.toFixed(1)}, 1.0)).xyz`, 'corner * wideLabels.z')}
    ${AT_INFINITY}
  }`;

/** A constellation's name (a location marker's sprite) drawn with the sky: before the air and the ground, at infinity. */
function inTheSky(sprite) {
  const m = sprite.material;
  Object.assign(m, FIRST, OVER);
  m.onBeforeCompile = (shader) => {
    bendSprite(shader);
    shader.vertexShader = shader.vertexShader.replace('#include <fog_vertex>', AT_INFINITY);
  };
  m.customProgramCacheKey = () => 'inTheSky';
  sprite.renderOrder = ORDER.names;
  sprite.frustumCulled = false;
}

/**
 * The constellations' figures and names, in the stars' frame (J2000): empty until `userData.load()`
 * (called while they're wanted; asked again RETRY_MS after a failure), `userData.names` then their names.
 */
function constellationsGroup() {
  const group = new THREE.Group();
  group.name = 'constellations';
  let askAt = 0;
  group.userData.load = () => {
    if (performance.now() < askAt) return;
    askAt = Infinity;
    loadConstellations()
      .then((data) => {
        if (group.userData.gone) return;
        const { names, lines } = data;
        group.userData.data = data;
        const positions = new Float32Array((lines.length / 2) * 3);
        const v = new THREE.Vector3();
        for (let i = 0; i < lines.length / 2; i++) fromRaDec(lines[i * 2] * DEG, lines[i * 2 + 1] * DEG, v).toArray(positions, i * 3);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const figures = new THREE.LineSegments(geometry, lineMaterial());
        figures.frustumCulled = false;
        figures.renderOrder = ORDER.lines;
        group.userData.names = new SkyNames([...names].sort((a, b) => a[3] - b[3]).map(([name, ra, dec, rank]) => ({ name, style: CONSTELLATION_STYLES[rank - 1], at: fromRaDec(ra * DEG, dec * DEG, new THREE.Vector3()).multiplyScalar(RADIUS) })), inTheSky);
        group.userData.figures = figures;
        group.add(figures, group.userData.names.group);
      })
      .catch((e) => {
        askAt = performance.now() + RETRY_MS;
        console.warn('[earth] constellations unavailable:', e?.message ?? e);
      });
  };
  return group;
}

/** The Sky's Location Markers (skyMarkers.js), in the stars' frame: empty until `userData.load()`, as constellationsGroup. */
function markersGroup() {
  const group = new THREE.Group();
  group.name = 'skyMarkers';
  let askAt = 0;
  group.userData.load = () => {
    if (performance.now() < askAt) return;
    askAt = Infinity;
    skyMarkers(RADIUS, inTheSky)
      .then((names) => {
        if (group.userData.gone) return;
        group.userData.names = names;
        group.add(names.group);
      })
      .catch((e) => {
        askAt = performance.now() + RETRY_MS;
        console.warn('[earth] the names in the sky unavailable:', e?.message ?? e);
      });
  };
  return group;
}

/** The skybox on the sky's wall, for the Sky (bodies.js SKY), where you can go nearer it than a background lets you: its picture's own frame. */
function skyboxMesh() {
  const material = new THREE.ShaderMaterial({
    name: 'Skybox',
    uniforms: { map: { value: null }, left: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vAt;
      void main() {
        vAt = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${AT_INFINITY}
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform float left;
      varying vec3 vAt;
      void main() {
        vec3 d = normalize(vAt);
        gl_FragColor = vec4(textureLod(map, vec2(atan(d.z, d.x) / 6.28318531 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5), 0.0).rgb * left, 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.DoubleSide,
    ...FIRST,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(RADIUS, 256, 128), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = ORDER.skybox;
  mesh.raycast = () => {};
  mesh.visible = false;
  return mesh;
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
    uniforms: { tint: { value: new THREE.Color(1, 1, 1) }, glowScale: { value: 1 }, wide: { value: 1 }, discDeg: { value: SUN_ANGULAR_RADIUS / DEG } },
    vertexShader: BILLBOARD_VERTEX,
    fragmentShader: /* glsl */ `
      uniform vec3 tint;
      uniform float glowScale;
      uniform float wide; // (how much of its glare's left round it)
      uniform float discDeg; // (its angular radius: smaller further out)
      varying vec2 vCorner;
      void main() {
        float r = length(vCorner) / ${DEG.toFixed(8)}; // degrees from its centre
        float disc = 1.0 - smoothstep(discDeg * 0.92, discDeg * 1.06, r);
        float glow = 0.55 * exp(-r / 0.35) + wide * (0.14 * exp(-r / 1.6) + 0.04 * exp(-r / 4.5));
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
    uniforms: { map: { value: texture }, overhead, sun: { value: new THREE.Vector3(1, 0, 0) } },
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
      uniform float overhead; // 1: Layers → Lighting: Overhead
      varying vec2 vUv;
      varying vec3 vNormal;
      void main() {
        vec3 albedo = texture2D(map, vUv).rgb;
        float light = max(max(dot(normalize(vNormal), sun), 0.0), overhead);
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
    uniforms: { day: { value: day }, night: { value: night }, overhead, sun: { value: new THREE.Vector3(1, 0, 0) } },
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
      uniform float overhead;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec3 n = normalize(vNormal);
        float mu = max(dot(n, sun), overhead * 2.0 - 1.0);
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
 * Another world, seen from wherever you are (bodies.js): a sphere in its own frame, its picture
 * (worldPictures.js) lit by the Sun, Saturn's rings' shadow on it, its night
 * side dark (hiding the stars behind it). Drawn over the stars, as the Earth is from the Moon.
 */
function worldMesh(id, geometry) {
  const ringed = RINGS[id]?.shadow;
  const material = new THREE.ShaderMaterial({
    name: `Sky-${id}`,
    defines: ringed ? { RINGED: 1 } : {},
    // (its picture asked for the first time it's big enough to see: see pictureOnSight; till then, its colour)
    uniforms: { map: { value: null }, color: { value: new THREE.Color(BODIES[id].color) }, pictured: { value: 0 }, overhead, sun: { value: new THREE.Vector3(1, 0, 0) }, ...(ringed ? { ...ringUniforms(id), sunHere: { value: new THREE.Vector3(1, 0, 0) }, squash: { value: 1 - BODIES[id].flattening } } : {}) },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      #ifdef RINGED
      uniform float squash;
      varying vec3 vAt; // (in the world's frame, in its radii)
      #endif
      void main() {
        #ifdef RINGED
        vAt = vec3(position.x, -position.z, position.y * squash);
        #endif
        vUv = uv;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        ${AT_INFINITY}
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform vec3 color;
      uniform float pictured;
      uniform vec3 sun; // (world)
      uniform float overhead;
      varying vec2 vUv;
      varying vec3 vNormal;
      #ifdef RINGED
      uniform vec3 sunHere; // (in the world's frame)
      varying vec3 vAt;
      ${RING_SHADOW_GLSL}
      #endif
      void main() {
        vec3 albedo = pictured > 0.5 ? texture2D(map, vUv).rgb : color * color; // (the colour's sRGB: roughly linear)
        float light = max(max(dot(normalize(vNormal), sun), 0.0), overhead);
        #ifdef RINGED
        light *= mix(ringShade(vAt, sunHere), 1.0, overhead);
        #endif
        gl_FragColor = vec4(albedo * (1.25 * light + 0.01), 1.0);
        #include <colorspace_fragment>
      }`,
    ...FIRST,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = ORDER.worlds;
  mesh.userData.id = id;
  return mesh;
}

/** A world in the sky's picture (worldPictures.js), asked for once it's shown as a disc: not every world's tiles at the start. */
function pictureOnSight(mesh) {
  const u = mesh.material.uniforms;
  if (!u?.pictured || mesh.userData.asked) return;
  mesh.userData.asked = true;
  const picture = worldPicture(mesh.userData.id);
  u.map.value = picture;
  u.pictured.value = picture ? 1 : 0;
}

/** Every world's dot, while it's too small to see as a disc: a point each (SKY_IDS' order), its colour bodies.js's, its fade an attribute. */
function dotsMesh() {
  const n = SKY_IDS.length;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(SKY_IDS.flatMap((id) => new THREE.Color(BODIES[id].color).toArray()), 3));
  geometry.setAttribute('fade', new THREE.Float32BufferAttribute(new Float32Array(n), 1));
  const material = new THREE.ShaderMaterial({
    name: 'WorldDots',
    uniforms: { size: { value: DOT_PX } },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float fade;
      uniform float size;
      varying vec3 vColor;
      varying float vFade;
      void main() {
        vColor = color;
        vFade = fade;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position * ${RADIUS.toFixed(1)}, 1.0);
        ${AT_INFINITY}
        gl_PointSize = fade > 0.0 ? size : 0.0;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      varying float vFade;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float a = (1.0 - smoothstep(0.55, 1.0, r)) * vFade;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vColor, a);
      }`,
    ...FIRST,
    ...OVER,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = ORDER.dots;
  return points;
}

/**
 * Layers → Location Markers, in the sky: the worlds and the Sun named
 * beside them (a billboard each), once they're
 * small (BODY_NAMED_UNDER) and not behind the body you're at.
 */
function bodyNamesMesh() {
  const rowPx = 64;
  const fontPx = 40;
  const canvas = document.createElement('canvas');
  canvas.width = 320;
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
  geometry.setAttribute('lit', new THREE.Float32BufferAttribute(new Float32Array(n * 4), 1)); // (1: pointed at)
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
    uniforms: { map: { value: texture }, blue: { value: new THREE.Color(LIT) }, ...wideUniforms },
    vertexShader: BILLBOARD_VERTEX.replace('void main() {', 'attribute float fade;\n  attribute float lit;\n  varying float vFade;\n  varying float vLit;\n  void main() {\n    vFade = fade;\n    vLit = lit;'),
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform vec3 blue;
      varying vec2 vUv;
      varying float vFade;
      varying float vLit;
      void main() {
        vec4 t = texture2D(map, vUv);
        t.rgb = mix(t.rgb, t.rgb * blue, vLit); // (its letters white, its edge black)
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
  const l = mesh.geometry.attributes.lit;
  const lit = worldNames.lit.has(NAME_IDS[i]) ? 1 : 0;
  fades[i] = THREE.MathUtils.clamp(fades[i] + (shown ? 1 : -1) * Math.min(0.1, dt) / BODY_NAME_FADE_S, 0, 1);
  const on = fades[i] > 0;
  const [w, h] = mesh.userData.size[i].map((v) => v * getLabelScale());
  const x0 = radius + BODY_NAME_GAP;
  for (let k = 0; k < 4; k++) {
    p.setXYZ(i * 4 + k, dir.x, dir.y, dir.z);
    const right = k === 1 || k === 2;
    const top = k >= 2;
    c.setXY(i * 4 + k, on ? x0 + (right ? w : 0) : 0, on ? (top ? h / 2 : -h / 2) : 0);
    f.setX(i * 4 + k, fades[i]);
    l.setX(i * 4 + k, lit);
  }
  p.needsUpdate = true;
  c.needsUpdate = true;
  f.needsUpdate = true;
  l.needsUpdate = true;
}

const _coveredDir = new THREE.Vector3();
const _coveredTurn = new THREE.Quaternion();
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

const _off = new THREE.Vector3();
const _eyeLy = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _turn = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const _sun = new THREE.Vector3();
const _bg = new THREE.Quaternion();
const _viewer = new THREE.Vector3();
const _rel = new THREE.Vector3();
const _rel2 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _world = new THREE.Vector3();
const _sunDir = new THREE.Vector3();
const _bodySun = new THREE.Vector3();
const _qRing = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _ringAt = new THREE.Vector3();
const _ringScale = new THREE.Vector3();
const _ringMatrix = new THREE.Matrix4();
export const SKYBOX_TO_J2000 = J2000_FROM_GALACTIC.clone().multiply(GALACTIC_FROM_SKYBOX);
const SPHERE_TO_MOON = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0)));

/**
 * `pose`: the Earth's (EarthPose); `stars`: the starry background shows
 * (turn the constellations off with it); `skyMap`: Layers → Sky Map, drawn over the skybox
 * (skyMap.js; `detail`: Layers → Detail; `tileStatus`: Layers → Tile Status, round its tiles); `constellations`: Map →
 * Constellations; `bodies`: the Sun and the Moon show (not over passthrough).
 */
export function SkyLayer({ pose, stars, skyMap = 'milkyWay', detail = 1, tileStatus = false, constellations, stars3d = false, galaxyModel = true, galaxies = true, quasars = true, cosmicFlows = false, cmb = 0, bodies, markers = true }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const things = useMemo(() => {
    const sphere = new THREE.SphereGeometry(1, 48, 24);
    const t = { constellations: constellationsGroup(), markers: markersGroup(), stars: new StarCloud(inTheSky, ORDER.starCloud), galaxy: new GalaxyModel(ORDER.galaxy), galaxies: new GalaxyCloud(inTheSky, ORDER.galaxy), quasars: new Quasars(inTheSky, ORDER.galaxy), flows: new CosmicFlows(ORDER.galaxy), theVoid: new TheVoid(ORDER.theVoid), skybox: skyboxMesh(), sun: sunMesh(), moon: moonMesh(), air: airMesh(), earth: earthMesh(), names: bodyNamesMesh(), dots: dotsMesh(), sphere };
    t.stars.group.add(t.galaxy.mesh, t.galaxies.group, t.quasars.group, t.flows.group); // (Layers → Milky Way Model, round them; Layers → Galaxies, far beyond)
    t.worlds = Object.fromEntries(SKY_IDS.slice(2).map((id) => [id, worldMesh(id, sphere)]));
    t.rings = Object.fromEntries(RINGED.map((id) => [id, ringsMesh(id)]));
    t.meshes = { earth: t.earth, moon: t.moon, ...t.worlds }; // (each world's, SKY_IDS' ids)
    return t;
  }, []);
  const root = useRef(null);
  const backdrop = useRef(null); // (Layers → CMB Brightness: the microwave background, behind all that's in Space)
  const survey = useRef(null); // (the Sky Map's tiles; null: the skybox alone)

  useEffect(() => {
    const map = SKY_MAPS[skyMap];
    if (!stars || !map?.url) return;
    const s = new SkyMap(gl, map, RADIUS, ORDER.skyMap);
    root.current.add(s.group);
    survey.current = s;
    return () => {
      survey.current = null;
      s.dispose();
    };
  }, [gl, skyMap, stars]);

  const cmbOn = cmb > 0 && skyMap !== 'cmb'; // (as the Sky Map, it's there already)
  useEffect(() => {
    if (!cmbOn) return;
    const s = new SkyMap(gl, SKY_MAPS.cmb, RADIUS, ORDER.cmb, true);
    s.group.visible = false;
    root.current.add(s.group);
    backdrop.current = s;
    return () => {
      backdrop.current = null;
      s.dispose();
    };
  }, [gl, cmbOn]);

  useEffect(
    () => () => {
      things.constellations.userData.gone = true;
      skyNames.shown = [];
      worldNames.at = null;
      things.markers.userData.gone = true;
      things.markers.userData.names?.dispose();
      things.stars.dispose();
      things.galaxy.dispose();
      things.galaxies.dispose();
      things.quasars.dispose();
      things.flows.dispose();
      things.theVoid.dispose();
      things.constellations.userData.among?.dispose();
      things.skybox.geometry.dispose();
      things.skybox.material.dispose(); // (its picture the background's)
      things.constellations.userData.names?.dispose();
      things.constellations.traverse((o) => {
        o.geometry?.dispose();
        o.material?.dispose();
      });
      for (const mesh of Object.values(things.worlds)) mesh.material.dispose(); // (their pictures kept: worldPictures.js's, shared)
      things.sphere.dispose();
      for (const mesh of Object.values(things.rings)) {
        mesh.geometry.dispose();
        mesh.material.dispose(); // (their textures kept: rings.js's, shared)
      }
      for (const mesh of [things.sun, things.moon, things.air, things.earth, things.names, things.dots]) {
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

  useEffect(() => overlay(things.names, 1), [things]); // (over a bent view: wideView.js)
  useFrame((state, dt) => {
    updateSky();
    // the stars' frame (J2000) in the world: the Earth's turn (from wherever you are: see EarthPose ecefTurn), after the sky's turn into the Earth's frame now
    const ecefToWorld = pose.ecefTurn(_turn);
    const starsToWorld = _q.multiplyQuaternions(ecefToWorld, sky.stars);
    // the skybox behind (three.js looks a world direction up as the background's rotation, transposed: so, the texture's frame into the world's)
    scene.backgroundRotation.setFromQuaternion(_bg.multiplyQuaternions(starsToWorld, SKYBOX_TO_J2000));
    const camera = gl.xr.isPresenting ? gl.xr.getCamera() : state.camera;
    camera.getWorldPosition(_cam);
    root.current?.position.copy(_cam);
    // in Space, you may be nearer its wall: the stars' ball stands off you so much the other way
    const inSky = pose.body === SKY;
    const off = inSky ? _off.copy(pose.eye).applyQuaternion(pose.q) : _off.set(0, 0, 0); // (world, in its radii)
    // out among the 3D stars, the sky seen from the Sun fades (its place names at once: they're not on the wall, but among them)
    const left = pose.out ? skyLeft(pose.sunDistance) : 1;
    scene.backgroundIntensity = left;
    things.skybox.material.uniforms.left.value = left;
    const skybox = things.skybox;
    skybox.visible = inSky && stars && Boolean(scene.background?.isTexture);
    if (skybox.visible) {
      skybox.material.uniforms.map.value = scene.background;
      skybox.position.copy(off).multiplyScalar(-RADIUS);
      skybox.quaternion.multiplyQuaternions(starsToWorld, SKYBOX_TO_J2000);
    }

    if (survey.current) {
      const { group, map } = survey.current;
      group.quaternion.copy(starsToWorld);
      group.position.copy(off).multiplyScalar(-RADIUS);
      if (map.galactic) group.quaternion.multiply(J2000_FROM_GALACTIC);
      const eyePx = (gl.xr.isPresenting && camera.cameras?.[0]?.viewport?.w) || size.height * dpr;
      survey.current.left.value = left;
      group.visible = left > 0;
      survey.current.setStatus(tileStatus && left > 0.3);
      if (left > 0) survey.current.update(camera, (eyePx / 2) * Math.abs(camera.projectionMatrix.elements[5] || 1), detail);
    }

    if (backdrop.current) {
      const { group, left: light } = backdrop.current;
      group.visible = inSky;
      group.quaternion.copy(starsToWorld).multiply(J2000_FROM_GALACTIC);
      group.position.copy(off).multiplyScalar(pose.out ? 0 : -RADIUS); // (with the sky's wall; out among the stars, round everything)
      light.value = cmb ** 2.2 * (1 - theVoid.deep); // (even steps to the eye)
      if (inSky) backdrop.current.update(camera, 1);
    }

    things.theVoid.update(pose.out && bodies, gl, camera, dt, pose.sunDistance, pose.eye, starsToWorld, gl.xr.isPresenting ? 1.5 : dpr);
    const deep = things.theVoid.group.visible; // (nothing's named out there, but them)

    const c = things.constellations;
    const cloud = things.stars;
    // (at the Sun, on the way out to the 3D stars: they, and the Galaxy, got ready, or all of that at once would stop the view a moment)
    const readying = pose.body === SUN && stars3d && !gl.xr.isPresenting;
    if (readying) {
      cloud.load();
      things.galaxies.load();
      if (things.galaxy.prepare() && cloud.points && things.galaxies.points && (!constellations || c.userData.among) && !things.ready) {
        things.ready = true;
        const seen = things.galaxy.mesh.visible;
        things.galaxy.mesh.visible = true;
        gl.compileAsync(cloud.group, state.camera, scene).catch(() => {});
        things.galaxy.mesh.visible = seen;
      }
    }
    cloud.group.visible = inSky && (stars3d || pose.out);
    // (out among the 3D stars, the figures join them where they are, not on the sky's wall: `among`)
    if ((cloud.group.visible || readying) && constellations) c.userData.load();
    if ((cloud.group.visible || readying) && constellations && cloud.stars && c.userData.data && !c.userData.among) {
      c.userData.among = new FiguresAmongStars(c.userData.data, cloud.stars, farLineMaterial(), ORDER.lines, inTheSky);
      cloud.group.add(c.userData.among.group);
    }
    const among = pose.out && stars && constellations ? c.userData.among : null;
    if (c.userData.among) c.userData.among.group.visible = Boolean(among);
    c.visible = stars && constellations && !among && left > 0.01;
    if (c.userData.figures) c.userData.figures.material.uniforms.opacity.value = LINE_OPACITY * left;
    if (c.userData.names) c.userData.names.fader.dim = left;
    c.quaternion.copy(starsToWorld);
    c.position.copy(off).multiplyScalar(-RADIUS);
    if (c.visible) {
      c.userData.load();
      c.userData.names?.update(camera, (gl.xr.isPresenting && camera.cameras?.[0]?.viewport?.w) || size.height * dpr); // (as the ground's markers: Earth.jsx)
    }

    // in Space, its Location Markers, clear of the constellations' names
    const k = things.markers;
    k.visible = inSky && markers && !pose.out;
    k.quaternion.copy(starsToWorld);
    k.position.copy(c.position);
    if (k.visible) {
      k.userData.load();
      k.userData.names?.loadNearer(pose.skyDistance);
      k.userData.names?.update(camera, (gl.xr.isPresenting && camera.cameras?.[0]?.viewport?.w) || size.height * dpr, pose.skyDistance, c.visible ? c.userData.names : null);
    }

    // in Space, the 3D stars (Layers → Milky Way Stars)
    _eyeLy.copy(pose.eye).multiplyScalar(SKY_LY);
    things.galaxy.update(cloud.group.visible && pose.out && galaxyModel, _eyeLy, starScale(pose), gl.xr.isPresenting);
    if (among) {
      cloud.group.quaternion.copy(starsToWorld);
      among.update(_eyeLy, starScale(pose), camera, (gl.xr.isPresenting && camera.cameras?.[0]?.viewport?.w) || size.height * dpr);
    }
    if (cloud.group.visible) {
      cloud.group.quaternion.copy(starsToWorld);
      cloud.update(pose, camera, (gl.xr.isPresenting && camera.cameras?.[0]?.viewport?.w) || size.height * dpr, gl.xr.isPresenting ? 1.5 : dpr, markers && !deep, among?.group.visible ? among.names : c.visible && left > 0.3 ? c.userData.names : null, things.galaxy.mesh.visible);
      const starNames = cloud.names?.group.visible ? cloud.names : null;
      things.galaxies.update(pose.out && galaxies && theVoid.deep < 0.5, gl.xr.isPresenting, seenFrom(pose), _eyeLy, starScale(pose), pose.sunDistance, limitFrom(seenFrom(pose)), camera, (gl.xr.isPresenting && camera.cameras?.[0]?.viewport?.w) || size.height * dpr, gl.xr.isPresenting ? 1.5 : dpr, markers && !deep, starNames);
    }
    const web = things.galaxies;
    const beyond = cloud.group.visible && pose.out && galaxies && quasars;
    things.quasars.group.visible = false;
    things.flows.update(cloud.group.visible && pose.out && galaxies && cosmicFlows && theVoid.deep < 0.5, gl.xr.isPresenting, seenFrom(pose), _eyeLy, starScale(pose), pose.sunDistance);
    if (beyond) things.quasars.update(true, gl.xr.isPresenting, seenFrom(pose), _eyeLy, starScale(pose), pose.sunDistance, camera, (gl.xr.isPresenting && camera.cameras?.[0]?.viewport?.w) || size.height * dpr, gl.xr.isPresenting ? 1.5 : dpr, markers && !deep, [web.farNames, web.names].flatMap((n) => (n?.group.visible ? n.boxes : [])));
    pose.landmarks = !galaxies ? [] : things.quasars.group.visible ? [...web.landmarks, ...things.quasars.landmarks] : web.landmarks;

    // the air, on the Earth
    const home = pose.body;
    const air = things.air;
    air.visible = bodies && home === EARTH; // (none elsewhere; the Earth's, seen from afar, is in the Earth's own look)
    air.matrix.copy(pose.matrix);
    air.matrixWorldNeedsUpdate = true;

    // where you are (ECEF), and the Sun from there (its direction, and how big it looks: smaller further out)
    bodyToEcef(home, pose.toEcef(_cam, _viewer));
    _rel.copy(sky.sunAt).sub(_viewer);
    const sunDistance = _rel.length();
    _sunDir.copy(_rel).divideScalar(sunDistance);
    _sun.copy(_sunDir).applyQuaternion(ecefToWorld); // (world)
    // (in Space, on its wall: `sunNear`, how far that is)
    const sunNear = inSky ? _sun.sub(off).length() || 1 : 1;
    if (inSky) _sun.divideScalar(sunNear);
    const sunInSky = home.id !== 'sun' || SUN_RADIUS / sunDistance < SUN_SMALL;
    things.sun.visible = bodies && !pose.out && sunInSky; // (at it, once it's a dot; (from out there, one of the stars)
    // its colour: through the air from where you are; its glow less under the sky (the sky has its own)
    const sunMaterial = things.sun.material.uniforms;
    if (inSky) sunMaterial.tint.value.setRGB(1, 1, 1);
    else sunColorFrom(_viewer, sky.sun, sunMaterial.tint.value);
    sunMaterial.glowScale.value = inSky ? 1 : THREE.MathUtils.lerp(1, GLOW_IN_AIR, 1 - THREE.MathUtils.smoothstep(altitudeKm(_viewer), 20, 100));
    // (gone far off, only a star: as it's then drawn among the 3D ones)
    sunMaterial.wide.value = inSky ? 1 : 1 - THREE.MathUtils.smoothstep(Math.log10(sunDistance), ...SUN_DIMS);
    sunMaterial.discDeg.value = Math.max(0.02, Math.asin(Math.min(1, SUN_RADIUS / sunDistance / sunNear)) / DEG);
    // (a name in the sky can be clicked while it's dark enough to see)
    const dark = home !== EARTH || altitudeKm(_viewer) > 100 || (!overhead.value && _viewer.dot(sky.sun) < -0.1 * _viewer.length());
    // (in a bent view, drawn over it: none under the ground, or in daylight)
    for (const g of [c, k]) {
      const names = g.userData.names;
      if (!names) continue;
      names.group.userData.wideHidden = !dark;
      names.covered = home === SKY ? null : (at) => blocked(_viewer, _coveredDir.copy(at).sub(_cam).normalize().applyQuaternion(_coveredTurn.copy(ecefToWorld).invert()), bodyCentre(home), home.radius, Infinity);
    }
    things.names.userData.wideHidden = !dark;
    skyNames.shown = dark ? [...[c, k].flatMap((g) => (g.visible && left > 0.3 && g.userData.names) || []), ...(among?.group.visible ? [among.names] : []), ...(cloud.group.visible && cloud.names?.group.visible ? [cloud.names] : []), ...(cloud.group.visible && things.galaxies.group.visible && things.galaxies.group.visible ? [things.galaxies.farNames, things.galaxies.names, things.quasars.group.visible && things.quasars.names].filter((n) => n && n.group.visible) : [])] : [];
    // (the quad's four corners all at the Sun's direction; `corner` spreads them)
    const p = things.sun.geometry.attributes.position;
    for (let i = 0; i < 4; i++) p.setXYZ(i, _sun.x, _sun.y, _sun.z);
    p.needsUpdate = true;

    // the worlds, seen from where you are (the Moon near enough that that matters: up to a degree), each in its own
    // frame, lit by the Sun as it shines there; the one you're at is the ground, not in the sky
    const pxPerRad = (gl.xr.isPresenting ? 1000 : size.height) / ((state.camera.fov || 60) * DEG);
    const homeCentre = bodyCentre(home);
    const dots = things.dots.geometry.attributes;
    const names = things.names;
    const named = [];
    names.visible = bodies && markers && !pose.out;
    // (the worlds' order: the furthest first, so a moon passes in front of its planet and its rings, or behind)
    const away = SKY_IDS.map((id) => [id, bodyCentre(BODIES[id]).distanceToSquared(_viewer)]).sort((a, b) => b[1] - a[1]);
    away.forEach(([id], i) => (things.meshes[id].renderOrder = ORDER.worlds + i * 0.01));
    SKY_IDS.forEach((id, k) => {
      const body = BODIES[id];
      const mesh = things.meshes[id];
      const centre = bodyCentre(body);
      _rel.copy(centre).sub(_viewer); // (ECEF, m)
      let distance = Math.max(1, _rel.length());
      _dir.copy(_rel).divideScalar(distance); // (ECEF, unit)
      _world.copy(_dir).applyQuaternion(ecefToWorld);
      if (inSky) {
        // (on the Sky's wall, there: as big as that's near)
        const near = _world.sub(off).length() || 1;
        _world.divideScalar(near);
        distance *= near;
      }
      const radius = Math.asin(Math.min(1, body.radius / distance)); // (rad, as seen)
      const shown = bodies && !pose.out && body !== home && !(inSky && body === EARTH); // (the Sky's seen from the Earth)
      const px = 2 * radius * pxPerRad; // (its disc across, px)
      mesh.visible = shown && px > DISC_OVER_PX;
      if (mesh.userData.disc) mesh.userData.disc.visible = mesh.visible;
      if (mesh.visible) {
        pictureOnSight(mesh);
        mesh.position.copy(_world).multiplyScalar(RADIUS);
        mesh.scale.setScalar((RADIUS * body.radius) / distance); // (its true shape: the rings', round it, meet it)
        mesh.scale.y *= 1 - (body.flattening ?? 0); // (y: the sphere's north)
        // its own frame (bodies.js bodyTurn: the Moon's near side toward the Earth's centre, the same as its tiles'), from three's sphere's (longitude 0 along +X, north +Y, longitude -90° +Z)
        mesh.quaternion.multiplyQuaternions(ecefToWorld, bodyTurn(body, _q2)).multiply(SPHERE_TO_MOON);
        mesh.material.uniforms.sun.value.copy(_bodySun.copy(sky.sunAt).sub(centre).normalize().applyQuaternion(ecefToWorld));
        mesh.material.uniforms.sunHere?.value.copy(sky.sunAt).sub(centre).normalize().applyQuaternion(_q2.invert());
        const disc = mesh.userData.disc;
        if (disc) {
          disc.position.copy(mesh.position);
          disc.quaternion.copy(mesh.quaternion);
          disc.scale.copy(mesh.scale);
        }
      }
      // its rings: round it in the sky; at the planet itself, round its globe
      const rings = things.rings[id];
      if (rings) {
        const here = body === home;
        if (here || mesh.visible) loadRings(id);
        rings.visible = (here || mesh.visible) && rings.material.uniforms.ringReady.value > 0;
        if (rings.visible) {
          const turn = bodyTurn(body, _q2);
          if (here) _ringMatrix.copy(pose.matrix).scale(_ringScale.setScalar(body.radius));
          else _ringMatrix.compose(_ringAt.copy(_world).multiplyScalar(RADIUS).add(_cam), _qRing.multiplyQuaternions(ecefToWorld, turn), _ringScale.setScalar((RADIUS * body.radius) / distance));
          placeRings(rings, _ringMatrix, _bodySun.copy(sky.sunAt).sub(centre).normalize().applyQuaternion(turn.invert()));
          rings.renderOrder = here ? RINGS_AT_HOME : mesh.renderOrder + 0.005;
        }
      }
      // its dot, while it's small (fading out as its disc grows)
      dots.position.setXYZ(k, _world.x, _world.y, _world.z);
      dots.fade.setX(k, shown ? 1 - THREE.MathUtils.smoothstep(px, DISC_OVER_PX, DOT_UNDER_PX) : 0);
      // its name (Layers → Location Markers), once small, not behind the body you're at or another's disc; a moon's not while it's huddled by its planet, seen from outside that family
      if (names.visible) {
        const planet = planetOf(body);
        const family = planet && (home === planet || planetOf(home) === planet);
        let huddled = false;
        if (planet && !family) {
          _rel2.copy(bodyCentre(planet)).sub(_viewer).normalize();
          huddled = _rel2.angleTo(_dir) < MOON_NAME_APART;
        }
        named[nameIndex(k)] = { dir: _world.clone(), radius, shown: shown && radius < BODY_NAMED_UNDER && !huddled && !(home.id === 'sun' && distance > sunDistance * 0.5 && _dir.angleTo(_sunDir) < BY_THE_SUN) && !blocked(_viewer, _dir, homeCentre, home.radius, distance) && !SKY_IDS.some((other) => other !== id && things.meshes[other].visible && blocked(_viewer, _dir, bodyCentre(BODIES[other]), BODIES[other].radius, distance)) };
      }
    });
    dots.position.needsUpdate = true;
    dots.fade.needsUpdate = true;
    if (names.visible) {
      named[2] = { dir: _sun, radius: Math.asin(Math.min(1, SUN_RADIUS / sunDistance / sunNear)), shown: sunInSky && (home.id === 'sun' || !blocked(_viewer, _sunDir, homeCentre, home.radius, sunDistance)) };
      // (clear of one another: where two meet, the first in NAMED_FIRST's order)
      _camTurn.setFromRotationMatrix(camera.matrixWorld).invert();
      const boxes = [];
      for (const i of NAMED_FIRST) {
        const m = named[i];
        const at = _rel.copy(m.dir).applyQuaternion(_camTurn);
        if (m.shown && at.z < -0.1) {
          const [w, h] = names.userData.size[i].map((v) => v * getLabelScale());
          const x = at.x / -at.z + m.radius;
          const y = at.y / -at.z;
          const box = { x0: x, x1: x + w + BODY_NAME_GAP, y0: y - h / 2, y1: y + h / 2 };
          if (boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) m.shown = false;
          else boxes.push(box);
        }
        placeName(names, i, m.dir, m.radius, m.shown, dt);
      }
      worldNames.at = (ray) => {
        if (!names.visible || isWide()) return null; // (a bent view: their discs only)
        const to = inView(ray.direction, camera);
        if (!to) return null;
        for (const i of NAMED_FIRST) {
          const at = named[i].shown && inView(named[i].dir, camera);
          if (!at) continue;
          const [w, h] = names.userData.size[i].map((v) => v * getLabelScale());
          const x = to.x - at.x - named[i].radius - BODY_NAME_GAP;
          if (x > 0 && x < w && Math.abs(to.y - at.y) < h / 2) return BODIES[NAME_IDS[i]];
        }
        return null;
      };
    }
  });

  return (
    <>
      <group ref={root}>
        <primitive object={things.skybox} />
        <primitive object={things.constellations} />
        <primitive object={things.markers} />
        <primitive object={things.theVoid.group} />
        <primitive object={things.stars.group} />
        <primitive object={things.sun} />
        <primitive object={things.moon} />
        <primitive object={things.moon.userData.disc} />
        <primitive object={things.earth} />
        {Object.values(things.worlds).map((mesh) => (
          <primitive key={mesh.material.name} object={mesh} />
        ))}
        <primitive object={things.dots} />
        <primitive object={things.names} />
      </group>
      {/* (in the world: its matrix the Earth's pose) */}
      <primitive object={things.air} />
      {Object.values(things.rings).map((mesh) => (
        <primitive key={mesh.name} object={mesh} />
      ))}
    </>
  );
}

/** The Sun's direction in the world (a unit vector), into `out`: for lights; as it shines on the body you're at. */
export const sunInWorld = (pose, out = new THREE.Vector3()) => out.copy(sky.sunAt).sub(bodyCentre(pose.body)).normalize().applyQuaternion(pose.ecefTurn(_turnOut));
const _turnOut = new THREE.Quaternion();
