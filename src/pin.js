import * as THREE from 'three';
import { EARTH_ORDER } from './earthDepth.js';
import { bendSprite, overlay } from './wideView.js';

// Location → Search: a red teardrop pin stood on the place chosen (pose.pin: { body, lat, lon }, rad),
// its tip on the ground. A sprite of a fixed size on screen, whatever the Earth's scale, drawn over
// the ground and clouds as the location markers are (places.js); gone over the horizon, and while
// you're at the other body.

const W = 26; // px on screen (as places.js's labels count them)
const H = 38;
const DPR = 3; // the canvas's pixels to a screen pixel

function pinTexture() {
  const canvas = new OffscreenCanvas(W * DPR, H * DPR);
  const ctx = canvas.getContext('2d');
  ctx.scale(DPR, DPR);
  const r = W / 2 - 2; // the head's radius (room for the outline)
  const cx = W / 2;
  const cy = r + 2;
  const tip = H - 1.5;
  const b = Math.acos(r / (tip - cy)); // the sides leave the head where they're tangent to it
  ctx.beginPath();
  ctx.moveTo(cx, tip);
  ctx.arc(cx, cy, r, Math.PI / 2 + b, Math.PI / 2 - b + 2 * Math.PI);
  ctx.closePath();
  const fill = ctx.createLinearGradient(0, 0, W, 0);
  fill.addColorStop(0, '#ff5a4f');
  fill.addColorStop(1, '#d01f17');
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#7a0d08';
  ctx.stroke();
  // the hole in its head
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.38, 0, 2 * Math.PI);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

/** The pin's sprite, hidden till placed (add it to the scene; `placePin` each frame). */
export function makePin() {
  const material = new THREE.SpriteMaterial({ map: pinTexture(), transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false });
  material.onBeforeCompile = bendSprite;
  const sprite = new THREE.Sprite(material);
  overlay(sprite, 3);
  sprite.name = 'pin';
  sprite.center.set(0.5, 0); // (its tip on the place)
  sprite.renderOrder = EARTH_ORDER.clear - 1; // (after the ground and clouds, before the depth's cleared for hands and panels)
  sprite.frustumCulled = false;
  sprite.visible = false;
  sprite.raycast = () => {};
  return sprite;
}

const _p = [0, 0, 0];
const _v = new THREE.Vector3();

/**
 * Stands `sprite` on `pose.pin` this frame: on the ground there (`ground.heightAt`), sized from
 * `ground.viewer` (the viewer in the body's frame, its px per radian); hidden with no pin, at the
 * other body, or over the horizon.
 */
export function placePin(sprite, pose, ground) {
  const pin = pose.pin;
  const v = ground.viewer;
  if (!pin || pin.body !== pose.body.id || !v) {
    sprite.visible = false;
    return;
  }
  const h = ground.heightAt(pin.lat, pin.lon) ?? 0;
  const [x, y, z] = pose.body.toCartesian(pin.lat, pin.lon, h, _p);
  const [ux, uy, uz] = pose.body.normal(pin.lat, pin.lon);
  // over the horizon (seen from below its ground): none of it to see
  if ((v.ecef.x - x) * ux + (v.ecef.y - y) * uy + (v.ecef.z - z) * uz < 0) {
    sprite.visible = false;
    return;
  }
  sprite.position.copy(pose.toWorld(_v.set(x, y, z)));
  sprite.scale.set(W / v.pixelsPerRadian, H / v.pixelsPerRadian, 1);
  sprite.visible = true;
}
