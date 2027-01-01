import * as THREE from 'three';
import { SUN, SUN_SMALL } from './bodies.js';
import { worldMap } from './sources.js';
import { TileStatus } from './tileStatus.js';
import { ImageLoads } from './viewLoad.js';
import { SOLAR_MOTIONS, MOVIE_MOST, MOVIE_PX, motionOf, movieTimes, nearestTo, roundTimes, loadBitmap, HAZE_TO, LEVELS, SEEN, featureLists, featureTimes, loadFeatures, measure, paintPicture, pictures, refreshReports, solarNow, viewFromEarth } from './solar.js';
import { keepPicture, keptPicture, keptSlots, trimPictures } from './sunCache.js';
import { MoonPlaces } from './moonPlaces.js';
import { intersectSphere } from './moonGlobe.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, earthDepthUniforms } from './earthDepth.js';

// The Sun when you're there (pose.body: SUN), as WorldGlobe (moonGlobe.js) is another world's ground: a ball wearing the
// latest picture of it (solar.js), put on it as it was seen from the Earth when it was taken, so what's on it stays put
// as it turns (its longitudes are Carrington's). The shading toward its edge is evened out, and the side the Earth can't
// see is as it was last seen, from the older pictures there are (WholeSun), else the picture's average colour: the Sun has no night. What stands off its edge,
// prominences and the corona, is drawn all round: the halo as pictured from the way you look, and what stands out of it in
// the round, before the ball as well as beside it.
//
// Layers → Time-Lapse plays the pictures of the last hours, each put on from where the Earth was then, one fading into
// the next: whichever have come so far, each at its own moment, so the film's there at once and grows finer. Its lengths
// share one store of pictures. Those over a day are from NOAA's archive (sunWorker.js), far apart at first; the Sun's turned under you as they play, the
// side the Earth saw kept where it is now, or it'd go round out of sight. Every picture
// there is of the corona, played or not, shows what stood off the Sun's edge where it was, on the plane it was seen
// in, turning with the Sun: half a turn of them is the whole corona, all round.
//
// Layers → Solar Features: SUVI's own map of what's what says only where each kind is, so it's a mask, softened, and
// what's drawn through it is the Sun as pictured in the light that shows that kind best. A time-lapse of hours plays them
// too, from the maps and pictures of the time; of the 30 days there are no maps.

const PICTURE_S = 240; // a new picture's looked for this often
const REPORTS_S = 300;
const RETRY_S = 30;
const NEAR_MS = 10 * 60e3; // a picture this near a moment stands for it
const HOLD_S = 1.5; // (a film of hours: the last picture shown this much longer; one of days goes straight on)
const TURN = (2 * Math.PI) / (27.2753 * 86400e3); // the Sun's, as the Earth sees it (rad/ms)
const AT_ONCE = 4;
const STATUS = new THREE.Color(1, 1, 1); // Tile Status: the pictures' squares,
const STATUS_SIZE = 5.4; // the outermost this many of the Sun's radii across: the innermost of a great many, just clear of the Sun
const HALF_TURN_MS = (27.2753 / 2) * 86400e3; // the corona's seen edge on, both edges at once: in half a turn, from every angle
const FADE_S = 1.2; // how long pictures take to fade in as they come,
const EASE_MS = 300; // and what's made of many of them to follow (to within 1/e)
const easing = (dt) => 1 - Math.exp((-dt * 1000) / EASE_MS);
// (painted over what's there by the material's blendAlpha)
const EASED = { blending: THREE.CustomBlending, blendSrc: THREE.ConstantAlphaFactor, blendDst: THREE.OneMinusConstantAlphaFactor };
const BEFORE_GLSL = `
    uniform sampler2D mapC; // (as mapA, mapB, a, b and blend, without the pictures fading in)
    uniform sampler2D mapD;
    uniform Frame c0;
    uniform Frame d0;
    uniform float blend0;
    uniform float fade;`;
const VOLUME_STEPS = matchMedia('(pointer: coarse)').matches ? 20 : 40; // how finely the corona's looked through
const ENOUGH = 8; // pictures in half a turn, to do without the rest
const REACH = 1.62; // Sun's radii: how far out the pictures go,
const SHELL = 1.7; // and the ball the halo's drawn on

const FRAME_GLSL = /* glsl */ `
struct Frame { vec3 to; vec3 right; vec3 up; float distance; float focal; float height; };
// where point p (Sun's radii) is in a picture taken from the Earth
vec2 placeIn(Frame f, vec3 p) {
  float k = f.focal / (f.distance - dot(p, f.to));
  return 0.5 + vec2(dot(p, f.right), -dot(p, f.up)) * k;
}`;

// `light` with Solar Features in it: at `at` in their pictures; `aloft`: off the Sun's edge
const FEATURES_GLSL = /* glsl */ `
${['A', 'B'].map((s) => ['features', 'coolLight', 'loopLight', 'holeLight', 'flareLight'].map((k) => `uniform sampler2D ${k}${s};`).join('\n')).join('\n')}
uniform float marksBlend; // (from A's to B's)
// features: cool gas, active regions, holes, flares
vec3 withFeatures(sampler2D features, sampler2D coolLight, sampler2D loopLight, sampler2D holeLight, sampler2D flareLight, vec3 light, vec2 at, float much, bool aloft) {
  if (much <= 0.0) return light;
  vec4 m = smoothstep(0.1, 0.8, 0.5 * (textureLod(features, at, 0.5) + textureLod(features, at, 2.5))) * much;
  vec3 cool = texture2D(coolLight, at).rgb;
  vec3 loops = texture2D(loopLight, at).rgb;
  vec3 flare = texture2D(flareLight, at).rgb;
  if (aloft) light = mix(light, cool * 1.7, m.r);
  else {
    light = mix(light, texture2D(holeLight, at).rgb * vec3(0.4, 0.5, 0.75), 0.8 * m.b);
    light = mix(light, cool * cool * vec3(0.75, 0.5, 0.5), 0.75 * m.r); // (dark threads, seen from above)
  }
  float strung = smoothstep(0.12, 0.7, dot(loops, vec3(0.6, 0.6, 0.2)));
  light = mix(light, max(light * 0.6, loops * 1.35), m.g * strung);
  return light + flare * 1.5 * m.a;
}`;

const surfaceShader = {
  vertexShader: /* glsl */ `
    ${EARTH_DEPTH_PARS}
    varying vec3 vAt;
    void main() {
      vAt = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      ${EARTH_DEPTH}
    }`,
  fragmentShader: /* glsl */ `
    ${FRAME_GLSL}
    uniform sampler2D mapA;
    uniform sampler2D mapB;
    ${BEFORE_GLSL}
    ${FEATURES_GLSL}
    uniform Frame a;
    uniform Frame b;
    uniform Frame fA;
    uniform Frame fB;
    uniform float blend;
    uniform float ready;
    uniform vec2 markEdge; // (how squarely they're seen from: none, all)
    uniform float marked;
    uniform sampler2D whole; // (WholeSun's)
    uniform vec3 average; // (the picture's)
    uniform sampler2D even; // (solar.js measure)
    uniform vec3 tint;
    varying vec3 vAt;
    vec4 look(sampler2D map, Frame v, vec3 n) {
      float z = dot(n, v.to);
      return vec4(texture2D(map, placeIn(v, n * v.height)).rgb * texture2D(even, vec2(z, 0.5)).rgb * tint, smoothstep(${SEEN[0].toFixed(2)}, ${SEEN[1].toFixed(2)}, z));
    }
    vec4 both(vec4 ca, vec4 cb, float k) {
      // (each only so far as it saw this place)
      float wa = ca.a * (1.0 - k);
      float wb = cb.a * k;
      return vec4((ca.rgb * wa + cb.rgb * wb) / max(wa + wb, 1e-4), wa + wb);
    }
    void main() {
      vec3 n = normalize(vAt);
      vec4 c = both(look(mapA, a, n), look(mapB, b, n), blend);
      vec4 past = texture2D(whole, vec2(atan(n.y, n.x) / 6.2831853 + 0.5, asin(clamp(n.z, -1.0, 1.0)) / 3.1415927 + 0.5));
      vec3 unseen = mix(average, pow(past.rgb / max(past.a, 1e-3), vec3(2.2)), past.a);
      vec3 light = mix(unseen, c.rgb, c.a);
      if (fade < 1.0) {
        vec4 was = both(look(mapC, c0, n), look(mapD, d0, n), blend0);
        light = mix(mix(unseen, was.rgb, was.a), light, fade);
      }
      light = mix(unseen, light, ready);
      if (marked > 0.0) light = mix(withFeatures(featuresA, coolLightA, loopLightA, holeLightA, flareLightA, light, placeIn(fA, n * fA.height), marked * smoothstep(markEdge.x, markEdge.y, dot(n, fA.to)), false),
        withFeatures(featuresB, coolLightB, loopLightB, holeLightB, flareLightB, light, placeIn(fB, n * fB.height), marked * smoothstep(markEdge.x, markEdge.y, dot(n, fB.to)), false), marksBlend);
      gl_FragColor = vec4(light, 1.0);
      #include <colorspace_fragment>
    }`,
};

// The corona's halo, all round the Sun (on the inside of a ball, so it's there however near you are), as if on a plane
// through its middle facing you: the two pictures taken nearest the way you look
// (or from just behind, mirrored), one fading into the other. Over the poles, whence there are none, its haze alone.
const coronaShader = {
  vertexShader: /* glsl */ `
    varying vec3 vPass;
    varying vec3 vMiddle;
    varying vec3 vRight;
    varying vec3 vUp;
    void main() {
      vec4 at = modelViewMatrix * vec4(position, 1.0);
      vMiddle = modelViewMatrix[3].xyz / length(modelViewMatrix[0].xyz) * ${SHELL.toFixed(2)};
      vRight = normalize(modelViewMatrix[0].xyz);
      vUp = normalize(modelViewMatrix[1].xyz);
      vPass = at.xyz;
      gl_Position = projectionMatrix * at;
      gl_Position.z = gl_Position.w * 0.99999; // (behind all else there)
    }`,
  fragmentShader: /* glsl */ `
    ${FRAME_GLSL}
    uniform sampler2D mapA;
    uniform sampler2D mapB;
    ${BEFORE_GLSL}
    uniform vec2 side0;
    uniform Frame a;
    uniform Frame b;
    uniform vec2 side; // (1, or -1: seen from behind)
    uniform float blend;
    uniform float ready;
    uniform float pole;
    varying vec3 vPass;
    varying vec3 vMiddle;
    varying vec3 vRight;
    varying vec3 vUp;
    vec2 place(Frame v, vec2 at) { return 0.5 + vec2(at.x, -at.y) * v.focal / v.distance; }
    // (its light; and how much of it's left by the picture's foot, where its name is)
    vec4 around(sampler2D mapA, sampler2D mapB, Frame a, Frame b, vec2 side, float blend, vec2 at, float r) {
      vec2 inA = place(a, at * vec2(side.x, 1.0));
      vec2 inB = place(b, at * vec2(side.y, 1.0));
      vec3 light = max(vec3(0.0), mix(textureLod(mapA, inA, 0.0).rgb, textureLod(mapB, inB, 0.0).rgb, blend) - 0.004);
      if (pole > 0.0) {
        // (the picture's own light, averaged all the way round)
        vec3 haze = vec3(0.0);
        for (int i = 0; i < 24; i++) {
          float turn = (float(i) + 0.5) * 0.2617994;
          haze += textureLod(mapA, place(a, r * vec2(cos(turn), sin(turn))), 0.0).rgb;
        }
        light = mix(light, max(vec3(0.0), haze / 24.0 - 0.004), pole);
      }
      return vec4(light, 1.0 - (1.0 - pole) * smoothstep(0.93, 0.96, inA.y));
    }
    void main() {
      // (how near the Sun's middle the line of sight goes, in its radii: under 1, the ball's behind)
      vec3 way = normalize(vPass);
      float along = dot(vMiddle, way);
      vec3 nearest = way * along - vMiddle;
      float r = length(nearest);
      if (r < 0.95) discard;
      vec2 at = normalize(vec2(dot(nearest, vRight), dot(nearest, vUp))) * r;
      vec4 seen = around(mapA, mapB, a, b, side, blend, at, r);
      if (fade < 1.0) seen = mix(around(mapC, mapD, c0, d0, side0, blend0, at, r), seen, fade);
      vec3 light = seen.rgb;
      // (gone by the picture's edges, and its foot)
      // (and in the midst of it, looking away from the Sun)
      float edge = smoothstep(-0.5, 0.3, along) * smoothstep(0.96, 0.995, r) * (1.0 - smoothstep(${(REACH - 0.22).toFixed(2)}, ${REACH.toFixed(2)}, r)) * seen.a;
      gl_FragColor = vec4(light, 1.0);
      #include <colorspace_fragment>
      gl_FragColor.rgb *= edge * ready;
    }`,
};

// Solar Features beside the Sun: a flat ring about it, square to where they were mapped from, turning with the Sun; there
// from every side (edge on, a line), before the ball and behind it.
const ringShader = {
  vertexShader: /* glsl */ `
    varying vec3 vAt;
    varying vec3 vEye;
    void main() {
      vAt = position;
      vEye = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_Position.z = 0.0; // (it finds the ball itself; and nothing's nearer)
    }`,
  fragmentShader: /* glsl */ `
    ${FRAME_GLSL}
    ${FEATURES_GLSL}
    uniform Frame fA;
    uniform Frame fB;
    uniform float marked;
    varying vec3 vAt;
    varying vec3 vEye;
    vec2 place(Frame v, vec2 at) { return 0.5 + vec2(at.x, -at.y) * v.focal / v.distance; }
    void main() {
      // (behind the ball?)
      vec3 way = vAt - vEye;
      float far = length(way);
      way /= far;
      float along = -dot(vEye, way);
      float near2 = dot(vEye, vEye) - along * along;
      if (near2 < 1.0 && along > 0.0 && along - sqrt(1.0 - near2) < far) discard;
      float r = length(vAt.xy);
      float edge = smoothstep(0.96, 0.995, r) * (1.0 - smoothstep(${(REACH - 0.22).toFixed(2)}, ${REACH.toFixed(2)}, r));
      vec2 inA = place(fA, vAt.xy);
      vec2 inB = place(fB, vAt.xy);
      vec3 light = mix(withFeatures(featuresA, coolLightA, loopLightA, holeLightA, flareLightA, vec3(0.0), inA, marked, true),
        withFeatures(featuresB, coolLightB, loopLightB, holeLightB, flareLightB, vec3(0.0), inB, marked, true), marksBlend);
      vec4 m = mix(textureLod(featuresA, inA, 1.5), textureLod(featuresB, inB, 1.5), marksBlend);
      // (the active regions' glow at the very edge is the surface's: on the ring only a line)
      edge *= mix(smoothstep(1.0, 1.08, r), 1.0, smoothstep(0.1, 0.8, m.r));
      // (its own light and dark kept, over what's behind it dimmed)
      float solid = 0.75 * smoothstep(0.1, 0.8, m.r) * marked;
      light = 1.0 - exp(-light * vec3(0.8, 0.95, 0.95) * mix(0.12, 1.0, smoothstep(0.1, 0.8, m.r))); // (the active regions' loops a faint glow)
      if (max(solid, light.r) * edge < 0.004) discard;
      gl_FragColor = vec4(light, 1.0);
      #include <colorspace_fragment>
      gl_FragColor = vec4(gl_FragColor.rgb, solid) * edge;
    }`,
};

// What stands out of the corona's haze, in the round: a volume about the Sun's axis (across: how far from it; up: along it;
// deep: the way round), each half plane of it from the pictures that saw it at the Sun's edge.
const volumePaint = {
  vertexShader: /* glsl */ `
    varying vec2 vAt;
    void main() {
      vAt = position.xy * 0.5 + 0.5;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D mapA;
    uniform sampler2D mapB;
    uniform sampler2D even;
    uniform vec2 scales; // (a Sun's radius, in each picture's widths; less than 0: on its other edge)
    uniform vec2 weights;
    varying vec2 vAt;
    vec3 standing(sampler2D map, float scale, vec2 p, float out01) {
      vec2 at = 0.5 + vec2(p.x * scale, -p.y * abs(scale));
      vec3 light = texture2D(map, at).rgb;
      float haze = texture2D(even, vec2(out01, 0.5)).a + 0.012;
      return light * smoothstep(1.2, 3.0, dot(light, vec3(0.2126, 0.7152, 0.0722)) / haze);
    }
    void main() {
      vec2 p = vec2(vAt.x, vAt.y * 2.0 - 1.0) * ${HAZE_TO.toFixed(2)};
      float out01 = (length(p) - 1.0) / ${(HAZE_TO - 1).toFixed(2)};
      vec3 light = vec3(0.0);
      if (out01 > -0.04 && out01 < 1.0) light = (standing(mapA, scales.x, p, max(out01, 0.0)) * weights.x + standing(mapB, scales.y, p, max(out01, 0.0)) * weights.y) * smoothstep(1.0, 0.7, out01);
      gl_FragColor = vec4(sqrt(light), 1.0); // (its darks kept finer)
    }`,
};
const VOLUME = [128, 256, 96];

// The volume, looked through to the ball, or out the other side
const volumeShader = {
  vertexShader: /* glsl */ `
    varying vec3 vEye;
    varying vec3 vWay;
    void main() {
      vEye = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz * ${SHELL.toFixed(2)};
      vWay = position * ${SHELL.toFixed(2)} - vEye;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_Position.z = 0.0; // (it finds the ball itself; and nothing's nearer)
    }`,
  fragmentShader: /* glsl */ `
    precision highp sampler3D;
    uniform sampler3D volume;
    uniform float much;
    uniform float steps;
    varying vec3 vEye;
    varying vec3 vWay;
    void main() {
      vec3 way = normalize(vWay);
      float along = -dot(vEye, way);
      float near2 = dot(vEye, vEye) - along * along;
      const float R2 = ${(HAZE_TO * HAZE_TO).toFixed(4)};
      if (near2 >= R2) discard;
      float half1 = sqrt(R2 - near2);
      float from = max(0.0, along - half1);
      float to = along + half1;
      bool over = near2 < 1.0 && along > 0.0;
      if (over) to = along - sqrt(1.0 - near2);
      if (to <= from) discard;
      float step1 = (to - from) / steps;
      float t = from + step1 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      vec3 sum = vec3(0.0);
      for (float i = 0.0; i < steps; i++) {
        vec3 p = vEye + way * t;
        vec3 l = texture(volume, vec3(length(p.xy) / ${HAZE_TO.toFixed(2)}, p.z / ${(2 * HAZE_TO).toFixed(2)} + 0.5, atan(p.y, p.x) / 6.2831853)).rgb;
        sum += l * l * smoothstep(1.0, 1.02, length(p));
        t += step1;
      }
      // (off the edge the halo's there already)
      vec3 light = 1.0 - exp(-sum * step1 * much * (over ? 3.0 : 0.5)); // (over the ball, enough to be seen against it)
      gl_FragColor = vec4(light, 1.0);
      #include <colorspace_fragment>
    }`,
};

// One picture laid out flat (longitude -180° at the left, south at the foot), as much of it as `from`..`to` (how squarely the surface faced the Earth) lets in
const flatShader = {
  vertexShader: /* glsl */ `
    varying vec2 vAt;
    void main() {
      vAt = position.xy;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    ${FRAME_GLSL}
    uniform sampler2D map;
    uniform sampler2D even;
    uniform Frame a;
    uniform vec3 tint;
    uniform vec2 band;
    varying vec2 vAt;
    void main() {
      float lon = vAt.x * 3.1415927;
      float lat = vAt.y * 1.5707963;
      vec3 n = vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
      float z = dot(n, a.to);
      if (z <= band.x) discard;
      vec3 light = texture2D(map, placeIn(a, n * a.height)).rgb * texture2D(even, vec2(z, 0.5)).rgb * tint;
      gl_FragColor = vec4(pow(light, vec3(1.0 / 2.2)), smoothstep(band.x, band.y, z));
    }`,
};
const EDGES = [0.03, 0.3]; // all a picture shows, its stretched edges too,
const MIDDLE = [0.35, 0.65]; // and only what it saw well

/** The Sun's whole surface as at a moment, from every picture there is: each place as last seen well by then, else as next seen. */
const easeShader = {
  vertexShader: /* glsl */ `
    varying vec2 vAt;
    void main() {
      vAt = position.xy * 0.5 + 0.5;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D map;
    varying vec2 vAt;
    void main() { gl_FragColor = texture2D(map, vAt); }`,
};
class WholeSun {
  constructor(renderer, { even, tint }) {
    this.renderer = renderer;
    this.target = new THREE.WebGLRenderTarget(2048, 1024, { depthBuffer: false, wrapS: THREE.RepeatWrapping, generateMipmaps: false });
    this.material = new THREE.ShaderMaterial({ name: 'SunFlat', uniforms: { map: { value: null }, a: { value: frameUniform() }, band: { value: new THREE.Vector2() }, even, tint }, ...flatShader, transparent: true, depthTest: false, depthWrite: false });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.camera = new THREE.Camera();
    // (what's shown: the same, easing after it)
    this.shown = new THREE.WebGLRenderTarget(2048, 1024, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, generateMipmaps: false });
    this.ease = new THREE.Mesh(this.quad.geometry, new THREE.ShaderMaterial({ name: 'SunFlatEase', uniforms: { map: { value: this.target.texture } }, ...easeShader, ...EASED, depthTest: false, depthWrite: false }));
    this.ease.frustumCulled = false;
    this.until = 0; // (ms: till then it's easing)
    this.done = 0; // how many of the pictures were taken by the moment it shows
    this.stale = true;
  }

  paint(frames, band) {
    const u = this.material.uniforms;
    u.band.value.fromArray(band);
    for (const f of frames) {
      u.map.value = f.texture;
      setFrame(u.a.value, f);
      this.renderer.render(this.quad, this.camera);
    }
    u.map.value = null;
  }

  /** As at `at` (ms), of `pictures` (in order): only what's new since painted, unless they've changed (`stale`) or it's gone back. */
  update(pictures, at, dt) {
    let n = pictures.findIndex((f) => f.time > at);
    if (n < 0) n = pictures.length;
    const now = performance.now();
    const same = !this.stale && n === this.done;
    if (!same) this.until = now + EASE_MS * 6;
    if (now > this.until) return;
    const { renderer } = this;
    const was = [renderer.getRenderTarget(), renderer.xr.enabled, renderer.autoClear, renderer.getClearAlpha()];
    renderer.getClearColor(_colour);
    renderer.xr.enabled = false;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.target);
    if (same) ; // (only easing)
    else if (this.stale || n < this.done) {
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      // (those nearest the moment last, so on top, and those before it over those after)
      const order = [...pictures.slice(n).reverse(), ...pictures.slice(0, n)];
      this.paint(order, EDGES);
      this.paint(order, MIDDLE);
    } else this.paint(pictures.slice(this.done, n), MIDDLE);
    this.ease.material.blendAlpha = easing(dt);
    renderer.setRenderTarget(this.shown);
    renderer.render(this.ease, this.camera);
    renderer.setRenderTarget(was[0]);
    renderer.xr.enabled = was[1];
    renderer.autoClear = was[2];
    renderer.setClearColor(_colour, was[3]);
    this.done = n;
    this.stale = false;
  }

  dispose() {
    this.target.dispose();
    this.shown.dispose();
    this.ease.material.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}

// (each uniform its own: the two pictures shown, and how far between, without those fading in)
const before = (blank) => ({ mapC: { value: blank }, mapD: { value: blank }, c0: { value: frameUniform() }, d0: { value: frameUniform() }, blend0: { value: 0 }, fade: { value: 1 } });
const frameUniform = () => ({ to: new THREE.Vector3(1, 0, 0), right: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1), distance: 215, focal: 64, height: 1 });
const setFrame = (into, { view, map }) => {
  into.to.copy(view.to);
  into.right.copy(view.right);
  into.up.copy(view.up);
  into.distance = view.distance;
  into.focal = map.focal / map.px; // (in pictures' widths)
  into.height = map.height;
};

const REGION = { font: '600 12.5px', color: '#ffffff', mark: 'ring' };
const SPOTLESS = { font: '500 12px', color: '#d8dbe4', mark: 'dot' };
const GONE = { font: 'italic 500 12px', color: '#aab2c6', mark: 'dot' };
const ALOFT = { font: '500 12px', color: '#ffb8e2', mark: 'dot' };

/** The sunspot regions' numbers, and the prominences' names. */
class SunPlaces extends MoonPlaces {
  load() {} // (from solar.js, as they come: see set)

  /** For a time-lapse of days: the regions of `days` (solar.js regionDays), each where it was at the moment `follow` is given; `others`: places that only turn with the Sun. */
  setDays(days, others = []) {
    this.set([...days.map(({ name, spots, days: [d] }) => ({ name, lat: d.lat, lon: d.lon, style: spots ? REGION : SPOTLESS })), ...others]);
    for (const f of this.features) f.region = days[f.of];
  }

  follow(at) {
    for (const f of this.features ?? []) {
      if (!f.region) continue;
      const { days, from, to } = f.region;
      f.size = at > from && at < to ? 1e13 : 0; // (0: not there)
      const i = Math.max(0, days.findLastIndex((d) => d.time <= at));
      const [a, b] = [days[i], days[Math.min(days.length - 1, i + 1)]];
      const k = a === b ? 0 : THREE.MathUtils.clamp((at - a.time) / (b.time - a.time), 0, 1);
      f.lat = THREE.MathUtils.lerp(a.lat, b.lat, k) * THREE.MathUtils.DEG2RAD;
      f.lon = (a.lon + ((((b.lon - a.lon) % 360) + 540) % 360 - 180) * k) * THREE.MathUtils.DEG2RAD;
      f.ecef.fromArray(this.body.toCartesian(f.lat, f.lon, 0, [0, 0, 0]));
      f.sprite?.position.copy(f.ecef);
    }
  }

  /** Per frame, as MoonPlaces', the Sun turned by `turned` (rad) under the viewer. */
  turnedUpdate(turned, v, ...rest) {
    this.turned = turned;
    this.group.quaternion.setFromAxisAngle(_z, turned);
    this.update(turned ? { ...v, ecef: v.ecef.clone().applyAxisAngle(_z, -turned) } : v, ...rest);
  }

  /** (Those named already first, so a name stays where it is while there's room.) */
  layout(...args) {
    const named = new Set(this.shown);
    this.features.sort((a, b) => named.has(b) - named.has(a));
    super.layout(...args);
  }

  at(ray) {
    const hit = super.at(ray);
    return hit && this.turned ? { ...hit, lon: hit.lon + this.turned } : hit;
  }

  /** `places`: [{ name, lat, lon (degrees), style, at (Sun's radii, its frame: off its edge) }]. Each its mark, always there, and its name, on whichever side there's room. */
  set(places) {
    for (const f of this.features ?? []) if (f.sprite) this.freeSprite(f);
    this.fader.clear();
    this.shown = [];
    const feature = ({ name, lat, lon, style, at }, of) => {
      const f = { name, lat: (lat ?? 0) * THREE.MathUtils.DEG2RAD, lon: (lon ?? 0) * THREE.MathUtils.DEG2RAD, km: 1e6, size: 1e13, style, of, aloft: Boolean(at), heightKnown: Boolean(at), ecef: new THREE.Vector3(), sprite: null, lastShown: 0 };
      if (at) f.ecef.copy(at).multiplyScalar(this.body.radius);
      else f.ecef.fromArray(this.body.toCartesian(f.lat, f.lon, 0, [0, 0, 0]));
      return f;
    };
    const names = places.flatMap((p, i) => {
      const [right, left] = [false, true].map((left) => feature({ ...p, style: { ...p.style, mark: 'gap', left } }, i));
      Object.assign(left, { other: right, close: true });
      Object.assign(right, { other: left, close: true });
      return [right, left];
    });
    this.features = [...names, ...places.map((p, i) => Object.assign(feature({ ...p, name: '' }, i), { always: true }))];
  }
}

const MARKS = ['features', 'coolLight', 'loopLight', 'holeLight', 'flareLight']; // (Solar Features' textures)

export class SunGlobe {
  constructor(renderer) {
    this.renderer = renderer;
    this.body = SUN;
    this.root = new THREE.Group(); // (the Sun's frame, m; its matrix the pose's)
    this.root.name = 'sun';
    this.root.matrixAutoUpdate = false;
    this.root.visible = false;
    this.maxTerrain = (REACH - 1) * SUN.radius; // (the corona, over the horizon)
    this.blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    this.blank.needsUpdate = true;
    const uniforms = { mapA: { value: this.blank }, mapB: { value: this.blank }, ...Object.fromEntries(MARKS.flatMap((k) => [[`${k}A`, { value: this.blank }], [`${k}B`, { value: this.blank }]])), marksBlend: { value: 0 }, markEdge: { value: new THREE.Vector2(...SEEN) }, a: { value: frameUniform() }, b: { value: frameUniform() }, fA: { value: frameUniform() }, fB: { value: frameUniform() }, blend: { value: 0 }, ready: { value: 0 }, marked: { value: 0 }, whole: { value: this.blank }, average: { value: new THREE.Color() }, even: { value: null }, tint: { value: new THREE.Color(1, 1, 1) }, ...earthDepthUniforms };
    Object.assign(uniforms, before(this.blank));
    this.uniforms = uniforms;
    // (the halo's pictures are its own: see showHalo)
    this.halo = { ...uniforms, ...before(this.blank), side0: { value: new THREE.Vector2(1, 1) }, mapA: { value: this.blank }, mapB: { value: this.blank }, a: { value: frameUniform() }, b: { value: frameUniform() }, blend: { value: 0 }, side: { value: new THREE.Vector2(1, 1) }, pole: { value: 0 } };
    this.even = new THREE.DataTexture(new Float32Array(LEVELS * 4).fill(1), LEVELS, 1, THREE.RGBAFormat, THREE.FloatType);
    this.even.needsUpdate = true;
    uniforms.even.value = this.even;
    this.whole = new WholeSun(renderer, uniforms);
    uniforms.whole.value = this.whole.shown.texture;
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128).rotateX(Math.PI / 2), new THREE.ShaderMaterial({ name: 'SunSurface', uniforms, ...surfaceShader }));
    this.ball.scale.setScalar(SUN.radius);
    this.ball.renderOrder = EARTH_ORDER.tiles;
    this.corona = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.ShaderMaterial({ name: 'SunCorona', uniforms: this.halo, ...coronaShader, side: THREE.BackSide, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }));
    this.corona.scale.setScalar(SHELL * SUN.radius);
    this.corona.renderOrder = EARTH_ORDER.tiles + 1;
    for (const mesh of [this.ball, this.corona]) mesh.frustumCulled = false;
    // the corona in the round, before the ball too
    this.volume = new THREE.WebGL3DRenderTarget(...VOLUME, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
    Object.assign(this.volume.texture, { wrapR: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.volumeQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ name: 'SunVolumePaint', uniforms: { mapA: { value: this.blank }, mapB: { value: this.blank }, even: uniforms.even, scales: { value: new THREE.Vector2() }, weights: { value: new THREE.Vector2() } }, ...volumePaint, ...EASED, depthTest: false, depthWrite: false }));
    this.volumeQuad.frustumCulled = false;
    this.haze = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.ShaderMaterial({ name: 'SunVolume', uniforms: { volume: { value: this.volume.texture }, much: { value: 3 }, steps: { value: VOLUME_STEPS } }, ...volumeShader, side: THREE.BackSide, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor })); // (screened: never past full light)
    this.haze.scale.setScalar(SHELL * SUN.radius);
    this.haze.renderOrder = EARTH_ORDER.tiles + 2;
    this.haze.frustumCulled = false;
    this.emptyVolume();
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.95, REACH, 128), new THREE.ShaderMaterial({ name: 'SunFeatures', uniforms, ...ringShader, side: THREE.DoubleSide, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
    this.ring.scale.setScalar(SUN.radius);
    this.ring.renderOrder = EARTH_ORDER.tiles + 3;
    this.ring.frustumCulled = false;
    this.root.add(this.ball, this.corona, this.haze, this.ring);
    this.options = {};
    this.active = false;
    this.nearest = Infinity;
    this.viewer = null;
    this.stats = { drawn: 0, ready: 0, loading: 0, deepest: null };
    this.images = new ImageLoads(); // (for Tile Loading: see loads)
    this.markTimes = null; // (a time-lapse's Solar Features': the moments to get; null: none being got)
    this.map = worldMap('sun');
    this.now = null; // the latest picture: { texture, time, view, map }
    this.movie = []; // the time-lapse's, as they come, in order
    // how pictures come in: those `settled` are shown, those `coming` fading in among them (`fade`, 0 to 1), any later ones next
    this.settled = new Set();
    this.coming = new Set();
    this.going = null; // (the latest picture till now, till the new one's faded in)
    this.fade = 1;
    this.movieRun = 0;
    this.pumps = 0;
    this.wanted = []; // the moments of all there are to be, the latest first (Tile Status),
    this.queue = []; // those still to get,
    this.asked = new Set(); // those on their way,
    this.missed = new Set(); // and those it hasn't got
    this.marks = null; // Solar Features: loadFeatures', the latest,
    this.markMovie = []; // and a time-lapse's, in order
    this.markRun = 0;
    this.dueAt = { picture: 0, reports: 0, features: 0 };
    this.clock = 0;
    this.last = performance.now();
    trimPictures().catch(() => {});
  }

  /** { worldImagery, solarMotion, solarFeatures, locationMarkers } (Layers → Imagery, Time-Lapse, Solar Features, Location Markers). */
  setOptions(options) {
    const map = worldMap('sun', options.worldImagery);
    const motion = options.solarMotion ?? 'off';
    const other = map !== this.map;
    const anew = other || motion !== this.options.motion;
    this.options = { motion, features: Boolean(options.solarFeatures), markers: options.locationMarkers !== false };
    if (options.tileStatus && !this.tileStatus) this.root.add((this.tileStatus = new TileStatus()).mesh);
    else if (!options.tileStatus && this.tileStatus) {
      this.root.remove(this.tileStatus.mesh);
      this.tileStatus.dispose();
      this.tileStatus = null;
    }
    this.map = map;
    if (anew) {
      if (other) this.dropMovie(); // (else the store's kept: the lengths share it)
      this.clock = 0;
      this.dueAt.features = 0;
      this.dueAt.picture = 0;
    }
    if (this.options.markers && !this.places) {
      this.places = new SunPlaces(SUN);
      this.root.add(this.places.group);
    } else if (!this.options.markers && this.places) {
      this.root.remove(this.places.group);
      this.places.dispose();
      this.places = null;
    }
    this.name();
  }

  setActive(on) {
    if (on === this.active) return;
    this.root.visible = this.active = on;
    if (on) return;
    this.dropMovie(); // (big: got again next time)
    this.dropMarkMovie();
    this.dueAt.features = 0;
    this.dueAt.picture = 0;
  }

  /** The names set out: the regions, and with Solar Features the prominences. */
  name() {
    if (!this.places) return;
    const aloft = [];
    const filming = this.filming && solarNow.days;
    const places = filming ? [] : (solarNow.regions ?? []).map((r) => ({ name: r.here ? (r.spots ? `${r.name}: ${r.spots} spot${r.spots === 1 ? '' : 's'}` : r.name) : `${r.name}, last seen ${new Date(r.seen).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`, lat: r.lat, lon: r.lon, style: r.here ? (r.spots ? REGION : SPOTLESS) : GONE }));
    if (this.options.features && this.marks)
      for (const { name, x, y } of this.marks.places) {
        const { right, up, to } = this.marks.view;
        const at = new THREE.Vector3().addScaledVector(right, x).addScaledVector(up, y);
        if (at.length() < 1) at.addScaledVector(to, Math.sqrt(1 - at.lengthSq())).multiplyScalar(1.001); // (a flare, on its face)
        aloft.push({ name, at, style: ALOFT });
      }
    if (filming) this.places.setDays(filming, aloft);
    else this.places.set([...places, ...aloft]);
  }

  texture(bitmap) {
    const t = new THREE.Texture(bitmap);
    t.flipY = false;
    t.colorSpace = THREE.SRGBColorSpace;
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
    this.renderer.initTexture(t);
    return t;
  }

  dropMovie() {
    this.movieRun++;
    this.pumps = 0;
    this.worker?.terminate();
    this.worker = null;
    this.asked = new Set();
    this.missed = new Set();
    this.wanted = [];
    this.queue = [];
    for (const f of this.movie) this.drop(f);
    this.movie = [];
    this.settle();
    this.clock = 0;
  }

  /** Of `frames`, the two that saw what's edge on from the way `way` (rad round, the ball's own) nearest, either side of it: [before, after], each { f, side (-1: from behind), off (rad) }. */
  pairFor(way, frames, at) {
    let before = null;
    let after = null;
    for (const f of frames) {
      let off = (f.lon ??= Math.atan2(f.view.to.y, f.view.to.x)) - way;
      off -= 2 * Math.PI * Math.round(off / (2 * Math.PI));
      const side = Math.abs(off) > Math.PI / 2 ? -1 : 1;
      if (side < 0) off -= Math.sign(off) * Math.PI;
      // (of two from the same way, half a turn apart, the nearer in time)
      const far = Math.abs(off) + (0.02 * Math.abs(f.time - at)) / HALF_TURN_MS;
      if (off <= 0 && !(before?.far <= far)) before = { f, side, off, far };
      if (off > 0 && !(after?.far <= far)) after = { f, side, off, far };
    }
    return [before ?? after, after ?? before];
  }

  /** Those of `frames` to draw the corona from at `at`: near it in time, or with few of those, all. */
  about(at, frames) {
    const near = frames.filter((f) => Math.abs(f.time - at) < HALF_TURN_MS);
    return near.length >= ENOUGH ? near : frames;
  }

  /** The corona's volume brought to `at` (ms; null: none), the ball turned by `turned`: only the half planes whose pictures have changed painted again. */
  fillVolume(at, turned, frames, dt) {
    this.haze.visible = at != null && frames.length > 0;
    if (!this.haze.visible) return;
    this.haze.quaternion.setFromAxisAngle(_z, turned);
    const key = `${Math.round(at / 1800e3)} ${frames.length} ${frames.at(-1).time}`;
    const now = performance.now();
    if (key !== this.volumeKey) this.volumeUntil = now + EASE_MS * 6;
    if (now > this.volumeUntil) return;
    this.volumeKey = key;
    this.volumeQuad.material.blendAlpha = easing(dt);
    const from = this.about(at, frames);
    const u = this.volumeQuad.material.uniforms;
    const { renderer } = this;
    const was = [renderer.getRenderTarget(), renderer.xr.enabled, renderer.autoClear];
    renderer.xr.enabled = false;
    renderer.autoClear = false;
    const scale = ({ f, side }) => (side * f.map.focal) / f.map.px / f.view.distance;
    const near = ({ off }) => 1 - THREE.MathUtils.smoothstep(Math.abs(off), 0.12, 0.4); // (rad: no further round than it may stretch)
    for (let k = 0; k < VOLUME[2]; k++) {
      const [a, b] = this.pairFor(((k + 0.5) / VOLUME[2]) * 2 * Math.PI - Math.PI / 2, from, at);
      const gap = b.off - a.off;
      const blend = gap > 1e-6 ? THREE.MathUtils.clamp(-a.off / gap, 0, 1) : 0;
      const layer = `${a.f.time} ${b.f.time} ${blend.toFixed(3)}`;
      if (layer !== this.layers[k]?.layer) this.layers[k] = { layer, until: now + EASE_MS * 6 };
      if (now > this.layers[k].until) continue;
      u.mapA.value = a.f.texture;
      u.mapB.value = b.f.texture;
      u.scales.value.set(scale(a), scale(b));
      u.weights.value.set((1 - blend) * near(a), blend * near(b));
      renderer.setRenderTarget(this.volume, k);
      renderer.render(this.volumeQuad, this.whole.camera);
    }
    for (const k of ['mapA', 'mapB']) u[k].value = this.blank;
    renderer.setRenderTarget(was[0]);
    renderer.xr.enabled = was[1];
    renderer.autoClear = was[2];
  }

  /** (Every half plane to be painted again: other pictures, or another map's.) */
  emptyVolume() {
    this.volumeKey = null;
    this.layers = [];
  }

  /** The halo facing `eye` (the Sun's frame, m), the ball turned by `turned`, from those of `frames` nearest `at`; `settled`: those without the ones fading in. */
  showHalo(at, turned, frames, settled, eye) {
    const u = this.halo;
    const to = _to.copy(eye).normalize();
    const right = _right.set(-to.y, to.x, 0);
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
    right.normalize();
    this.corona.quaternion.setFromRotationMatrix(_m.makeBasis(right, _up.crossVectors(to, right), to));
    u.pole.value = THREE.MathUtils.smoothstep(Math.abs(to.z), 0.7, 0.97);
    // each picture's way round from yours, seen from its own side or from behind; the nearest either way
    const way = Math.atan2(to.y, to.x) - turned;
    const show = (from, [mapA, mapB, a, b, side, blend]) => {
      const [before, after] = this.pairFor(way, this.about(at, from), at);
      const gap = after.off - before.off;
      this.setPair(u, [mapA, mapB, a, b, blend], [before.f, after.f, gap > 1e-6 ? THREE.MathUtils.clamp(-before.off / gap, 0, 1) : 0]);
      u[side].value.set(before.side, after.side);
    };
    show(frames, ['mapA', 'mapB', 'a', 'b', 'side', 'blend']);
    u.fade.value = this.fade;
    if (this.fade < 1) show(settled, ['mapC', 'mapD', 'c0', 'd0', 'side0', 'blend0']);
  }

  setPair(u, [mapA, mapB, a, b, blend], [first, second, k]) {
    u[mapA].value = first.texture;
    u[mapB].value = second.texture;
    setFrame(u[a].value, first);
    setFrame(u[b].value, second);
    u[blend].value = k;
  }

  /** Those fading in brought in at once. */
  settle() {
    for (const f of this.coming) this.settled.add(f);
    this.coming.clear();
    this.fade = 1;
    const { going } = this;
    this.going = null;
    if (going) this.drop(going);
  }

  /** The pictures come since the last ones settled begun fading in, and those begun faded on by `dt` (s). */
  bringIn(dt) {
    if (this.coming.size && (this.fade += dt / FADE_S) >= 1) this.settle();
    if (this.coming.size || !this.now) return;
    const all = [...this.movie, this.now];
    // (nothing to fade from: `ready` brings the first in)
    if (!this.going && !all.some((f) => this.settled.has(f))) return void all.forEach((f) => this.settled.add(f));
    for (const f of all) if (!this.settled.has(f)) this.coming.add(f);
    if (this.coming.size) this.fade = 0;
  }

  /** The pictures shown, in order, the latest last; `settled`: without those fading in. */
  shownNow(settled = false) {
    const last = (settled && this.going) || this.now;
    return last ? [...this.movie.filter((f) => f.time < last.time && (this.settled.has(f) || (!settled && this.coming.has(f)))), last] : [];
  }

  drop(frame) {
    this.settled.delete(frame);
    this.coming.delete(frame);
    this.whole.stale = true;
    this.volumeKey = null;
    for (const u of [this.uniforms, this.halo]) for (const k of ['mapA', 'mapB', 'mapC', 'mapD']) if (u[k].value === frame.texture) u[k].value = this.blank;
    frame.texture.dispose();
    frame.texture.image?.close?.();
  }

  /** The latest picture fetched, if it's new, and with it the time-lapse's. */
  async getPicture() {
    const { map } = this;
    this.stats.loading++;
    this.getting = true;
    try {
      const list = await pictures(map);
      if (this.gone || map !== this.map) return;
      const latest = list.at(-1);
      if (latest && (this.now?.time !== latest.time || this.now.map !== map)) {
        const bitmap = await loadBitmap(latest, false);
        if (this.gone || map !== this.map) return void bitmap.close();
        const view = viewFromEarth(latest.time);
        const measured = measure(bitmap, map, view);
        paintPicture(measured, map, view);
        const before = this.now;
        this.settle();
        this.now = { texture: this.texture(bitmap), time: latest.time, view, map, measured };
        this.even.image.data.set(measured.even);
        this.even.needsUpdate = true;
        this.emptyVolume();
        this.whole.stale = true;
        if (before?.map === map) this.going = before; // (till the new one's faded in)
        else if (before) this.drop(before);
      }
      if (latest) this.getMovie(list, map);
    } catch (e) {
      console.warn('[earth] the Sun’s picture unavailable:', e?.message ?? e);
      if (map === this.map) this.dueAt.picture = performance.now() / 1000 + RETRY_S;
    } finally {
      this.stats.loading--;
      this.getting = false;
    }
  }

  /** The time-lapse's pictures: every length's in one store, by the moment each stands for, so only those it hasn't got are fetched. */
  getMovie(list, map) {
    const motion = motionOf(this.options.motion, map);
    const latest = list.at(-1).time;
    this.queue = [...new Set([...(motion ? movieTimes(motion, latest) : []), ...(map.archive ? roundTimes(latest) : [])])]; // (and the far side's)
    this.list = list;
    const wanted = new Set(this.queue);
    this.wanted = [...wanted].sort((a, b) => b - a);
    // (over the most it may hold: those this length doesn't want go, the oldest first)
    for (const f of [...this.movie].sort((a, b) => a.time - b.time)) {
      if (this.movie.length + this.queue.filter((t) => !this.movie.some((g) => g.slot === t)).length <= MOVIE_MOST) break;
      if (wanted.has(f.slot)) continue;
      this.movie.splice(this.movie.indexOf(f), 1);
      this.drop(f);
    }
    const start = () => {
      while (this.pumps < AT_ONCE && this.queue.length) this.pump(map, this.movieRun);
    };
    start();
    if (motion?.days || !map.archive) return;
    // (and those kept on this device from before: more of the corona's angles, for nothing)
    const run = this.movieRun;
    keptSlots(map.feed, MOVIE_PX).then((slots) => {
      if (this.gone || run !== this.movieRun) return;
      const spare = slots.filter((t) => t % (SOLAR_MOTIONS.fortnight.every * 3600e3) === 0 && t > latest - 2 * HALF_TURN_MS && !wanted.has(t)).sort((a, b) => b - a);
      this.queue.push(...spare.slice(0, Math.max(0, MOVIE_MOST - this.movie.length - this.queue.length)));
      start();
    }, () => {});
  }

  async pump(map, run) {
    const stale = () => this.gone || run !== this.movieRun;
    this.pumps++;
    while (!stale()) {
      if (document.hidden) {
        await new Promise((r) => setTimeout(r, 1000)); // (not watched)
        continue;
      }
      const slot = this.queue.shift();
      if (slot == null) break;
      if (this.missed.has(slot) || this.asked.has(slot) || this.movie.some((f) => f.slot === slot)) continue;
      this.asked.add(slot);
      this.stats.loading++;
      try {
        const got = await this.fetchPicture(slot, map);
        if (stale()) got?.bitmap.close();
        else if (!got) this.missed.add(slot);
        else {
          this.movie.push({ texture: this.texture(got.bitmap), time: got.time, slot, view: viewFromEarth(got.time), map });
          this.movie.sort((a, b) => a.time - b.time);
          this.whole.stale = true;
          if (!got.kept) await keepPicture(map.feed, MOVIE_PX, slot, got.bitmap, got.time);
          got.bitmap.close(); // (on the graphics card now: there are many)
        }
      } catch (e) {
        if (!stale()) console.warn('[earth] a time-lapse picture of the Sun failed:', e?.message ?? e); // (tried again with the next look for new ones)
      } finally {
        this.stats.loading--;
        if (!stale()) this.asked.delete(slot);
      }
    }
    if (!stale()) this.pumps--;
  }

  /** The picture for moment `slot`: kept here, else of the past day's, else the archive's. { bitmap, time, kept }, or null: there's none. */
  async fetchPicture(slot, map) {
    const kept = await keptPicture(map.feed, MOVIE_PX, slot);
    if (kept) return { ...kept, kept: true };
    const p = nearestTo(this.list, slot);
    if (Math.abs(p.time - slot) < NEAR_MS) return { bitmap: await loadBitmap(p, true), time: p.time };
    return map.archive ? this.askArchive(slot, map) : null;
  }

  askArchive(slot, map) {
    if (!this.worker) {
      this.worker = new Worker(new URL('./sunWorker.js', import.meta.url), { type: 'module' });
      this.waiting = new Map(); // (moment -> its promise's ends)
      const { waiting } = this;
      this.worker.onmessage = ({ data: { id, bitmap, time, none, error } }) => {
        const { resolve, reject } = waiting.get(id);
        waiting.delete(id);
        if (error) reject(new Error(error));
        else resolve(none ? null : { bitmap, time });
      };
    }
    return new Promise((resolve, reject) => {
      this.waiting.set(slot, { resolve, reject });
      this.worker.postMessage({ id: slot, band: map.archive.band, ramp: map.archive.ramp, time: slot, px: MOVIE_PX });
    });
  }

  /** Solar Features as textures on the graphics card, from loadFeatures'. */
  marksOf(marks) {
    const t = new THREE.DataTexture(marks.mask, marks.px, marks.px);
    t.minFilter = THREE.LinearMipmapLinearFilter; // (its smaller copies soften its edges)
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    this.renderer.initTexture(t);
    const { cool, loops, holes, flares } = marks.light;
    const [coolLight, loopLight, holeLight, flareLight] = [cool, loops, holes, flares].map((b) => this.texture(b));
    for (const b of Object.values(marks.light)) b.close();
    const { time, focal, px, height, places } = marks;
    return { time, focal, px, height, places, textures: { features: t, coolLight, loopLight, holeLight, flareLight }, view: viewFromEarth(time) };
  }

  /** The latest Solar Features, and while hours are played, those of the time, the oldest first and then between. */
  async getFeatures() {
    const run = ++this.markRun;
    const stale = () => this.gone || run !== this.markRun;
    const { hours, days } = motionOf(this.options.motion, this.map) ?? {};
    this.stats.loading++;
    this.markTimes = [];
    try {
      const lists = await featureLists();
      if (stale()) return;
      const latest = await loadFeatures(lists);
      if (stale()) return void Object.values(latest.light).forEach((b) => b.close());
      if (this.marks) this.dropMarks(this.marks);
      this.marks = this.marksOf(latest);
      this.name();
      if (!hours || days) return;
      const times = featureTimes(this.marks.time, hours);
      this.markTimes = [...times];
      while (this.markMovie.length > 2 * times.length) this.dropMarks(this.markMovie.splice(this.markMovie.findIndex((m) => !times.includes(m.slot)), 1)[0]);
      const missing = times.reverse().filter((t) => !this.markMovie.some((m) => m.slot === t));
      const order = [...missing.filter((_, i) => i % 4 === 0), ...missing.filter((_, i) => i % 4 === 2), ...missing.filter((_, i) => i % 2)];
      for (const t of order) {
        const marks = await loadFeatures(lists, t);
        if (stale()) return void Object.values(marks.light).forEach((b) => b.close());
        if (this.markMovie.some((m) => m.slot === t)) continue;
        this.markMovie.push({ ...this.marksOf(marks), slot: t });
        this.markMovie.sort((a, b) => a.time - b.time);
      }
    } catch (e) {
      console.warn('[earth] the Sun’s features unavailable:', e?.message ?? e);
      if (!stale()) this.dueAt.features = performance.now() / 1000 + RETRY_S;
    } finally {
      this.stats.loading--;
      if (run === this.markRun) this.markTimes = null;
    }
  }

  dropMarks({ textures }) {
    const used = Object.values(this.uniforms);
    for (const t of Object.values(textures)) {
      for (const u of used) if (u.value === t) u.value = this.blank;
      t.dispose();
    }
  }

  dropMarkMovie() {
    this.markRun++;
    for (const m of this.markMovie) this.dropMarks(m);
    this.markMovie = [];
    this.markTimes = null;
  }

  /** Solar Features as at `at` (ms; null: now) put in the shaders, the ball turned by `turned`. */
  showMarks(at, turned) {
    const film = [...this.markMovie.filter((m) => m.time < this.marks.time), this.marks];
    // (each come while it's playing joins in only as the film's elsewhere, so nothing jumps)
    const joined = film.filter((m) => m.joined || m === this.marks);
    for (const m of film) if (at == null || at >= joined.find((j) => j.time > m.time)?.time || at <= joined.findLast((j) => j.time < m.time)?.time) m.joined = true;
    const all = at == null ? [this.marks] : film.filter((m) => m.joined || m === this.marks);
    const i = at == null ? 0 : Math.max(0, all.findLastIndex((m) => m.time <= at));
    const [a, b] = [all[i], all[Math.min(all.length - 1, i + 1)]];
    const u = this.uniforms;
    for (const k of MARKS) (u[`${k}A`].value = a.textures[k]), (u[`${k}B`].value = b.textures[k]);
    setFrame(u.fA.value, { view: a.view, map: a });
    setFrame(u.fB.value, { view: b.view, map: b });
    const k = a === b ? 0 : THREE.MathUtils.clamp((at - a.time) / (b.time - a.time), 0, 1);
    u.marksBlend.value = k;
    // (the ring square to where they were seen from, turned with the ball)
    const to = _to.copy(a.view.to).lerp(b.view.to, k).normalize();
    const up = _up.copy(a.view.up).lerp(b.view.up, k);
    const right = _right.crossVectors(up, to).normalize();
    this.ring.quaternion.setFromAxisAngle(_z, turned).multiply(_q.setFromRotationMatrix(_m.makeBasis(right, up.crossVectors(to, right), to)));
  }

  /** What's due fetched again. */
  refresh() {
    const now = performance.now() / 1000;
    if (document.hidden) return;
    if (now >= this.dueAt.picture) {
      this.dueAt.picture = now + PICTURE_S;
      this.getPicture();
    }
    if (now >= this.dueAt.reports) {
      this.dueAt.reports = now + REPORTS_S;
      refreshReports().then(() => this.gone || this.name());
    }
    if (this.options.features && now >= this.dueAt.features) {
      this.dueAt.features = now + PICTURE_S;
      this.getFeatures();
    }
  }

  /** The two pictures showing now, and how far from one to the other. */
  showing() {
    const m = this.playing();
    if (m.length < 2) {
      this.span = null;
      return this.now ? [this.now, this.now, 0] : null;
    }
    // (by the pictures' own times: one more come at either end, the film goes on from the same moment)
    const [from, to] = [m[0].time, m.at(-1).time];
    const { film } = motionOf(this.options.motion, this.map);
    const phase = () => Math.min(1, (this.clock % (film + (this.monthly() ? 0 : HOLD_S))) / film);
    const { span } = this;
    if (span?.motion === this.options.motion && (span.from !== from || span.to !== to) && phase() < 1)
      this.clock = THREE.MathUtils.clamp((span.from + phase() * (span.to - span.from) - from) / (to - from), 0, 1) * film;
    else if (!span && this.clock > FADE_S) this.clock = film; // (the latest picture's been showing: from it)
    this.span = { from, to, motion: this.options.motion };
    const at = from + phase() * (to - from);
    return this.pairAt(m, at);
  }

  /** Of pictures `m`, in order, the two either side of the moment `at`, and how far from one to the other. */
  pairAt(m, at) {
    const i = Math.max(0, m.findLastIndex((f) => f.time <= at));
    const [a, b] = [m[i], m[Math.min(m.length - 1, i + 1)]];
    return [a, b, a === b ? 0 : THREE.MathUtils.clamp((at - a.time) / (b.time - a.time), 0, 1)];
  }

  /** The time-lapse's pictures there are so far, in order, the latest one last (none: it isn't playing): any in the store of its time, whichever length they came for. */
  playing(settled = false) {
    const motion = motionOf(this.options.motion, this.map);
    if (!motion || this.now?.map !== this.map) return [];
    const from = this.now.time - (motion.hours + motion.every / 2) * 3600e3;
    return this.shownNow(settled).filter((f) => f.time >= from);
  }

  /** Playing days, not hours? */
  monthly() {
    return Boolean(motionOf(this.options.motion, this.map)?.days);
  }

  /** How far the Sun's turned (rad) from the moment between `a` and `b` to the latest picture's: what it's turned under you by, to keep the side seen then before you. */
  turned(a, b, blend) {
    const lon = (f) => Math.atan2(f.view.to.y, f.view.to.x);
    const at = a.time + (b.time - a.time) * blend;
    const now = lon(this.now);
    const by = (f) => now - (lon(f) - TURN * (at - f.time));
    const [first, second] = [by(a), by(b)];
    return first + Math.atan2(Math.sin(second - first), Math.cos(second - first)) * blend;
  }

  /** Per frame (at the Sun): as WorldGlobe's. */
  update(camera, pose, viewportHeight) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.clock += dt;
    this.last = now;
    this.refresh();
    this.bringIn(dt);
    this.root.matrix.copy(pose.matrix);
    this.root.matrixWorldNeedsUpdate = true;
    const u = this.uniforms;
    const showing = this.showing();
    u.ready.value = showing ? Math.min(1, u.ready.value + dt / FADE_S) : 0;
    const film = this.monthly() && showing && showing[0] !== showing[1]; // (Solar Features' marks are now's)
    u.marked.value = this.options.features && this.marks ? Math.min(1, u.marked.value + dt / FADE_S) : 0;
    const map = showing?.[0].map ?? this.map;
    if (this.now?.map === map) u.average.value.fromArray(this.now.measured.average);
    else u.average.value.set(map.color);
    u.tint.value.set(map.tint ?? '#ffffff').multiplyScalar(map.gain ?? 1);
    this.corona.visible = Boolean(showing && map.corona);
    if (showing) {
      const [a, b, blend] = showing;
      this.setPair(u, ['mapA', 'mapB', 'a', 'b', 'blend'], showing);
      u.fade.value = this.fade;
      if (this.fade < 1) {
        const were = this.playing(true);
        this.setPair(u, ['mapC', 'mapD', 'c0', 'd0', 'blend0'], this.pairAt(were.length ? were : [this.going ?? this.now], a.time + (b.time - a.time) * blend));
      }
      solarNow.picture = blend > 0.5 ? b.time : a.time;
      const turned = film && this.now ? this.turned(a, b, blend) : 0;
      this.ball.quaternion.setFromAxisAngle(_z, turned);
    }
    const [a, b, blend] = showing ?? [];
    const at = a && a !== b ? a.time + (b.time - a.time) * blend : null;
    // (a time-lapse from its start again: a cut, nothing eased into it)
    const cut = at != null && this.span && at < this.moment - (this.span.to - this.span.from) / 2;
    this.moment = at ?? showing?.[0].time;
    const ease = cut ? Infinity : dt;
    const marked = u.marked.value > 0;
    this.ring.visible = marked;
    if (this.now?.map === map) this.whole.update([...this.movie, this.now], at ?? this.now.time, ease);
    if (marked) this.showMarks(this.monthly() ? null : at, film && this.now ? this.turned(a, b, blend) : 0); // (of days, there are no maps: the latest, turning with the Sun)
    const eye = camera.getWorldPosition(new THREE.Vector3()).applyMatrix4(pose.inverse);
    if (marked) {
      // (seen from aside, the map's edge, mapped too aslant to make out, is left off; not so while it's the Sun's edge)
      const off = _seen.copy(eye).normalize().applyAxisAngle(_z, film && this.now ? -this.turned(a, b, blend) : 0).dot(this.marks.view.to);
      const aside = THREE.MathUtils.smoothstep(Math.sqrt(Math.max(0, (1 - off) / 2)), 0.02, 0.2);
      u.markEdge.value.set(THREE.MathUtils.lerp(SEEN[0], 0.25, aside), THREE.MathUtils.lerp(SEEN[1], 0.55, aside));
    }
    if (this.corona.visible) {
      const own = map.corona && this.now?.map === map;
      const frames = own ? this.shownNow() : [];
      const when = at ?? showing[0].time;
      const turned = film && this.now ? this.turned(a, b, blend) : 0;
      this.showHalo(when, turned, own ? frames : [showing[0]], own ? this.shownNow(true) : [this.going ?? showing[0]], eye);
      this.fillVolume(when, turned, frames, ease);
    } else this.fillVolume(null, 0, [], dt);
    this.root.updateMatrixWorld(true);
    const ecef = eye;
    const geo = SUN.toGeodetic(ecef.x, ecef.y, ecef.z);
    this.viewer = { ecef, lat: geo.lat, lon: geo.lon, h: geo.h, scale: pose.scale, pixelsPerRadian: (viewportHeight / 2) * Math.abs(camera.projectionMatrix.elements[5] || 1) };
    this.nearest = Math.max(1, geo.h);
    // (a film of days: the regions as they came and went, turning with it, to its last picture too)
    const filming = this.monthly() && this.playing().length > 1;
    if (filming !== this.filming) {
      this.filming = filming;
      this.name();
    }
    if (filming) this.places?.follow(at ?? this.now.time);
    if (this.places) this.places.group.visible = SUN.radius / this.viewer.ecef.length() > SUN_SMALL;
    this.places?.turnedUpdate(film && this.now ? this.turned(a, b, blend) : 0, this.viewer, camera, { width: viewportHeight * (camera.aspect || 1), height: viewportHeight }, () => 0);
    if (this.tileStatus) this.drawTileStatus();
    this.stats.drawn = showing ? 1 : 0;
    this.stats.ready = (this.now ? 1 : 0) + this.movie.length;
  }

  /** For Performance → Tile Loading: every picture there is, or is to be, with what it's at (viewLoad.js ImageLoads): the latest, each of a time-lapse's (and the far side's), and Solar Features'. */
  loads() {
    const { images, map } = this;
    const have = new Set(this.movie.map((f) => f.slot));
    const queued = new Set(this.queue);
    const all = [images.at(`${map.feed} now`, this.now?.map === map ? 'ready' : this.getting ? 'loading' : 'failed')];
    for (const t of this.wanted) all.push(images.at(`${map.feed} ${t}`, have.has(t) ? 'ready' : queued.has(t) || this.asked.has(t) ? 'loading' : 'failed'));
    if (!this.options.features) return all;
    all.push(images.at('features', this.marks ? 'ready' : this.markTimes ? 'loading' : 'failed'));
    for (const t of this.markTimes ?? []) all.push(images.at(`features ${t}`, this.markMovie.some((m) => m.slot === t) ? 'ready' : 'loading'));
    return all;
  }

  /** Layers → Tile Status: round the Sun, facing you, a square for each of its pictures, the latest outermost (tileStatus.js addFrames). */
  drawTileStatus() {
    const { ecef, h } = this.viewer;
    const right = new THREE.Vector3(-ecef.y, ecef.x, 0).normalize();
    const up = new THREE.Vector3().crossVectors(ecef, right).normalize();
    const size = STATUS_SIZE * SUN.radius;
    const shape = {
      inside: true, // (all of it faces you)
      point(node, u, v, lift, out) {
        const [x, y] = [(u - 0.5) * size, (0.5 - v) * size];
        out[0] = right.x * x + up.x * y;
        out[1] = right.y * x + up.y * y;
        out[2] = right.z * x + up.z * y;
        return out;
      },
      width: () => size,
    };
    const states = this.wanted.map((t) => (this.movie.some((f) => f.slot === t) ? 'ready' : this.asked.has(t) ? 'loading' : this.missed.has(t) ? 'failed' : 'waiting')); // (failed: the archive has none)
    this.tileStatus.begin(ecef);
    this.tileStatus.addFrames({}, shape, STATUS, [this.now?.map === this.map ? 'ready' : 'loading', ...states], Math.max(50, h));
    this.tileStatus.end();
  }

  heightAt() {
    return 0;
  }
  surfaceAt() {
    return 0;
  }

  /** Where world ray `ray` meets the Sun: as WorldGlobe's. */
  raycast(ray, pose) {
    const o = ray.origin.clone().applyMatrix4(pose.inverse);
    const d = ray.direction.clone().transformDirection(pose.inverse);
    const t = intersectSphere(o, d, SUN.radius);
    if (t == null) return null;
    const ecef = o.addScaledVector(d, t);
    const { lat, lon } = SUN.toGeodetic(ecef.x, ecef.y, ecef.z);
    return { ecef, world: ecef.clone().applyMatrix4(pose.matrix), lat, lon };
  }

  dispose() {
    this.gone = true;
    this.dropMovie(); // (and what's going)
    if (this.now) this.drop(this.now);
    this.dropMarkMovie();
    if (this.marks) this.dropMarks(this.marks);
    this.volume.dispose();
    this.tileStatus?.dispose();
    this.places?.dispose();
    this.whole.dispose();
    this.blank.dispose();
    this.even.dispose();
    for (const mesh of [this.ball, this.corona, this.haze, this.ring, this.volumeQuad]) (mesh.geometry.dispose(), mesh.material.dispose());
  }
}

const _m = new THREE.Matrix4();
const _z = new THREE.Vector3(0, 0, 1);
const _to = new THREE.Vector3();
const _seen = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _colour = new THREE.Color();
const _turn = new THREE.Quaternion();
