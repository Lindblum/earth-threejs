import * as THREE from 'three';
import { BODIES, EARTH, SKY, bodyCentre, turnFromEcef } from './bodies.js';
import { worldPicture } from './worldPictures.js';
import { EARTH_DAY_URL, SKYBOX_TO_J2000 } from './SkyLayer.jsx';
import { overhead } from './lighting.js';
import { RINGS, placeRings, ringSpan, ringsMesh } from './rings.js';
import { sky } from './sky.js';

// Layers → Minimap: the world you're at as a small plain globe, one picture on it (worldPictures.js; the Earth's NASA's
// Blue Marble), always turned as the world itself is, a dot at the place beneath you and an arrow there pointing the way
// you face. Day and night fall on it as on the world. In Space it's the ball of stars seen from inside, turned as you look, a ring round
// what's ahead; out among the 3D stars, the Sun in its middle and a dot where you are.
//
// Windowed, it's drawn over the view's bottom-left corner (WindowMinimap in Scene.jsx); in XR it's a thing in the hand,
// docked and taken as the panels are (Grab.jsx), so its group has their userData.bounds.
//
// Windowed, it's dragged to go round the world (Earth.jsx's DesktopControls, by `minimapView`): both turn together. A click on it, or in XR
// the trigger, flies you to the place there (`placeAt`; flight.js's flightOnMap).

/** Where it is in the window, while it's there: `at(x, y)` (CSS px in the canvas): on it, how far a px dragged turns it: { x, y } (rad); else null. `place(x, y)`: the place there on it (Minimap.placeAt). */
export const minimapView = { at: null, place: null };

export const MINIMAP_RADIUS = 0.1; // m, in XR at its free size (docked, half that)
const SHELL = 1.045; // its dark outline, in its radii
const ACCENT = '#5aa0ff';
/** How far out you're shown among the stars: by powers of the distance, past the first few thousand light years. */
const outOnIt = (ly) => Math.log10(1 + ly / 3000);
const SUN_REACH = 0.12; // the Sun's dot is clicked within this, in its radii

const _side = new THREE.Vector3();
const _up = new THREE.Vector3();
const _way = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _cam = new THREE.Quaternion();
const _frame = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _ray = new THREE.Ray();
const _at = [0, 0, 0];

/** An arrowhead in the xy plane, pointing up y, `k` times its size. */
function arrow(k) {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.13 * k);
  shape.lineTo(0.09 * k, -0.1 * k);
  shape.lineTo(0, -0.05 * k);
  shape.lineTo(-0.09 * k, -0.1 * k);
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

export class Minimap {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'minimap';
    this.group.userData.bounds = { left: -MINIMAP_RADIUS, right: MINIMAP_RADIUS, top: MINIMAP_RADIUS, bottom: -MINIMAP_RADIUS, button: 0 };
    this.group.userData.placeAt = (ray) => this.placeAt(ray);
    this.body = null;
    this.earth = null; // (the Earth's picture, once asked for)
    const none = () => {};
    const flat = (color, extra) => new THREE.MeshBasicMaterial({ color, transparent: true, toneMapped: false, side: THREE.DoubleSide, ...extra });
    const add = (geometry, material, parent) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.raycast = none;
      parent.add(mesh);
      return mesh;
    };
    // (all see-through materials, so drawn after the ground in XR, in this order where they share a middle)
    this.scaled = new THREE.Group(); // (its unit the world's radius)
    this.group.add(this.scaled);
    this.sphere = new THREE.SphereGeometry(1, 64, 32);
    this.shell = add(this.sphere, flat('#0a0e1c', { opacity: 0.75, side: THREE.BackSide, depthWrite: false }), this.scaled);
    this.shell.scale.setScalar(SHELL);
    this.turned = new THREE.Group(); // (the world's own frame)
    this.scaled.add(this.turned);
    this.uniforms = { map: { value: null }, pictured: { value: 0 }, color: { value: new THREE.Color() }, sun: { value: new THREE.Vector3(1, 0, 0) }, inside: { value: 0 }, glows: { value: 0 }, overhead };
    this.ball = new THREE.Mesh(
      this.sphere,
      new THREE.ShaderMaterial({
        name: 'Minimap',
        transparent: true,
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vAt; // (the world's own frame)
          varying float vFacing;
          uniform float inside;
          void main() {
            vUv = vec2(mix(uv.x, 1.0 - uv.x, inside), uv.y); // (the skybox's grows the other way: sky.js)
            vAt = vec3(position.x, -position.z, position.y);
            vec4 at = modelViewMatrix * vec4(position, 1.0);
            vFacing = abs(dot(normalize(normalMatrix * normal), normalize(at.xyz)));
            gl_Position = projectionMatrix * at;
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D map;
          uniform float pictured;
          uniform vec3 color;
          uniform vec3 sun;
          uniform float inside;
          uniform float glows;
          uniform float overhead; // 1: Layers → Lighting: Overhead
          varying vec2 vUv;
          varying vec3 vAt;
          varying float vFacing;
          void main() {
            vec3 c = pictured > 0.5 ? texture2D(map, vUv).rgb : color;
            // (night's dim, not dark: it's a map)
            float light = mix(0.22, 1.15, smoothstep(-0.12, 0.35, dot(normalize(vAt), sun)));
            light = mix(light, 1.0, max(glows, overhead)); // (the Sun)
            c *= mix(light * mix(0.5, 1.0, smoothstep(0.0, 0.4, vFacing)), 1.6, inside);
            gl_FragColor = vec4(c, 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.turned.add(this.ball);
    // where you are, facing which way (outlined in white)
    this.here = new THREE.Group();
    this.turned.add(this.here);
    add(arrow(1.45), flat('#ffffff'), this.here);
    add(arrow(1), flat(ACCENT), this.here).position.z = 0.008;
    add(new THREE.SphereGeometry(0.045, 16, 12), flat('#ffffff'), this.here); // (seen from the side too)
    // in Space: what's ahead; and out among the stars, the Sun and you
    this.ahead = add(new THREE.RingGeometry(0.13, 0.17, 40), flat(ACCENT), this.scaled);
    this.sun = add(new THREE.SphereGeometry(0.05, 16, 12), flat('#ffd873'), this.turned);
    this.you = add(new THREE.SphereGeometry(0.06, 16, 12), flat(ACCENT), this.turned);
    this.rings = null;
  }

  /** `body` on it from now on; `scene`: the page's (its background is the sky's picture). */
  show(body, scene) {
    const u = this.uniforms;
    if (body !== this.body) {
      this.body = body;
      const inside = body === SKY;
      this.ball.material.side = inside ? THREE.BackSide : THREE.FrontSide;
      this.ball.material.needsUpdate = true;
      if (inside) this.ball.quaternion.copy(SKYBOX_TO_J2000);
      else this.ball.quaternion.setFromAxisAngle(_way.set(1, 0, 0), Math.PI / 2); // (the picture's poles onto z)
      this.ball.scale.set(1, 1 - (body.flattening ?? 0), 1); // (its own y: the poles)
      u.inside.value = inside ? 1 : 0;
      u.glows.value = body.id === 'sun' ? 1 : 0;
      u.color.value.set(body.color).multiplyScalar(inside ? 0.05 : 1);
      if (this.rings) {
        this.rings.removeFromParent();
        this.rings.geometry.dispose();
        this.rings.material.dispose();
        this.rings = null;
      }
      const ringed = RINGS[body.id]?.shadow; // (Saturn's; the others' are too faint to see so small)
      if (ringed) {
        this.rings = ringsMesh(body.id);
        this.rings.material.transparent = true;
        this.rings.material.depthTest = true;
        this.rings.renderOrder = 0;
        this.turned.add(this.rings);
      }
      this.radius = MINIMAP_RADIUS / (ringed ? ringSpan(body.id)[1] / body.radius : 1); // (rings and all within its size)
      this.scaled.scale.setScalar(this.radius);
      this.here.visible = !inside;
      this.here.scale.setScalar(Math.min(2, MINIMAP_RADIUS / this.radius)); // (as big on Saturn's smaller globe)
    }
    const picture = body === SKY ? (scene.background?.isTexture ? scene.background : null) : body === EARTH ? (this.earth ??= this.loadEarth()) : worldPicture(body.id);
    u.map.value = picture;
    u.pictured.value = picture?.image ? 1 : 0;
  }

  loadEarth() {
    const texture = new THREE.TextureLoader().load(EARTH_DAY_URL, undefined, undefined, () => console.warn("[earth] the minimap's picture of the Earth failed to load"));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }

  /**
   * Each frame: as you are now in `pose` (EarthPose), looking through `camera`, turned as the world itself is. `windowed`: it's looked
   * at straight on, so it's turned as the world is in the view; else (XR) as it is in the room, however it's held.
   */
  update(pose, camera, scene, windowed) {
    if (BODIES[pose.body.id] || !this.body) this.show(BODIES[pose.body.id] ?? EARTH, scene); // (between worlds: the one left, or the one ahead)
    const { body } = this;
    if (pose.body !== body) return;
    camera.matrixWorld.decompose(_way, _cam, _up);
    if (windowed) _frame.copy(_cam);
    else {
      this.scaled.updateWorldMatrix(true, false);
      this.scaled.matrixWorld.decompose(_way, _frame, _up);
    }
    _frame.invert(); // (the room into its own)
    this.turned.quaternion.multiplyQuaternions(_frame, pose.q);
    _q.copy(pose.q).invert(); // (the world into its own frame)
    if (body === SKY) {
      this.sun.visible = this.you.visible = pose.out;
      this.ahead.visible = !pose.out;
      this.ahead.quaternion.multiplyQuaternions(_frame, _cam);
      this.ahead.position.set(0, 0, -0.93).applyQuaternion(this.ahead.quaternion); // (drawn before the ball, which its depth keeps off it)
      if (pose.out) this.you.position.copy(pose.toEcef(_way.setFromMatrixPosition(camera.matrixWorld), _up)).setLength(0.94 * Math.min(1, outOnIt(pose.sunDistance) / outOnIt(pose.reach)));
      return;
    }
    this.sun.visible = this.you.visible = this.ahead.visible = false;
    const { lat, lon } = pose.beneath;
    _up.fromArray(body.normal(lat, lon));
    // the way you face over the ground: ahead, or looking down (or up), the view's top (or bottom)
    _way.set(0, 0, -1).applyQuaternion(_cam).applyQuaternion(_q);
    _camUp.set(0, 1, 0).applyQuaternion(_cam).applyQuaternion(_q);
    _way.addScaledVector(_camUp, -_way.dot(_up)).projectOnPlane(_up).normalize();
    this.here.quaternion.setFromRotationMatrix(_m.makeBasis(_side.crossVectors(_way, _up), _way, _up));
    this.here.position.fromArray(body.toCartesian(lat, lon, 0, _at)).divideScalar(body.radius).addScaledVector(_up, 0.03);
    this.here.position.z *= 1 - (body.flattening ?? 0);
    // the Sun, in the world's frame
    const sun = this.uniforms.sun.value.copy(sky.sunAt).sub(bodyCentre(body)).normalize().applyQuaternion(turnFromEcef(body, _q));
    if (this.rings) {
      this.group.updateWorldMatrix(true, true);
      placeRings(this.rings, this.turned.matrixWorld, sun);
      this.rings.matrix.identity(); // (it's the globe's child here, not the scene's)
    }
  }

  /**
   * What `ray` (in the space its group's in) meets on it: { lat, lon } (rad) on the world, or in the sky (its far side, the one seen);
   * { sun: true }, the Sun among the 3D stars; null: nothing.
   */
  placeAt(ray) {
    const { body } = this;
    if (!body) return null;
    this.turned.updateWorldMatrix(true, false);
    const own = _ray.copy(ray).applyMatrix4(_m.copy(this.turned.matrixWorld).invert());
    if (this.sun.visible && own.distanceToPoint(_way.set(0, 0, 0)) < SUN_REACH) return { sun: true };
    const flat = body === SKY ? 1 : 1 - (body.flattening ?? 0); // (a sphere, its poles drawn out)
    own.origin.z /= flat;
    own.direction.z /= flat;
    const d2 = own.direction.lengthSq();
    const b = own.origin.dot(own.direction) / d2;
    const s = b * b - (own.origin.lengthSq() - 1) / d2;
    const t = -b + (body === SKY ? 1 : -1) * Math.sqrt(s);
    if (!(s >= 0 && t > 0)) return null;
    const p = own.origin.addScaledVector(own.direction, t);
    if (body === SKY) return { lat: Math.asin(THREE.MathUtils.clamp(p.z, -1, 1)), lon: Math.atan2(p.y, p.x) };
    const { lat, lon } = body.toGeodetic(p.x * body.radius, p.y * body.radius, p.z * flat * body.radius);
    return { lat, lon };
  }

  dispose() {
    this.group.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    this.earth?.dispose();
  }
}
