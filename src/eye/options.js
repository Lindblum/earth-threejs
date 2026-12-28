// Options → Controls' camera settings (threejs-ui CAMERA.md), for the app's menu.js: Camera, Camera
// Tracking (its panel), Head Tracking and Head Turning, with the finer settings' ranges, which only
// the panel shows. No framework.

/** Turn Multiplier: how far the view turns for the face's turn (1: as far). */
export const TURN_MULTIPLIER = Object.freeze({ min: 0.25, max: 5, step: 0.25, default: 2 });
/** Path Smoothing: how much the face's aim is steadied (more: steadier, slower to follow). */
export const EYE_SMOOTHING = Object.freeze({ min: 0, max: 0.95, step: 0.05, default: 0.5 });
/** Motion Multiplier: how far the camera moves for the head's move (1: as far). */
export const HEAD_PARALLAX = Object.freeze({ min: 0.25, max: 5, step: 0.25, default: 2 });
/** Tracking Smoothing: how much the head's place is steadied (more: steadier, slower to follow). */
export const HEAD_SMOOTHING = Object.freeze({ min: 0, max: 0.95, step: 0.05, default: 0.25 });

/** The settings kept with the app's others: its toggles, its sliders ({ id: range }) and what each starts at. */
export const CAMERA_TOGGLES = ['headTracking', 'headTurning'];
export const CAMERA_SLIDERS = { headParallax: HEAD_PARALLAX, headSmoothing: HEAD_SMOOTHING, turnMultiplier: TURN_MULTIPLIER, eyeSmoothing: EYE_SMOOTHING };
export const CAMERA_DEFAULTS = {
  camera: '', // (a deviceId; none: '')
  headTracking: false,
  headTurning: false,
  ...Object.fromEntries(Object.entries(CAMERA_SLIDERS).map(([id, spec]) => [id, spec.default])),
};
/** The items' ids, in the order Controls lists them. */
export const CAMERA_ITEMS = ['camera', 'calibrate', 'headTracking', 'headTurning'];

/** The Camera dropdown's choice that asks the browser for the cameras (useCameraTracking's `allow`). */
export const ALLOW_CAMERAS = 'allow-cameras';
const cameraName = (camera, i) => (camera.label || `Camera ${i + 1}`).replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)/i, '');
const onOff = (v) => (v ? 'On' : 'Off');

/** Whether Head Tracking or Head Turning is on, its camera there. `env`: { cameras }. */
export const usesCamera = (state, env) => (state.headTracking || state.headTurning) && (env.cameras ?? []).some((c) => c.deviceId && c.deviceId === state.camera);

/**
 * The menu's items, in CAMERA_ITEMS' order. `state`: the settings; `env`: { cameras, cameraError }
 * (useCameraTracking's); `dropdown(choices, current)`: the app's own way to make one, for id 'camera',
 * `choices` [{ value, label, icon, title, disabled }]. `words`: { recentre: what sets home ("R3 or the
 * right button"), key: the panel's key, turning: a sentence of the app's own on Head Turning }.
 * `more`: an ellipsis at the button's right (icon `more`): it opens a panel of its own.
 */
export function cameraItems(state, env, dropdown, { recentre = 'R3', key = 'Alt + C', turning = '' } = {}) {
  const hidden = (env.cameras ?? []).some((c) => !c.deviceId);
  const cameras = (env.cameras ?? []).filter((c) => c.deviceId);
  const camera = cameras.findIndex((c) => c.deviceId === state.camera);
  const none = camera < 0;
  const head = !none && Boolean(state.headTracking);
  const turn = !none && Boolean(state.headTurning);
  const NEEDS = 'Choose a Camera first';
  return [
    {
      id: 'camera',
      label: `Camera: ${none ? 'None' : cameraName(cameras[camera], camera)}`,
      icon: 'camera',
      dropdown: dropdown(
        [
          { value: '', label: 'None', icon: 'camera' },
          ...cameras.map((c, i) => ({ value: c.deviceId, label: cameraName(c, i), icon: 'camera', title: c.label || undefined })),
          ...(hidden || !cameras.length
            ? [{ value: ALLOW_CAMERAS, label: hidden ? 'Allow Cameras…' : 'None Found', icon: 'camera', disabled: !hidden, title: hidden ? 'The browser lists the cameras once the page may use one: it asks (blocked before? The camera icon in the address bar lets it be)' : 'No camera is connected' }]
            : []),
        ],
        none ? '' : state.camera,
      ),
      title: env.cameraError ?? 'The webcam facing you, for Head Tracking and Head Turning (choosing one asks to use it; each is turned on below)',
    },
    {
      id: 'calibrate',
      label: 'Camera Tracking',
      icon: 'calibrate',
      more: true,
      disabled: none,
      title: none ? NEEDS : `The camera's picture, your home position, and the finer settings of Head Tracking and Head Turning${key ? ` (or press ${key})` : ''}`,
    },
    {
      id: 'headTracking',
      label: `Head Tracking: ${onOff(head)}`,
      icon: head ? 'headOn' : 'headOff',
      disabled: none,
      title: none ? NEEDS : `The in-app camera goes where your head goes: lean to look round things. ${recentre}: where your head is now becomes home`,
    },
    {
      id: 'headTurning',
      label: `Head Turning: ${onOff(turn)}`,
      icon: turn ? 'eyeOn' : 'eyeOff',
      disabled: none,
      title: none ? NEEDS : `The view turns with your face, and back as you face home again, on top of where the controls point it. ${turning ? `${turning}. ` : ''}${recentre}: the way you face now becomes home`,
    },
  ];
}
