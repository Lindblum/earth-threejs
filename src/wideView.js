import * as THREE from 'three';

// Display → Field of View past FLAT_MAX: a flat (perspective) picture can't reach 180°, so the scene is drawn into
// a cube round the eye (WideView in Scene.jsx) and bent into the window. A direction θ off the view's middle lands
// at r = tan(θ / k) / tan(half / k) from the window's middle (1: its top edge), `half` half the field of view: k = 1
// is the flat picture, 2 a stereographic one, and k grows with the angle (half / k stays 50°), so passing FLAT_MAX
// shows no jump. At 360° everything round you is one disc, black outside it.
//
// The camera's own projection is then the flat one with the same scale at the middle, so whatever sizes itself by it
// (tiles' detail, labels) needs no change. Labels are drawn after the bending (`overlay`), upright and unbent.

export const FLAT_MAX = 100; // degrees
const EDGE = Math.tan((FLAT_MAX / 2) * THREE.MathUtils.DEG2RAD);
const UNSEEN = Math.PI / 2 - 0.02; // (θ / k from here on: beyond any window's corner)

const wide = { on: false, k: 1 };
/** Whether the view's bent now (past FLAT_MAX). */
export const isWide = () => wide.on;

/** The window's camera set to `fov` degrees, top to bottom, bending the view if that's past FLAT_MAX. */
export function setFieldOfView(camera, fov) {
  wide.on = fov > FLAT_MAX;
  wide.k = Math.max(1, fov / FLAT_MAX);
  camera.fov = wide.on ? 2 * Math.atan(wide.k * EDGE) * THREE.MathUtils.RAD2DEG : fov;
  camera.updateProjectionMatrix();
}
/** The view flat again (XR and the 3D views), whatever the setting. */
export const setFlat = () => void (wide.on = false);

/** What a pixel at the view's middle spans, times the view's height in pixels (rad). */
export const viewSpan = (camera) => (wide.on ? 2 * wide.k * EDGE : camera.fov * THREE.MathUtils.DEG2RAD);

const _d = new THREE.Vector3();
/** `raycaster` set through `ndc` (-1 to 1, as setFromCamera), bent as the view is. */
export function rayThrough(raycaster, ndc, camera) {
  raycaster.setFromCamera(ndc, camera);
  if (!wide.on) return;
  const x = ndc.x * camera.aspect * EDGE;
  const y = ndc.y * EDGE;
  const r = Math.hypot(x, y);
  const angle = Math.min(Math.PI, wide.k * Math.atan(r));
  const s = r > 1e-9 ? Math.sin(angle) / r : 0;
  raycaster.ray.direction.set(x * s, y * s, -Math.cos(angle)).transformDirection(camera.matrixWorld);
}

/** Where world point `at` is in the view, into `out` (x, y: -1 to 1). False: behind, or out of the window. */
export function inWindow(at, camera, out) {
  _d.copy(at).applyMatrix4(camera.matrixWorldInverse);
  if (wide.on) {
    const aside = Math.hypot(_d.x, _d.y);
    const bent = Math.atan2(aside, -_d.z) / wide.k;
    if (bent > UNSEEN) return false;
    const r = aside > 1e-9 ? Math.tan(bent) / EDGE / aside : 0;
    out.set((_d.x * r) / camera.aspect, _d.y * r, 0);
  } else {
    if (_d.z > 0) return false;
    out.copy(at).project(camera);
  }
  return Math.abs(out.x) <= 1.05 && Math.abs(out.y) <= 1.05;
}

const everywhere = { intersectsSphere: () => true };
/** What culls tiles: `frustum`, or nothing while the view's bent (it may see all round). */
export const viewFrustum = (frustum) => (wide.on ? everywhere : frustum);

// Labels: hidden while the cube's drawn, then drawn over the bent picture
const wideLabels = { value: new THREE.Vector3(0, 1, 1) }; // (k, or 0 while not drawing them; the window's aspect; how much to enlarge what's sized in degrees)
/** For a label's vertex shader: its uniform, and what moves gl_Position (its middle at view position `at`, its corner `aside` rad from it). */
export const WIDE_PARS = 'uniform vec3 wideLabels;';
export const WIDE_LABEL = (at, aside) => /* glsl */ `
  if (wideLabels.x > 0.0) {
    vec3 wideAt = ${at};
    float wideOff = length(wideAt.xy);
    float wideR = tan(min(atan(wideOff, -wideAt.z) / wideLabels.x, ${UNSEEN.toFixed(4)})) / ${EDGE.toFixed(6)};
    vec2 wideDir = wideOff > 0.0 ? wideAt.xy / wideOff : vec2(0.0);
    gl_Position = vec4(wideDir * wideR / vec2(wideLabels.y, 1.0) + (${aside}) * vec2(projectionMatrix[0][0], projectionMatrix[1][1]), 0.0, 1.0);
  }`;
export const wideUniforms = { wideLabels };
/** A sprite material's onBeforeCompile step: bent as the view is. */
export function bendSprite(shader) {
  shader.uniforms.wideLabels = wideLabels;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${WIDE_PARS}`)
    .replace('gl_Position = projectionMatrix * mvPosition;', `gl_Position = projectionMatrix * mvPosition;${WIDE_LABEL('modelViewMatrix[3].xyz', '(position.xy - (center - vec2(0.5))) * vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz))')}`);
}

const overlays = new Set();
/** `object` (a group of labels) drawn over the bent view, in `order`; `userData.wideHidden` leaves it out. Returns what undoes it. */
export function overlay(object, order) {
  const entry = { object, order };
  overlays.add(entry);
  return () => overlays.delete(entry);
}
const showing = (object, scene) => {
  let o = object;
  for (; o && o !== scene; o = o.parent) if (!o.visible) return false;
  return o === scene;
};

const _size = new THREE.Vector2();
/** Draws a scene bent: `render(renderer, scene, camera)`, in place of the renderer's own. */
export class WideRenderer {
  constructor() {
    this.target = new THREE.WebGLCubeRenderTarget(16, { generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    // (drawn as the window is, its colours and blending too: three.js's own switch for that, and plain 8 bits)
    this.target.isXRRenderTarget = true;
    this.target.texture.colorSpace = THREE.SRGBColorSpace;
    this.target.texture.internalFormat = 'RGBA8';
    this.cube = new THREE.CubeCamera(0.05, 1e4, this.target);
    this.cube.coordinateSystem = THREE.WebGLCoordinateSystem;
    this.cube.updateCoordinateSystem();
    this.material = new THREE.ShaderMaterial({
      name: 'WideView',
      uniforms: { view: { value: this.target.texture }, k: { value: 1 }, aspect: { value: 1 } },
      vertexShader: 'varying vec2 vAt; void main() { vAt = position.xy; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        uniform samplerCube view;
        uniform float k;
        uniform float aspect;
        varying vec2 vAt;
        void main() {
          vec2 at = vAt * vec2(aspect, 1.0) * ${EDGE.toFixed(6)};
          float r = length(at);
          float angle = k * atan(r);
          vec2 dir = r > 0.0 ? at / r : vec2(0.0);
          float inside = 1.0 - smoothstep(-1.0, 0.0, (angle - 3.14159265) / max(fwidth(angle), 1e-6));
          vec3 to = vec3(dir * sin(angle), -cos(angle));
          gl_FragColor = vec4(textureLod(view, to, 0.0).rgb * inside, 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  render(gl, scene, camera) {
    gl.getDrawingBufferSize(_size);
    const size = Math.min(2048, gl.capabilities.maxCubemapSize, Math.ceil(_size.y * 1.25));
    if (this.target.width !== size) this.target.setSize(size, size);
    camera.updateMatrixWorld();
    // the labels put by
    const labels = [...overlays].filter((l) => showing(l.object, scene)).sort((a, b) => a.order - b.order);
    for (const l of labels) l.object.visible = false;
    // the cube, turned as the camera is
    const { cube } = this;
    camera.matrixWorld.decompose(cube.position, cube.quaternion, cube.scale);
    cube.updateMatrixWorld(true);
    const corner = wide.k * Math.atan(Math.hypot(camera.aspect, 1) * EDGE); // (the furthest from the middle the window sees)
    try {
      cube.children.forEach((face, i) => {
        if (i === 4 && corner < 2.18) return; // (the face behind: seen from 125° off the middle)
        if (face.near !== camera.near || face.far !== camera.far) {
          face.near = camera.near;
          face.far = camera.far;
          face.updateProjectionMatrix();
        }
        gl.setRenderTarget(this.target, i);
        gl.clear();
        gl.render(scene, face);
      });
    } finally {
      gl.setRenderTarget(null);
      for (const l of labels) l.object.visible = true;
    }
    this.material.uniforms.k.value = wide.k;
    this.material.uniforms.aspect.value = camera.aspect;
    gl.clear();
    gl.render(this.quad, this.flat);
    // the labels, over it
    const { autoClear } = gl;
    gl.autoClear = false;
    wideLabels.value.set(wide.k, camera.aspect, (wide.k * EDGE) / Math.tan(Math.PI / 6));
    try {
      for (const l of labels) if (!l.object.userData.wideHidden) gl.render(l.object, camera);
    } finally {
      wideLabels.value.x = 0;
      gl.autoClear = autoClear;
    }
  }

  dispose() {
    this.target.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}
