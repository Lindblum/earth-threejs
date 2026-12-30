// What each input does here, for Options → Controls (controlsGuide.js draws it) and the
// XR Control Guides (ControllerGuide.jsx labels the controllers with XR_CONTROLS).

/** XR controllers: what each part does, by hand; the XR Control Guides' labels too. */
const GRIP = `Both held: hold the world
Apart / together: scale it
(Scale: Variable)
Turn / move them: turn, drag it
On a menu: take it
Tap twice: dock / undock
Tap 3 times: menus here`;
const TRIGGER = `Point and press a menu
Pull while moving: faster
At a place's name, a world in the sky, or\nthe minimap, pressed and let go: fly there`;
export const XR_CONTROLS = {
  left: {
    'xr-standard-trigger': TRIGGER,
    'xr-standard-squeeze': GRIP,
    'xr-standard-thumbstick': `Move where it points
(point down: come down)
Pointing at a menu: scroll it
Its menu pointed at: step through
Press: this hand's menus / back
Holding a menu: push / pull, roll`,
    'x-button': 'In menus: choose',
    'y-button': 'Menu open: back a level / close',
  },
  right: {
    'xr-standard-trigger': TRIGGER,
    'xr-standard-squeeze': GRIP,
    'xr-standard-thumbstick': `Up / down: rise, come down
Left / right: turn
Pointing at a menu: scroll it
Its menu pointed at: step through
Press: this hand's menus / back
Holding a menu: push / pull, roll`,
    'a-button': 'In menus: choose',
    'b-button': 'Menu open: back a level / close',
  },
};
/** Each input's controls (see controlsGuide.js): no gamepad controls yet. */
export const CONTROLS = {
  mk: {
    mouse: {
      left: 'Drag: move over the Earth\n(on the sky: turn the view;\non the minimap: spin the world)\nClick a place\'s name, or a world\nin the sky: fly there\nClick the minimap: fly to that place\nTile Status on, click: a tile\'s\nfiner tiles asked for again',
      middle: 'Drag: move over the Earth\n(on the sky: turn the view)',
      right: 'Drag: look round, on the spot\nShift + drag: spin the world\nround its centre',
      wheel: 'Scale, about the mouse',
    },
    keys: [
      { keys: ['W', 'A', 'S', 'D', '/', '↑', '←', '↓', '→'], action: 'Move' },
      { keys: ['Shift'], action: 'Held: move faster' },
      { keys: ['Q', '/', 'E'], action: 'Turn' },
      { keys: ['R', '/', 'F'], action: 'Scale up / down' },
      { keys: ['PgUp', '/', 'PgDn'], action: 'Scale up / down' },
      { keys: ['Enter', '/', 'Esc'], action: 'Options' },
      { keys: ['Alt', 'C'], action: 'Camera Tracking' },
      { keys: ['Alt', '2'], action: 'View Mode: Normal (2D)' },
      { keys: ['Alt', '3'], action: 'View Mode: 3D: SBS (Half)' },
      { keys: ['Alt', 'P'], action: 'Performance on / off' },
      { keys: ['Alt', 'L'], action: 'Location Markers on / off' },
      { keys: ['Alt', 'M'], action: 'Minimap on / off' },
      { keys: ['Alt', 'T'], action: 'Tile Status on / off' },
      { keys: ['W', 'S', '/', '↑', '↓'], action: 'Mouse over a menu: step through it' },
      { keys: ['A', 'D', '/', '←', '→'], action: 'Mouse over a menu: set a slider' },
      { keys: ['Enter', '/', 'Space'], action: 'Mouse over a menu: press' },
      { keys: ['Backspace'], action: 'Mouse over a menu: back a level' },
    ],
  },
  touch: {
    tap: "Tap a place's name, a world in the sky, or a place on the minimap: fly there\nTile Status on, a tile: its finer tiles asked for again",
    drag: 'Drag: move over the world, or spin it from space\n(on the minimap: spin the world)',
    pinch: 'Pinch: scale, about the fingers',
    twist: 'Twist: turn',
    twoDrag: 'Two-finger drag: the same',
    tilt: 'Two fingers side by side, up / down: tilt',
  },
  pad: {
    L: `Fly the way you look
(look down: come down)`,
    L3: 'Faster (till let go)',
    R: 'Turn; up / down: tilt',
    R3: 'Orbit: User / Object',
    view: 'Orbit: User / Object',
    LT: 'Zoom out',
    RT: 'Zoom in',
    LB: 'Roll left (with RB: level)',
    RB: 'Roll right (with LB: level)',
    start: 'Options',
    dpad: `↑ / ↓: rise / sink
In Options: step;
← / →: set a slider`,
    A: 'Fly to the name in the middle\nof the view (lit blue)\nIn Options: press',
    B: 'In Options: back a level / close', // (Circle on a PlayStation pad)
  },
  xr: XR_CONTROLS,
};

/** Controls → Orbit: Object: the right button and the right stick spin the world round its centre; Shift + right-drag looks round. */
const ORBIT_OBJECT = {
  right: 'Drag: spin the world\nround its centre\nShift + drag: look round, on the spot',
  R: 'Go round the world\n(it spins round its centre)',
};

/**
 * The controls at Display → Scale: 1:1 (`realScale`: the world kept at real size, what scaled moves you instead) and
 * Controls → Orbit: Object (`orbitObject`), else CONTROLS.
 */
export function controlsFor(realScale, orbitObject = false) {
  if (!realScale && !orbitObject) return CONTROLS;
  const { mk, touch, pad } = CONTROLS;
  return {
    ...CONTROLS,
    touch: realScale ? { ...touch, pinch: 'Pinch: toward / away from the fingers' } : touch,
    pad: orbitObject ? { ...pad, R: ORBIT_OBJECT.R } : pad,
    mk: {
      mouse: {
        ...mk.mouse,
        ...(orbitObject && { right: ORBIT_OBJECT.right }),
        ...(realScale && { wheel: `Toward / away from the ground
in the middle of the view` }),
      },
      keys: realScale ? mk.keys.map((k) => (k.action === 'Scale up / down' ? { ...k, action: 'Toward / away from the middle' } : k)) : mk.keys,
    },
  };
}
