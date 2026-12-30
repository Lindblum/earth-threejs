// The gamepad, windowed (a standard-mapping pad; not in XR, whose controllers aren't these):
//   Start: Options open / closed.
//   Options open: the D-pad and either stick step through it (up / down; left / right set a
//     slider), A presses, B goes back a level (at the top, closes Options), as the keys do (see menuNav, useMenuKeys in App.jsx).
//   Options closed: the left stick flies the way you look (up and down too), the right stick
//     turns and tilts the view; L3 (pressed) goes faster until the stick's let go, as Shift does;
//     LT / RT zoom out / in (the world's scale: pulled further, faster), as F / R do;
//     A flies to the name, or world, in the middle of the view (lit blue: labelAim.js);
//     LB / RB roll the view left / right; both together level it (near a world: in Space nothing's level);
//     D-pad up / down rises and comes down (faster the higher you are; L3's boost too);
//     R3 or Back / Share / Select (View on an Xbox pad) switches Controls → Orbit: User / Object (orbitMode).
//     Controls → Gyro Turning: turning the pad itself turns and tilts the view too (gyro.js, gyroUse).
// Browsers send no events for a pad's buttons: it's read each frame (DesktopControls, Earth.jsx).

import { cameraPanel } from './cameraPanel.js';
import { chosenPads } from './gamepads.js';
import { MENU_TOGGLE, menuNav } from './menu.js';

const DEAD = 0.18; // a stick's tilt this small is nothing...
const STEP_AT = 0.6; // ...and this far, in Options, a step
const REPEAT_DELAY = 0.4; // s held before a step repeats...
const REPEAT_EVERY = 0.11; // ...and then this often

// standard mapping: https://w3c.github.io/gamepad/#remapping
const A = 0;
const B = 1;
const LB = 4;
const RB = 5;
const LT = 6;
const RT = 7;
const SELECT = 8; // (Back, Share, View, −: the button left of the middle)
const L3 = 10;
const R3 = 11;
const START = 9;
const UP = 12;
const DOWN = 13;
const LEFT = 14;
const RIGHT = 15;

/** A stick's tilt with the dead zone taken out (0 inside it, then 0 to 1). */
const live = (v) => (Math.abs(v) < DEAD ? 0 : (Math.sign(v) * (Math.abs(v) - DEAD)) / (1 - DEAD));

/** Controls → Gyro Turning, as App.jsx last drew it: { on (and a gyro found, windowed), sensitivity }. */
export const gyroUse = { on: false, sensitivity: 1 };

/** Controls → Orbit, as App.jsx last drew it, and `toggle` (App.jsx's: R3 or Select switches it): on, Object (the right stick and right-drag spin the world round its centre); off, User (they look round, on the spot). */
export const orbitMode = { on: false, toggle: null };

const held = {}; // action → seconds held (the steps')
let was = []; // the buttons pressed last frame
let sprint = false; // L3 pressed: faster, until the left stick's let go

let activeIndex = null; // the pad last used (its index in getGamepads())

/** Whether a pad's being used: a button pressed, or a stick pushed past half way. */
const inUse = (p) => p.buttons.some((b) => b.pressed) || p.axes.some((v) => Math.abs(v) > 0.5);

/**
 * The pad last used, or null. With more than one connected (an Xbox pad plugged in and a
 * DualShock over Bluetooth, say), whichever was last touched works the controls; until one is,
 * the first (standard mapping preferred).
 */
function activePad() {
  const pads = chosenPads();
  const used = pads.find((p) => p.index !== activeIndex && inUse(p));
  if (used) {
    activeIndex = used.index;
    was = buttonsOf(used); // (its held buttons aren't fresh presses)
  }
  const current = pads.find((p) => p.index === activeIndex);
  if (current) return current;
  const first = pads.find((p) => p.mapping === 'standard') ?? pads[0] ?? null;
  activeIndex = first?.index ?? null;
  return first;
}

/**
 * Reads the pad for this frame (`dt` s): works the menu, and returns what moves you, or null
 * (no pad, or Options open): { move: { x (right), y (forward) }, turn: { x (right), y (up) },
 * boost (L3: faster, 0 or 1), zoom (-1 to 1: RT in, LT out), fly (A pressed: to what's named in the middle of the view), rise (1 up, -1 down, 0: the D-pad), roll (1 right, -1 left: RB, LB), level (both) }, sticks with their dead zones taken out.
 */
/**
 * The arrow keys whose D-pad direction the pad holds right now. A key mapper (JoyToKey, Steam Input's desktop layout)
 * can send the D-pad as the arrow keys too: those keys are ignored while the D-pad's held, so a press doesn't also
 * walk you (↓: back) or step the menu twice.
 */
const DPAD_ARROWS = [['ArrowUp', UP], ['ArrowDown', DOWN], ['ArrowLeft', LEFT], ['ArrowRight', RIGHT]];
const dpadHeld = new Set();
export const padHoldsArrow = (code) => dpadHeld.has(code);

// ...and its A, B or Start as Enter, Esc or Backspace: one press then does the same thing twice (B closing Options, its Esc opening it again).
// Whichever's first counts: those keys are ignored just after such a button, and such a button just after one of the keys.
const SAME_PRESS_MS = 300;
let buttonAt = -Infinity;
let keyAt = -Infinity;
const PRESS_KEYS = ['Enter', 'NumpadEnter', 'Escape', 'Backspace', 'Space'];
let padsKey = null; // (the last one ignored: its repeats, held, are too)
window.addEventListener('keydown', (e) => {
  if (!PRESS_KEYS.includes(e.code)) return;
  if (e.repeat ? e.code === padsKey : e.timeStamp - buttonAt < SAME_PRESS_MS) { // (when it was pressed: a busy page hears of it late)
    padsKey = e.code;
    e.preventDefault(); // (nor the browser's own press of what has the focus)
    e.stopImmediatePropagation();
    return;
  }
  padsKey = null;
  if (!e.repeat && (e.code.endsWith('Enter') || e.code === 'Escape')) keyAt = e.timeStamp; // (these open and close Options)
}, true);

/** The pad's buttons, in the standard mapping's order: a PlayStation pad the browser doesn't know gives Square, Cross, Circle, Triangle, not Cross, Circle, Square, Triangle. */
function buttonsOf(pad) {
  const pressed = pad.buttons.map((b) => b.pressed);
  if (pad.mapping !== 'standard' && /054c|wireless controller|dualshock|dualsense/i.test(pad.id)) [pressed[0], pressed[1], pressed[2]] = [pressed[1], pressed[2], pressed[0]];
  return pressed;
}

export function readGamepad(dt) {
  const pad = activePad();
  if (!pad) {
    was = [];
    sprint = false;
    dpadHeld.clear();
    return null;
  }
  const pressed = buttonsOf(pad);
  dpadHeld.clear();
  if (cameraPanel.open) {
    was = pressed; // (the Camera Tracking panel reads the pad itself; what's held as it closes isn't pressed then)
    return null;
  }
  for (const [code, i] of DPAD_ARROWS) if (pressed[i]) dpadHeld.add(code);
  const before = was;
  const fresh = (i) => pressed[i] && !before[i];
  const sentAlready = performance.now() - keyAt < SAME_PRESS_MS; // (as a key: see PRESS_KEYS)
  const down = (i) => fresh(i) && !(sentAlready && (i === A || i === B || i === START)); // (pressed this frame)
  if (fresh(A) || fresh(B) || fresh(START)) buttonAt = performance.now();
  was = pressed;
  if (down(START)) menuNav.select?.(MENU_TOGGLE);
  const [lx = 0, ly = 0, rx = 0, ry = 0] = pad.axes;
  if (menuNav.open) {
    if (down(A)) menuNav.act?.('press');
    if (down(B) && !menuNav.act?.('back')) menuNav.select?.(MENU_TOGGLE); // (at the top: closes Options)
    // steps: the D-pad, or a stick pushed far enough (whichever way it's pushed more)
    const stick = (x, y) => (Math.max(Math.abs(x), Math.abs(y)) < STEP_AT ? null : Math.abs(y) >= Math.abs(x) ? (y < 0 ? 'up' : 'down') : x < 0 ? 'left' : 'right');
    const sticks = [stick(lx, ly), stick(rx, ry)];
    const dirs = { up: pressed[UP], down: pressed[DOWN], left: pressed[LEFT], right: pressed[RIGHT] };
    for (const dir of Object.keys(dirs)) {
      const on = dirs[dir] || sticks.includes(dir);
      if (!on) {
        if (held[dir] != null) menuNav.act?.(dir, { release: true });
        delete held[dir];
        continue;
      }
      if (held[dir] == null) {
        held[dir] = 0;
        menuNav.act?.(dir);
        continue;
      }
      const before = held[dir];
      held[dir] += dt;
      // (repeating once held: a step each time the count passes another REPEAT_EVERY)
      const n = (t) => (t < REPEAT_DELAY ? 0 : Math.floor((t - REPEAT_DELAY) / REPEAT_EVERY) + 1);
      if (n(held[dir]) > n(before)) menuNav.act?.(dir, { repeat: true });
    }
    return null;
  }
  for (const dir of Object.keys(held)) {
    menuNav.act?.(dir, { release: true });
    delete held[dir];
  }
  if (down(R3) || down(SELECT)) orbitMode.toggle?.(); // Controls → Orbit: User / Object
  const move = { x: live(lx), y: -live(ly) };
  if (down(L3)) sprint = true;
  else if (!move.x && !move.y && !pressed[L3]) sprint = false; // (the stick let go: back to the usual speed)
  return {
    move,
    turn: { x: live(rx), y: -live(ry) },
    fly: down(A),
    boost: sprint ? 1 : 0,
    zoom: (pad.buttons[RT]?.value ?? 0) - (pad.buttons[LT]?.value ?? 0),
    roll: (pressed[RB] ? 1 : 0) - (pressed[LB] ? 1 : 0),
    level: Boolean(pressed[LB] && pressed[RB]),
    rise: (pressed[UP] ? 1 : 0) - (pressed[DOWN] ? 1 : 0),
  };
}
