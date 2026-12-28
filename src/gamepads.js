// Controls → Gamepad: which gamepad works the app, windowed (threejs-ui README → Controls; archery-threejs's dropdown).
// Copied unchanged into a project's src/. Auto: the one last used, of those connected, as each project's reader has it;
// or one chosen by name, the others then ignored. Kept with the app's settings as `gamepad`: 'auto', or a pad's key.

import { useSyncExternalStore } from 'react';

export const AUTO = 'auto';
const NONE = 'none'; // (None Found's value: it can't be picked)

// Known pads by maker and model, as the id carries them: Chrome's "Vendor: 054c Product: 09cc", Firefox's "054c-09cc-"
const KNOWN_PADS = {
  '054c:05c4': 'DualShock 4',
  '054c:09cc': 'DualShock 4',
  '054c:0ba0': 'DualShock 4',
  '054c:0ce6': 'DualSense',
  '054c:0df2': 'DualSense Edge',
  '057e:2009': 'Switch Pro Controller',
};

/** A gamepad's name from the browser's id, shortened ("Xbox 360 Controller (XInput STANDARD GAMEPAD)" → "Xbox 360 Controller"). */
export function padName(id = '') {
  const m = /Vendor:\s*([0-9a-f]{4})\s*Product:\s*([0-9a-f]{4})/i.exec(id) ?? /^([0-9a-f]{4})-([0-9a-f]{4})-/i.exec(id);
  const known = m && KNOWN_PADS[`${m[1]}:${m[2]}`.toLowerCase()];
  return known ?? (id.replace(/^[0-9a-f]{4}-[0-9a-f]{4}-/i, '').replace(/\s*\((?:STANDARD GAMEPAD|XInput[^)]*|Vendor:[^)]*)[^)]*\)/gi, '').replace(/\s+/g, ' ').trim() || 'Gamepad');
}

/** The connected pads: [{ key, pad }]. `key`: the id, which stays the same from visit to visit (the index doesn't), numbered where two pads share it. */
function connected() {
  const seen = new Map();
  return [...(navigator.getGamepads?.() ?? [])]
    .filter((p) => p?.connected)
    .map((pad) => {
      const n = (seen.get(pad.id) ?? 0) + 1;
      seen.set(pad.id, n);
      return { key: n > 1 ? `${pad.id} #${n}` : pad.id, pad };
    });
}

let chosen = AUTO;
/** The setting, as the app last drew it: what chosenPads goes by. */
export const choosePad = (key) => (chosen = key || AUTO);

/** The pads the app may read this frame: every one connected (Auto), or just the one chosen (none, while it isn't connected). */
export function chosenPads() {
  const pads = connected();
  return (chosen === AUTO ? pads : pads.filter((p) => p.key === chosen)).map((p) => p.pad);
}

// --- the menu ---

let list = []; // [{ key, id }]
function read() {
  const now = connected().map(({ key, pad }) => ({ key, id: pad.id }));
  if (JSON.stringify(now) === JSON.stringify(list)) return false;
  list = now;
  return true;
}
function subscribe(listener) {
  const check = () => read() && listener();
  window.addEventListener('gamepadconnected', check);
  window.addEventListener('gamepaddisconnected', check);
  const timer = setInterval(check, 1500); // (some browsers miss a pad's going)
  check();
  return () => {
    window.removeEventListener('gamepadconnected', check);
    window.removeEventListener('gamepaddisconnected', check);
    clearInterval(timer);
  };
}
/** React: the connected pads, for the menu: [{ key, id }]. */
export const useGamepads = () => useSyncExternalStore(subscribe, () => list);

/** The dropdown's choices, in list order: [{ value, label, icon, title, disabled }]. `pads`: useGamepads'. */
export const padChoices = (pads = []) => [
  { value: AUTO, label: 'Auto', icon: 'controls', title: 'The gamepad last used' },
  ...pads.map((p, i) => ({ value: p.key, label: `${i + 1}: ${padName(p.id)}`, icon: 'controls', title: p.id })),
  ...(pads.length ? [] : [{ value: NONE, label: 'None Found', disabled: true, title: 'Connect a gamepad and press one of its buttons' }]),
];

/** The menu's item. `dropdown(choices, current)`: the project's own; `inXR`: disabled, as the controllers work it there. */
export function gamepadItem(current = AUTO, pads = [], dropdown, inXR = false) {
  const pad = pads.find((p) => p.key === current);
  return {
    id: 'gamepad',
    label: `Gamepad: ${current === AUTO ? 'Auto' : pad ? padName(pad.id) : 'Not Connected'}`,
    icon: 'controls',
    disabled: inXR,
    dropdown: inXR ? undefined : dropdown(padChoices(pads), current),
    title: inXR ? 'Not in XR: the controllers are used there' : 'Which gamepad is used, if more than one is connected (press a button on a pad for the browser to list it)',
  };
}
