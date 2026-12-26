import * as THREE from 'three';
import { SKY, SUN } from './bodies.js';
import { skyNameAt } from './constellations.js';
import { START_PITCH } from './EarthPose.js';
import { bodyUnderRay, flightOnMap, flightOver, flightTo } from './flight.js';
import { makeMarker } from './places.js';

// What a click, tap, A (the gamepad: the middle of the view) or an XR trigger press flies to: a place's name on the
// ground, a world or its name in the sky, a constellation's, star's or galaxy's name; and those names lit while pointed at.

/** A name pointed at: the menus' lit blue. */
export const LIT = '#5aa0ff';

/** The worlds' names in the sky: `at(ray)`, the world whose name ray `ray` is on, or null; `lit`, the ids of those pointed at. Set by, and read in, SkyLayer.jsx. */
export const worldNames = { at: null, lit: new Set() };

/** What world ray `ray` would fly to, or null: { target (bodies.js), lat, lon (rad; null: the side facing you), km (a place on the world you're at: how wide), distance, star, marker (its name's) }. `ground`: what's underfoot (Globe.ground). */
export function flyable(pose, ray, ground) {
  const place = ground?.places?.group.visible ? ground.places.at(ray) : null;
  if (place) return { target: pose.body, ...place };
  const named = worldNames.at?.(ray);
  if (named && named !== pose.body) return { target: named, lat: null, lon: null };
  const body = bodyUnderRay(pose, ray);
  if (body) return body;
  const sky = skyNameAt(ray);
  return sky && (pose.body === SKY || !ground?.raycast(ray, pose)) ? { target: SKY, ...sky } : null;
}

/** The flight to `hit` (flyable's, or { place }, on the minimap: Minimap.placeAt). `ground` as there. */
export function flightToHit(pose, hit, xr, ground) {
  const heightAt = (lat, lon) => ground?.heightAt(lat, lon);
  if (hit.place) return flightOnMap(pose, hit.place, xr, START_PITCH, heightAt);
  if (hit.km == null) return flightTo(pose, hit.target, hit.lat, hit.lon, xr, START_PITCH, hit.distance, hit.star);
  // (a place here: near enough to fill the view with it, never further up than you are)
  const near = pose.body === SUN ? SUN.radius / 2 : Math.min(pose.body.radius, Math.max(1500, hit.km * 1100));
  return flightOver(pose, hit.lat, hit.lon, Math.min(near, pose.clearance / pose.scale), xr, heightAt(hit.lat, hit.lon));
}

const lit = new Map(); // a marker lit -> { sprite, plain (its own picture) }
if (import.meta.env.DEV) Object.assign(window, { __lit: lit, __worldNames: worldNames }); // (for tests)

/** Each frame: the names of `hits` (flyable's, or null) lit, any others as they were. */
export function lightNames(hits) {
  const wanted = new Set(hits.map((h) => h?.marker).filter(Boolean));
  for (const [m, { sprite, plain }] of lit) {
    if (wanted.has(m) && m.sprite === sprite) continue;
    if (m.sprite === sprite) {
      sprite.material.map.dispose();
      sprite.material.map = plain;
    } else plain.dispose(); // (made again, or let go, meanwhile)
    lit.delete(m);
  }
  for (const m of wanted) {
    if (lit.has(m) || !m.sprite) continue;
    const blue = makeMarker(m.drawn, LIT).sprite.material;
    lit.set(m, { sprite: m.sprite, plain: m.sprite.material.map });
    m.sprite.material.map = blue.map;
    blue.dispose();
  }
  worldNames.lit.clear();
  for (const h of hits) if (h && !h.marker && h.target) worldNames.lit.add(h.target.id);
}

const _at = new THREE.Vector3();
const _off = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
/** For the worlds' names: world direction `dir` as the view has it, over how far ahead ({ x, y }), or null behind it. */
export function inView(dir, camera) {
  _off.setFromMatrixColumn(camera.matrixWorld, 2).negate();
  const z = _at.copy(dir).dot(_off);
  if (z < 0.1) return null;
  return { x: _at.dot(_right.setFromMatrixColumn(camera.matrixWorld, 0)) / z, y: _at.dot(_up.setFromMatrixColumn(camera.matrixWorld, 1)) / z };
}
