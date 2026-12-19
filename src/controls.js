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
Twice at the Moon / Earth: fly there`;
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
    'y-button': 'In menus: back a level / close',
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
    'b-button': 'In menus: back a level / close',
  },
};
/** Each input's controls (see controlsGuide.js): no gamepad controls yet. */
export const CONTROLS = {
  mk: {
    mouse: {
      left: 'Drag: move over the Earth\nDouble-click the Moon / Earth:\nfly there\nTile Status on, click: a tile\'s\nfiner tiles asked for again',
      middle: 'Drag: look round, on the spot',
      right: 'Drag: swing round the point\n(across: turn; up / down: tilt)',
      wheel: 'Scale, about the mouse',
    },
    keys: [
      { keys: ['W', 'A', 'S', 'D', '/', '↑', '←', '↓', '→'], action: 'Move' },
      { keys: ['Shift'], action: 'Held: move faster' },
      { keys: ['Q', '/', 'E'], action: 'Turn' },
      { keys: ['R', '/', 'F'], action: 'Scale up / down' },
      { keys: ['Enter', '/', 'Esc'], action: 'Options' },
      { keys: ['W', 'S', '/', '↑', '↓'], action: 'Mouse over a menu: step through it' },
      { keys: ['A', 'D', '/', '←', '→'], action: 'Mouse over a menu: set a slider' },
      { keys: ['Enter', '/', 'Space'], action: 'Mouse over a menu: press' },
      { keys: ['Backspace'], action: 'Mouse over a menu: back a level' },
    ],
  },
  touch: {
    tap: "Tap, Tile Status on: a tile's finer tiles asked for again",
    doubleTap: 'Double tap the Moon / Earth: fly there',
    drag: 'Drag: move over the Earth',
    pinch: 'Pinch: scale, about the fingers',
    twist: 'Twist: turn',
    twoDrag: 'Two-finger drag: move over the Earth',
    tilt: 'Two fingers side by side, up / down: tilt',
  },
  pad: {
    L: `Fly the way you look
(look down: come down)`,
    L3: 'Faster (till let go)',
    R: 'Turn; up / down: tilt',
    LT: 'Zoom out',
    RT: 'Zoom in',
    start: 'Options',
    dpad: `In Options: step;
← / →: set a slider`,
    A: 'In Options: press',
    B: 'In Options: back a level / close',
  },
  xr: XR_CONTROLS,
};

/** The controls at Display → Scale: 1:1 (the world kept at real size: what scaled moves you instead), else CONTROLS. */
export function controlsFor(realScale) {
  if (!realScale) return CONTROLS;
  const { mk, touch } = CONTROLS;
  return {
    ...CONTROLS,
    touch: { ...touch, pinch: 'Pinch: toward / away from the fingers' },
    mk: {
      mouse: { ...mk.mouse, wheel: `Toward / away from the ground
in the middle of the view` },
      keys: mk.keys.map((k) => (k.action === 'Scale up / down' ? { ...k, action: 'Toward / away from the middle' } : k)),
    },
  };
}
