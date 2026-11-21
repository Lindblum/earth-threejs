// The gamepad, windowed (a standard-mapping pad; not in XR, whose controllers aren't these):
//   Start: Options open / closed.
//   Options open: the D-pad and either stick step through it (up / down; left / right set a
//     slider), A presses, B goes back a level, as the keys do (see menuNav, useMenuKeys in App.jsx).
//   Options closed: the left stick flies the way you look (up and down too), the right stick
//     turns and tilts the view, LT (pulled further: faster) speeds you up, as an XR trigger does.
// Browsers send no events for a pad's buttons: it's read each frame (DesktopControls, Earth.jsx).

import { MENU_TOGGLE, menuNav } from './menu.js';

const DEAD = 0.18; // a stick's tilt this small is nothing...
const STEP_AT = 0.6; // ...and this far, in Options, a step
const REPEAT_DELAY = 0.4; // s held before a step repeats...
const REPEAT_EVERY = 0.11; // ...and then this often

// standard mapping: https://w3c.github.io/gamepad/#remapping
const A = 0;
const B = 1;
const LT = 6;
const START = 9;
const UP = 12;
const DOWN = 13;
const LEFT = 14;
const RIGHT = 15;

/** A stick's tilt with the dead zone taken out (0 inside it, then 0 to 1). */
const live = (v) => (Math.abs(v) < DEAD ? 0 : (Math.sign(v) * (Math.abs(v) - DEAD)) / (1 - DEAD));

const held = {}; // action → seconds held (the steps')
let was = []; // the buttons pressed last frame

/** The first connected pad (standard mapping preferred), or null. */
function firstPad() {
  const pads = [...(navigator.getGamepads?.() ?? [])].filter((p) => p?.connected);
  return pads.find((p) => p.mapping === 'standard') ?? pads[0] ?? null;
}

/**
 * Reads the pad for this frame (`dt` s): works the menu, and returns what moves you, or null
 * (no pad, or Options open): { move: { x (right), y (forward) }, turn: { x (right), y (up) },
 * boost (0 to 1: LT) }, sticks with their dead zones taken out.
 */
export function readGamepad(dt) {
  const pad = firstPad();
  if (!pad) {
    was = [];
    return null;
  }
  const pressed = pad.buttons.map((b) => b.pressed);
  const before = was;
  const down = (i) => pressed[i] && !before[i]; // (pressed this frame)
  was = pressed;
  if (down(START)) menuNav.select?.(MENU_TOGGLE);
  const [lx = 0, ly = 0, rx = 0, ry = 0] = pad.axes;
  if (menuNav.open) {
    if (down(A)) menuNav.act?.('press');
    if (down(B)) menuNav.act?.('back');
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
  return {
    move: { x: live(lx), y: -live(ly) },
    turn: { x: live(rx), y: -live(ry) },
    boost: pad.buttons[LT]?.value ?? 0,
  };
}
