import * as THREE from 'three';
import { SUN, SUN_SMALL } from './bodies.js';
import { worldMap } from './sources.js';
import { SOLAR_MOTIONS, loadBitmap, LEVELS, SEEN, loadFeatures, measure, movieOf, paintPicture, pictures, refreshReports, solarNow, viewFromEarth } from './solar.js';
import { MoonPlaces } from './moonPlaces.js';
import { intersectSphere } from './moonGlobe.js';
import { EARTH_DEPTH, EARTH_DEPTH_PARS, EARTH_ORDER, earthDepthUniforms } from './earthDepth.js';

// The Sun when you're there (pose.body: SUN), as WorldGlobe (moonGlobe.js) is another world's ground: a ball wearing the
// latest picture of it (solar.js), put on it as it was seen from the Earth when it was taken, so what's on it stays put
// as it turns (its longitudes are Carrington's). The shading toward its edge is evened out, and the side the Earth can't
// see takes the picture's average colour: the Sun has no night. What stands off its edge,
// prominences and the corona, is drawn where it's known to be: on the plane through its middle facing the Earth, fading
// as that's come at edge on, and gone where it'd cross in front of the ball.
//
// Layers → Time-Lapse plays the pictures of the last hours, each put on from where the Earth was then, one fading into
// the next. Layers → Solar Features lays SUVI's own map of what's what over it.

const PICTURE_S = 240; // a new picture's looked for this often
const REPORTS_S = 300;
const RETRY_S = 30;
const FRAME_S = 0.35; // a time-lapse's frame shows this long,
const HOLD_S = 1.5; // and the last this much longer
const AT_ONCE = 4;
const REACH = 1.62; // Sun's radii: how far out the pictures go

const FRAME_GLSL = /* glsl */ `
struct Frame { vec3 to; vec3 right; vec3 up; float distance; float focal; float height; };
// where point p (Sun's radii) is in a picture taken from the Earth
vec2 placeIn(Frame f, vec3 p) {
  float k = f.focal / (f.distance - dot(p, f.to));
  return 0.5 + vec2(dot(p, f.right), -dot(p, f.up)) * k;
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
    uniform sampler2D features;
    uniform Frame a;
    uniform Frame b;
    uniform Frame f;
    uniform float blend;
    uniform float ready;
    uniform float marked;
    uniform vec3 average; // (the picture's)
    uniform sampler2D even; // (solar.js measure)
    uniform vec3 tint;
    varying vec3 vAt;
    vec4 look(sampler2D map, Frame v, vec3 n) {
      float z = dot(n, v.to);
      return vec4(texture2D(map, placeIn(v, n * v.height)).rgb * texture2D(even, vec2(z, 0.5)).rgb * tint, smoothstep(${SEEN[0].toFixed(2)}, ${SEEN[1].toFixed(2)}, z));
    }
    void main() {
      vec3 n = normalize(vAt);
      vec4 c = mix(look(mapA, a, n), look(mapB, b, n), blend);
      vec3 light = mix(average, c.rgb, c.a * ready);
      vec4 k = texture2D(features, placeIn(f, n * f.height));
      light = mix(light, k.rgb, 0.45 * k.a * marked * smoothstep(${SEEN[0].toFixed(2)}, ${SEEN[1].toFixed(2)}, dot(n, f.to)));
      gl_FragColor = vec4(light, 1.0);
      #include <colorspace_fragment>
    }`,
};

const coronaShader = {
  vertexShader: /* glsl */ `
    ${EARTH_DEPTH_PARS}
    varying vec2 vAt;
    varying vec3 vWay;
    varying vec3 vPass;
    varying vec3 vMiddle;
    void main() {
      vAt = position.xy;
      vec4 at = modelViewMatrix * vec4(position, 1.0);
      vWay = vec3(dot(at.xyz, modelViewMatrix[0].xyz), dot(at.xyz, modelViewMatrix[1].xyz), dot(at.xyz, modelViewMatrix[2].xyz)); // (in the plane's own axes)
      vMiddle = modelViewMatrix[3].xyz / length(modelViewMatrix[0].xyz);
      vPass = at.xyz;
      gl_Position = projectionMatrix * at;
      ${EARTH_DEPTH}
    }`,
  fragmentShader: /* glsl */ `
    ${FRAME_GLSL}
    uniform sampler2D mapA;
    uniform sampler2D mapB;
    uniform sampler2D features;
    uniform Frame a;
    uniform Frame b;
    uniform Frame f;
    uniform float blend;
    uniform float ready;
    uniform float marked;
    varying vec2 vAt;
    varying vec3 vWay;
    varying vec3 vPass;
    varying vec3 vMiddle;
    vec2 place(Frame v) { return 0.5 + vec2(vAt.x, -vAt.y) * v.focal / v.distance; }
    void main() {
      float r = length(vAt);
      if (r < 0.99) discard;
      float facing = smoothstep(0.12, 0.6, abs(normalize(vWay).z));
      // (how near the Sun's middle the line of sight goes, in its radii: under 1, the ball's behind)
      facing *= smoothstep(0.96, 0.995, length(cross(vMiddle, normalize(vPass))));
      vec2 at = place(a);
      // (gone by the picture's edges, and its foot, where its name is)
      float edge = (1.0 - smoothstep(${(REACH - 0.22).toFixed(2)}, ${REACH.toFixed(2)}, r)) * (1.0 - smoothstep(0.93, 0.96, at.y));
      vec3 light = mix(texture2D(mapA, at).rgb, texture2D(mapB, place(b)).rgb, blend);
      light = max(vec3(0.0), light - 0.004);
      vec4 k = texture2D(features, place(f));
      light = mix(light, k.rgb * 0.8, 0.5 * k.a * marked);
      gl_FragColor = vec4(light, 1.0);
      #include <colorspace_fragment>
      gl_FragColor.rgb *= facing * edge * ready;
    }`,
};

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

  /** `places`: [{ name, lat, lon (degrees), style, at (Sun's radii, its frame: off its edge) }]. */
  set(places) {
    for (const f of this.features ?? []) if (f.sprite) this.freeSprite(f);
    this.fader.clear();
    this.shown = [];
    this.features = places.map(({ name, lat, lon, style, at }) => {
      const f = { name, lat: (lat ?? 0) * THREE.MathUtils.DEG2RAD, lon: (lon ?? 0) * THREE.MathUtils.DEG2RAD, km: 1e6, size: 1e13, style, aloft: Boolean(at), heightKnown: Boolean(at), ecef: new THREE.Vector3(), sprite: null, lastShown: 0 };
      if (at) f.ecef.copy(at).multiplyScalar(this.body.radius);
      else f.ecef.fromArray(this.body.toCartesian(f.lat, f.lon, 0, [0, 0, 0]));
      return f;
    });
  }
}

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
    const uniforms = { mapA: { value: this.blank }, mapB: { value: this.blank }, features: { value: this.blank }, a: { value: frameUniform() }, b: { value: frameUniform() }, f: { value: frameUniform() }, blend: { value: 0 }, ready: { value: 0 }, marked: { value: 0 }, average: { value: new THREE.Color() }, even: { value: null }, tint: { value: new THREE.Color(1, 1, 1) }, ...earthDepthUniforms };
    this.uniforms = uniforms;
    this.even = new THREE.DataTexture(new Float32Array(LEVELS * 4).fill(1), LEVELS, 1, THREE.RGBAFormat, THREE.FloatType);
    this.even.needsUpdate = true;
    uniforms.even.value = this.even;
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128).rotateX(Math.PI / 2), new THREE.ShaderMaterial({ name: 'SunSurface', uniforms, ...surfaceShader }));
    this.ball.scale.setScalar(SUN.radius);
    this.ball.renderOrder = EARTH_ORDER.tiles;
    this.corona = new THREE.Mesh(new THREE.PlaneGeometry(2 * REACH, 2 * REACH), new THREE.ShaderMaterial({ name: 'SunCorona', uniforms, ...coronaShader, side: THREE.DoubleSide, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }));
    this.corona.scale.setScalar(SUN.radius);
    this.corona.renderOrder = EARTH_ORDER.tiles + 1;
    for (const mesh of [this.ball, this.corona]) mesh.frustumCulled = false;
    this.root.add(this.ball, this.corona);
    this.options = {};
    this.active = false;
    this.nearest = Infinity;
    this.viewer = null;
    this.stats = { drawn: 0, ready: 0, loading: 0, deepest: null };
    this.loadsDone = 0;
    this.map = worldMap('sun');
    this.now = null; // the latest picture: { texture, time, view, map }
    this.movie = []; // the time-lapse's, as they come, in order
    this.marks = null; // Solar Features: loadFeatures'
    this.dueAt = { picture: 0, reports: 0, features: 0 };
    this.clock = 0;
    this.last = performance.now();
  }

  /** { worldImagery, solarMotion, solarFeatures, locationMarkers } (Layers → Imagery, Time-Lapse, Solar Features, Location Markers). */
  setOptions(options) {
    const map = worldMap('sun', options.worldImagery);
    const motion = options.solarMotion ?? 'off';
    const anew = map !== this.map || motion !== this.options.motion;
    this.options = { motion, features: Boolean(options.solarFeatures), markers: options.locationMarkers !== false };
    this.map = map;
    if (anew) {
      this.dropMovie();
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
    this.dueAt.picture = 0;
  }

  /** The names set out: the regions, and with Solar Features the prominences. */
  name() {
    if (!this.places) return;
    const places = (solarNow.regions ?? []).map((r) => ({ name: r.here ? (r.spots ? `${r.name}: ${r.spots} spot${r.spots === 1 ? '' : 's'}` : r.name) : `${r.name}, last seen ${new Date(r.seen).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`, lat: r.lat, lon: r.lon, style: r.here ? (r.spots ? REGION : SPOTLESS) : GONE }));
    if (this.options.features && this.marks)
      for (const { name, x, y } of this.marks.places) {
        const { right, up, to } = this.marks.view;
        const at = new THREE.Vector3().addScaledVector(right, x).addScaledVector(up, y);
        if (at.length() < 1) at.addScaledVector(to, Math.sqrt(1 - at.lengthSq())).multiplyScalar(1.001); // (a flare, on its face)
        places.push({ name, at, style: ALOFT });
      }
    this.places.set(places);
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
    this.movieAbort?.abort();
    this.movieAbort = null;
    for (const f of this.movie) this.drop(f);
    this.movie = [];
    this.clock = 0;
  }

  drop(frame) {
    const u = this.uniforms;
    for (const k of ['mapA', 'mapB']) if (u[k].value === frame.texture) u[k].value = this.blank;
    frame.texture.dispose();
    frame.texture.image?.close?.();
  }

  /** The latest picture fetched, if it's new, and with it the time-lapse's. */
  async getPicture() {
    const { map, options } = this;
    this.stats.loading++;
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
        this.now = { texture: this.texture(bitmap), time: latest.time, view, map, measured };
        this.even.image.data.set(measured.even);
        this.even.needsUpdate = true;
        if (before) this.drop(before);
        this.loadsDone++;
      }
      const { hours } = SOLAR_MOTIONS[options.motion] ?? {};
      if (hours && options.motion === this.options.motion) this.getMovie(movieOf(list, hours), map);
    } catch (e) {
      console.warn('[earth] the Sun’s picture unavailable:', e?.message ?? e);
      if (map === this.map) this.dueAt.picture = performance.now() / 1000 + RETRY_S;
    } finally {
      this.stats.loading--;
    }
  }

  /** The time-lapse's pictures `wanted`: those it has kept, the rest fetched, spread over it first. */
  getMovie(wanted, map) {
    this.movieAbort?.abort();
    const abort = (this.movieAbort = new AbortController());
    const times = new Set(wanted.map((p) => p.time));
    // (a later picture come: those before it slide back, the ones within a frame's gap of one wanted standing for it)
    const gap = wanted.length > 1 ? (wanted.at(-1).time - wanted[0].time) / (wanted.length - 1) : 0;
    const kept = this.movie.filter((f) => f.time >= wanted[0].time - gap / 2);
    for (const f of this.movie) if (!kept.includes(f)) this.drop(f);
    this.movie = kept;
    const missing = wanted.filter((p) => !kept.some((f) => f.time === p.time || (!times.has(f.time) && Math.abs(f.time - p.time) < gap * 0.6)));
    const order = missing.map((p, i) => [parseInt(i.toString(2).padStart(5, '0').split('').reverse().join(''), 2), p]).sort((a, b) => a[0] - b[0]).map(([, p]) => p);
    this.stats.loading += order.length;
    const next = async () => {
      for (let p = order.shift(); p; p = order.shift()) {
        try {
          if (abort.signal.aborted) continue; // (only counted off)
          const bitmap = await loadBitmap(p, true, abort.signal);
          if (abort.signal.aborted || this.gone) bitmap.close();
          else {
            this.movie.push({ texture: this.texture(bitmap), time: p.time, view: viewFromEarth(p.time), map });
            this.movie.sort((a, b) => a.time - b.time);
            this.loadsDone++;
          }
        } catch (e) {
          if (e?.name !== 'AbortError') console.warn('[earth] a time-lapse picture failed:', e?.message ?? e);
        } finally {
          this.stats.loading--;
        }
      }
    };
    for (let i = 0; i < AT_ONCE; i++) next();
  }

  async getFeatures() {
    try {
      const marks = await loadFeatures();
      if (this.gone) return;
      const t = new THREE.CanvasTexture(marks.canvas);
      t.flipY = false;
      t.colorSpace = THREE.SRGBColorSpace;
      t.minFilter = THREE.LinearFilter;
      t.generateMipmaps = false;
      this.marks?.texture.dispose();
      this.marks = { ...marks, texture: t, view: viewFromEarth(marks.time) };
      this.uniforms.features.value = t;
      setFrame(this.uniforms.f.value, { view: this.marks.view, map: { focal: marks.focal, px: marks.canvas.width, height: marks.height } });
      this.name();
    } catch (e) {
      console.warn('[earth] the Sun’s features unavailable:', e?.message ?? e);
      this.dueAt.features = performance.now() / 1000 + RETRY_S;
    }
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
    const m = this.movie;
    const playing = this.options.motion !== 'off' && m.length > 1;
    if (!playing) return this.now ? [this.now, this.now, 0] : null;
    const at = (this.clock / FRAME_S) % (m.length - 1 + HOLD_S / FRAME_S);
    const i = Math.min(m.length - 1, Math.floor(at));
    return [m[i], m[Math.min(m.length - 1, i + 1)], i >= m.length - 1 ? 0 : at - i];
  }

  /** Per frame (at the Sun): as WorldGlobe's. */
  update(camera, pose, viewportHeight) {
    const now = performance.now();
    this.clock += Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.refresh();
    this.root.matrix.copy(pose.matrix);
    this.root.matrixWorldNeedsUpdate = true;
    const u = this.uniforms;
    const showing = this.showing();
    u.ready.value = showing ? 1 : 0;
    u.marked.value = this.options.features && this.marks ? 1 : 0;
    const map = showing?.[0].map ?? this.map;
    if (this.now?.map === map) u.average.value.fromArray(this.now.measured.average);
    else u.average.value.set(map.color);
    u.tint.value.set(map.tint ?? '#ffffff').multiplyScalar(map.gain ?? 1);
    this.corona.visible = Boolean(showing && (map.corona || u.marked.value));
    if (showing) {
      const [a, b, blend] = showing;
      u.mapA.value = a.texture;
      u.mapB.value = b.texture;
      setFrame(u.a.value, a);
      setFrame(u.b.value, b);
      u.blend.value = blend;
      solarNow.picture = blend > 0.5 ? b.time : a.time;
      // the corona's plane, facing where the Earth was
      this.corona.quaternion.setFromRotationMatrix(_m.makeBasis(a.view.right, a.view.up, a.view.to));
      if (blend) this.corona.quaternion.slerp(_q.setFromRotationMatrix(_m.makeBasis(b.view.right, b.view.up, b.view.to)), blend);
    }
    this.root.updateMatrixWorld(true);
    const ecef = camera.getWorldPosition(new THREE.Vector3()).applyMatrix4(pose.inverse);
    const geo = SUN.toGeodetic(ecef.x, ecef.y, ecef.z);
    this.viewer = { ecef, lat: geo.lat, lon: geo.lon, h: geo.h, scale: pose.scale, pixelsPerRadian: (viewportHeight / 2) * Math.abs(camera.projectionMatrix.elements[5] || 1) };
    this.nearest = Math.max(1, geo.h);
    if (this.places) this.places.group.visible = SUN.radius / this.viewer.ecef.length() > SUN_SMALL;
    this.places?.update(this.viewer, camera, { width: viewportHeight * (camera.aspect || 1), height: viewportHeight }, () => 0);
    this.stats.drawn = showing ? 1 : 0;
    this.stats.ready = (this.now ? 1 : 0) + this.movie.length;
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
    this.dropMovie();
    if (this.now) this.drop(this.now);
    this.marks?.texture.dispose();
    this.places?.dispose();
    this.blank.dispose();
    this.even.dispose();
    for (const mesh of [this.ball, this.corona]) (mesh.geometry.dispose(), mesh.material.dispose());
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
