// A gamepad's gyro, for Controls → Gyro Turning (archery-threejs's gyro.js, unchanged below). The Gamepad API gives no motion sensors (bar an old
// Firefox extension, `pad.pose`, read here too where it exists), so the controller is read
// directly over WebHID (Chrome, Edge): DualShock 4, DualSense (Edge too) and Switch Pro /
// Joy-Con, and any other gamepad that sends a DualShock 4's report (generic PS4 controllers in
// their PS4 mode often have their own maker's ids). A pad is only taken as having a gyro once its
// reports show one moving: a generic pad may send the report with the motion left at zero.
// (A pad in Xbox 360 / XInput mode has no gyro to read at all.) The browser asks the player to pick the device once (requestGyro, from a press);
// after that it's found again on load (restoreGyro).
//
// Each report's angular rates are turned into degrees of yaw (turning left / right) and pitch
// (tilting up / down), accumulated until the game takes them (takeGyro). A resting controller
// still reads a little: that bias is learned while it's still, and taken off.

const SONY = 0x054c;
const NINTENDO = 0x057e;
const DS4 = [0x05c4, 0x09cc, 0x0ba0];
const DS5 = [0x0ce6, 0x0df2];
const SWITCH = { 0x2009: 'Switch Pro', 0x2006: 'Joy-Con (L)', 0x2007: 'Joy-Con (R)', 0x200e: 'Joy-Con Pair' };

// Raw units per degree a second: both makers' sensors run at ±2000 °/s over 16 bits
const SONY_PER_DPS = 16.4;
const NINTENDO_PER_DPS = 14.3;

// The bias: learned whenever the raw rates have held steady (resting, or held still in the hand)
// for a while, judged by how little they vary, not by how near the bias they are, so a bias
// learned wrongly (say, from a first report taken mid-turn) can't lock itself in.
const STILL_SECONDS = 0.6; // the window...
const STILL_RANGE = 3; // ...over which each axis varies by less than this (°/s)...
const BIAS_MAX = 6; // ...about a mean no larger than this (a real bias is a few °/s; more is a slow turn)
const BIAS_SETTLE = 1.5; // s: how quickly a learned bias moves to a new steady reading

let device = null;
let kind = null; // 'ds4' | 'ds5' | 'switch'
let name = null;
let seen = false; // a report with motion in it has come
const acc = { yaw: 0, pitch: 0 };
const bias = { yaw: 0, pitch: 0, n: 0 };
let recent = []; // recent raw readings: { t, yaw, pitch }
let clock = 0;
let lastReport = 0;
const listeners = new Set();

const notify = () => listeners.forEach((l) => l());

/** WebHID is here (a gyro can be looked for). */
export const gyroSupported = () => typeof navigator !== 'undefined' && 'hid' in navigator;

/** The connected gyro's name ("DualSense"), once it has sent motion, or null. */
export const gyroName = () => (device && seen ? name : null);

/** Calls `listener` when a gyro comes or goes. Returns the undo. */
export function subscribeGyro(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The degrees turned since the last call: { yaw (+: to the left), pitch (+: up) }. */
export function takeGyro() {
  const out = { yaw: acc.yaw, pitch: acc.pitch };
  acc.yaw = 0;
  acc.pitch = 0;
  return out;
}

/**
 * Asks the player to pick a controller (needs a press: call from a click handler). Resolves to its
 * name; '' if one was picked but showed no gyro within two seconds (move it a little meanwhile); null if none was picked.
 */
export async function requestGyro() {
  if (!gyroSupported()) return null;
  // Sony and Nintendo pads, and any gamepad or joystick (for the generic PS4 ones)
  const filters = [{ vendorId: SONY }, { vendorId: NINTENDO }, { usagePage: 0x01, usage: 0x05 }, { usagePage: 0x01, usage: 0x04 }];
  const [picked] = await navigator.hid.requestDevice({ filters });
  if (!picked) return null;
  await attach(picked);
  for (let i = 0; i < 40 && !seen; i++) await new Promise((r) => setTimeout(r, 50));
  if (!seen) detach();
  return gyroName() ?? '';
}

/** Finds again a controller picked before (no prompt). */
export async function restoreGyro() {
  if (!gyroSupported()) return;
  navigator.hid.addEventListener('disconnect', (e) => {
    if (e.device === device) detach();
  });
  navigator.hid.addEventListener('connect', (e) => {
    if (!device && kindOf(e.device)) attach(e.device).catch(() => {});
  });
  for (const d of await navigator.hid.getDevices()) {
    if (kindOf(d)) {
      await attach(d).catch(() => {});
      if (device) break;
    }
  }
}

const MICROSOFT = 0x045e;
const isGamepad = (d) => d.collections.some((c) => c.usagePage === 0x01 && (c.usage === 0x05 || c.usage === 0x04));

function kindOf(d) {
  if (d.vendorId === SONY && DS4.includes(d.productId)) return 'ds4';
  if (d.vendorId === SONY && DS5.includes(d.productId)) return 'ds5';
  if (d.vendorId === NINTENDO && SWITCH[d.productId]) return 'switch';
  // another maker's gamepad: read as a DualShock 4 (a generic PS4 pad's), if its reports are one's
  if (d.vendorId !== MICROSOFT && d.vendorId !== NINTENDO && isGamepad(d)) return 'ds4';
  return null;
}

function detach() {
  device?.removeEventListener('inputreport', onReport);
  device = null;
  kind = null;
  name = null;
  seen = false;
  notify();
}

async function attach(d) {
  const k = kindOf(d);
  if (!k) throw new Error('Not a controller with a gyro this game can read');
  if (device && device !== d) detach();
  if (!d.opened) await d.open();
  device = d;
  kind = k;
  seen = false;
  resetBias();
  const generic = k === 'ds4' && !(d.vendorId === SONY && DS4.includes(d.productId));
  name = generic ? (d.productName?.trim() && !/^wireless controller$/i.test(d.productName.trim()) ? d.productName.trim() : 'PS4-Style Controller') : k === 'ds4' ? 'DualShock 4' : k === 'ds5' ? (d.productId === 0x0df2 ? 'DualSense Edge' : 'DualSense') : SWITCH[d.productId];
  d.addEventListener('inputreport', onReport);
  // Over Bluetooth, Sony pads send a short report (no motion) until a feature report's been read
  if (k === 'ds4') await d.receiveFeatureReport(0x02).catch(() => {});
  if (k === 'ds5') await d.receiveFeatureReport(0x05).catch(() => {});
  if (k === 'switch') await startSwitchImu(d);
  notify();
}

/** Switch controllers: the motion sensors on, and the full report (0x30, with them in it). */
async function startSwitchImu(d) {
  let counter = 0;
  const sub = (cmd, arg) => {
    const data = new Uint8Array(48);
    data[0] = counter++ & 0x0f;
    data.set([0x00, 0x01, 0x40, 0x40, 0x00, 0x01, 0x40, 0x40], 1); // (neutral rumble)
    data[9] = cmd;
    data[10] = arg;
    return d.sendReport(0x01, data).catch(() => {});
  };
  await sub(0x40, 0x01); // motion sensors on
  await new Promise((r) => setTimeout(r, 30));
  await sub(0x03, 0x30); // full report mode
}

/** Rates in °/s from a report: { yaw, pitch } or null (no motion in it). */
function rates(reportId, data) {
  const i16 = (o) => data.getInt16(o, true);
  if (kind === 'ds4') {
    // USB 0x01 (64 bytes) or Bluetooth 0x11: gyro (pitch, yaw, roll) at 12 (USB) / 14 (Bluetooth)
    const at = reportId === 0x01 && data.byteLength >= 63 ? 12 : reportId === 0x11 ? 14 : -1;
    if (at < 0) return null;
    return { pitch: i16(at) / SONY_PER_DPS, yaw: i16(at + 2) / SONY_PER_DPS };
  }
  if (kind === 'ds5') {
    // USB 0x01 (63 bytes) or Bluetooth 0x31: gyro (pitch, yaw, roll) at 15 (USB) / 16 (Bluetooth)
    const at = reportId === 0x01 && data.byteLength >= 63 ? 15 : reportId === 0x31 ? 16 : -1;
    if (at < 0) return null;
    return { pitch: i16(at) / SONY_PER_DPS, yaw: i16(at + 2) / SONY_PER_DPS };
  }
  if (kind === 'switch') {
    // 0x30: three motion samples (accel x y z, gyro x y z) from 12; averaged
    if (reportId !== 0x30 || data.byteLength < 48) return null;
    let pitch = 0;
    let yaw = 0;
    for (let s = 0; s < 3; s++) {
      const at = 12 + s * 12 + 6;
      pitch += i16(at + 2);
      yaw += i16(at + 4);
    }
    return { pitch: pitch / 3 / NINTENDO_PER_DPS, yaw: yaw / 3 / NINTENDO_PER_DPS };
  }
  return null;
}

function onReport(e) {
  const r = rates(e.reportId, e.data);
  if (!r) return;
  if (!seen) {
    // (a gyro is there once it reads anything but a flat zero: a resting one still trembles)
    if (r.yaw === 0 && r.pitch === 0) return;
    seen = true;
    notify();
  }
  const now = performance.now();
  const dt = lastReport ? Math.min(0.05, (now - lastReport) / 1000) : 0;
  lastReport = now;
  addRates(r, dt);
}

function resetBias() {
  bias.yaw = bias.pitch = 0;
  bias.n = 0;
  recent = [];
}

function addRates(r, dt) {
  // the bias: when the last STILL_SECONDS have held steady, toward their mean (at once the first time)
  clock += dt;
  recent.push({ t: clock, yaw: r.yaw, pitch: r.pitch });
  while (recent.length && recent[0].t < clock - STILL_SECONDS) recent.shift();
  if (recent.length > 8 && recent[recent.length - 1].t - recent[0].t > STILL_SECONDS * 0.8) {
    let y0 = Infinity, y1 = -Infinity, p0 = Infinity, p1 = -Infinity, ys = 0, ps = 0;
    for (const w of recent) {
      y0 = Math.min(y0, w.yaw);
      y1 = Math.max(y1, w.yaw);
      p0 = Math.min(p0, w.pitch);
      p1 = Math.max(p1, w.pitch);
      ys += w.yaw;
      ps += w.pitch;
    }
    const my = ys / recent.length;
    const mp = ps / recent.length;
    if (y1 - y0 < STILL_RANGE && p1 - p0 < STILL_RANGE && Math.abs(my) < BIAS_MAX && Math.abs(mp) < BIAS_MAX) {
      const k = bias.n === 0 ? 1 : Math.min(1, dt / BIAS_SETTLE);
      bias.yaw += (my - bias.yaw) * k;
      bias.pitch += (mp - bias.pitch) * k;
      bias.n = 1;
    }
  }
  const yaw = r.yaw - bias.yaw;
  const pitch = r.pitch - bias.pitch;
  // (a sliver of a tremble is ignored, so the aim holds still on a resting pad)
  const live = (v) => (Math.abs(v) < 0.6 ? 0 : v);
  acc.yaw += live(yaw) * dt;
  acc.pitch += live(pitch) * dt;
}

/** The Gamepad API's own motion (old Firefox's `pose`, rad/s), where a pad has it: added in. Returns whether it had. */
export function readPadPose(pad, dt) {
  const w = pad?.pose?.angularVelocity;
  if (!w || !pad.pose.hasOrientation) return false;
  const deg = 180 / Math.PI;
  addRates({ pitch: w[0] * deg, yaw: w[1] * deg }, dt);
  if (!name) {
    name = 'Gamepad';
    seen = true;
    device = device ?? { pose: true };
    notify();
  }
  return true;
}
