// An On / Off setting drawn as a switch in place of the word (threejs-ui README → Principles), for both renderers.
// Its label stays "Name: On" / "Name: Off", as the menu's model has it; only the drawing changes. No framework;
// copied into `src/` unchanged, with toggle.css.
//
//   isToggle(item)     whether a menu item is one: not a dropdown, slider or group that happens to read Off
//   switchState(value) 'On', 'Off', or undefined: the page's `data-switch`, on the value's element (toggle.css)
//   toggleProps(item)  what its button says of itself to a screen reader (nothing, when it's no toggle)
//   drawSwitch(…)      on an XR panel's canvas; SWITCH_W: how wide

import { ui } from './theme.js';

export const SWITCH_W = 80; // canvas px: the page's switch at the XR panels' scale
const SWITCH_H = 42;
const KNOB = 16; // the knob's radius

export const switchState = (value) => (value === 'On' || value === 'Off' ? value : undefined);

export const isToggle = (item) => !(item.slider || item.dropdown || item.group || item.section) && /: (On|Off)$/.test(item.label);

export function toggleProps(item) {
  if (!isToggle(item)) return {};
  const at = item.label.lastIndexOf(': ');
  return { role: 'switch', 'aria-checked': item.label.slice(at + 2) === 'On', 'aria-label': item.label.slice(0, at) };
}

/** The switch, its right end at `right` and its middle at `cy`: the knob at the right, the track in the accent, while it's `on`. */
export function drawSwitch(ctx, right, cy, on) {
  const x = right - SWITCH_W;
  ctx.beginPath();
  ctx.roundRect(x, cy - SWITCH_H / 2, SWITCH_W, SWITCH_H, SWITCH_H / 2);
  ctx.fillStyle = on ? ui.accent() : ui.ink(0.3);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(on ? right - SWITCH_H / 2 : x + SWITCH_H / 2, cy, KNOB, 0, Math.PI * 2);
  ctx.fillStyle = '#fff'; // (in every theme: it sits on the track)
  ctx.fill();
}
