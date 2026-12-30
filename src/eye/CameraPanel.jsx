// Controls → Camera Tracking: one panel, centred over the app, for the camera's features. The camera's
// picture with the head drawn over it (green where the camera follows it well, amber near the picture's
// edge, red out of range), then Set Home Position and Camera FoV, and Head Tracking and Head Turning,
// each with its settings. What it shows is steadied as the app's is (head.js).
// Keys: Esc (or the pad's B) closes it; R3, or a right click on the picture, sets home.

import { useEffect, useRef, useState } from 'react';
import Icon from '../Icon.jsx';
import { playTick } from '../sound.js';
import { HeadTracker, offsetText } from './head.js';
import { drawHeadPicture, headOutline } from './headPicture.js';
import { EYE_SMOOTHING, HEAD_PARALLAX, HEAD_SMOOTHING, TURN_MULTIPLIER } from './options.js';
import { CAMERA_FOV, headCheck, homePlace, loadHome, movesText, saveFov, saveHome } from './position.js';
import { read, write } from './store.js';
import './camera.css';

const SIZE_KEY = 'calPanel';
const PICTURE_KEY = 'eyePane.camera';
const LOST_MS = 300; // (a frame or two without a face isn't out of sight)

const percent = (v) => `${Math.round(v * 100)}%`;

/** "Name: Value", as the menu's fields read. `data-switch`: an On / Off, for an app whose styles draw those as switches. */
function FieldLabel({ text }) {
  const [name, value] = text.split(': ');
  return (
    <span className="label">
      <span className="name">{value ? `${name}:` : name}</span>
      {value && (
        <span className="value" data-switch={value === 'On' || value === 'Off' ? value : undefined}>
          {value}
        </span>
      )}
    </span>
  );
}

function ButtonField({ icon, label, ...props }) {
  return (
    <button className="menu-btn" {...props}>
      <Icon name={icon} />
      <FieldLabel text={label} />
    </button>
  );
}

function SliderField({ icon, label, spec, value, onChange, title, disabled }) {
  return (
    <label className={`menu-btn menu-slider${disabled ? ' disabled' : ''}`} title={title}>
      <Icon name={icon} />
      <FieldLabel text={label} />
      <input type="range" min={spec.min} max={spec.max} step={spec.step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

/** The camera's picture, its width set by its bottom-right corner (kept; a double-click there: as it was), its height by its aspect. */
function Picture({ canvas, onSetHome }) {
  const box = useRef(null);
  useEffect(() => {
    const el = box.current;
    el.style.width = read(PICTURE_KEY)?.w ?? '';
    // (a drag of the corner sets the inline width)
    const watch = new ResizeObserver(() => el.style.width && write(PICTURE_KEY, { w: el.style.width }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div
      ref={box}
      className="cam-picture"
      onDoubleClick={(e) => {
        if (e.target !== box.current) return;
        box.current.style.width = '';
        write(PICTURE_KEY, null);
      }}
    >
      <canvas
        ref={canvas}
        onContextMenu={(e) => {
          e.preventDefault();
          onSetHome();
        }}
        title="Right click (or R3): set where you sit now as your home position"
      />
    </div>
  );
}

/** The panel's corner: drags it to a size (both sides alike, as it stays in the middle); a double-click, null: as it was. */
function Corner({ onResize }) {
  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const corner = e.currentTarget;
    const { offsetWidth, offsetHeight } = corner.closest('.cam-panel');
    const { clientX, clientY } = e;
    const within = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    corner.setPointerCapture(e.pointerId);
    const onMove = (m) =>
      onResize({
        width: within(offsetWidth + 2 * (m.clientX - clientX), 200, window.innerWidth - 24),
        height: within(offsetHeight + 2 * (m.clientY - clientY), 120, window.innerHeight - 24),
      });
    const ends = ['pointerup', 'pointercancel'];
    const onEnd = () => {
      corner.removeEventListener('pointermove', onMove);
      ends.forEach((type) => corner.removeEventListener(type, onEnd));
    };
    corner.addEventListener('pointermove', onMove);
    ends.forEach((type) => corner.addEventListener(type, onEnd));
  };
  return <div className="cam-resize" onPointerDown={onPointerDown} onDoubleClick={() => onResize(null)} title="Resize (double-click to fit)" />;
}

/** `tracker`: the camera's (tracker.js); `settings` and `onSetting({ … })`: the app's; `onClose()`. */
export default function CameraPanel({ tracker, settings, onSetting, onClose }) {
  const [size, setSize] = useState(() => read(SIZE_KEY));
  const [, setStatus] = useState(tracker.status); // (drawn again as the camera starts, or fails)
  useEffect(() => tracker.subscribe((what) => what === 'status' && setStatus(tracker.status)), [tracker]);
  const [fov, setFov] = useState(tracker.fov);
  const [home, setHome] = useState(() => loadHome(settings.camera));
  const [words, setWords] = useState({ text: null, ok: false });
  const canvas = useRef(null);
  const [head] = useState(() => new HeadTracker());
  head.setSmoothing(settings.headSmoothing, settings.eyeSmoothing);
  const place = homePlace(home, fov);
  useEffect(() => head.setHome(home && { ...home, place }), [head, home, fov]);

  const seen = () => tracker.latest?.face && head.place;
  const setHomeHere = () => {
    if (!seen()) return;
    playTick();
    const { videoWidth, videoHeight } = tracker.video;
    const next = { place: [...head.place], forward: [...head.facing], outline: tracker.latest.outline, envelope: headOutline(tracker.latest, videoWidth, videoHeight), fov };
    saveHome(tracker.deviceId, next);
    setHome(next);
  };
  const close = () => {
    playTick();
    onClose();
  };
  const now = useRef({});
  now.current = { setHomeHere, close, home, turning: settings.headTurning };

  useEffect(() => {
    // (its own keys: the app's and the menu's don't hear them)
    const onKey = (e) => {
      e.stopPropagation();
      if (e.code !== 'Escape' && e.code !== 'Backspace') return;
      e.preventDefault();
      if (!e.repeat) now.current.close();
    };
    window.addEventListener('keydown', onKey, true);
    let frame = 0;
    let last = null; // the last frame with a face
    let was = [true, true]; // (B and R3, held as it opens: not a press)
    const tick = (t) => {
      frame = requestAnimationFrame(tick);
      const pads = [...(navigator.getGamepads?.() ?? [])].filter((p) => p?.connected);
      const down = [1, 11].map((i) => pads.some((p) => p.buttons[i]?.pressed));
      const pressed = down.map((d, i) => d && !was[i]);
      was = down;
      if (pressed[0]) return now.current.close();
      if (pressed[1]) now.current.setHomeHere();
      let { latest } = tracker;
      if (latest?.face) last = latest;
      else if (last && t - last.time < LOST_MS) latest = last;
      head.read(latest);
      const check = headCheck(latest);
      const text = !check ? null : movesText(check) ?? (now.current.home ? `Head: ${offsetText(head.away())}` : 'Face found: press Set Home Position as you look at the screen');
      const ok = Boolean(check && !check.outside && !check.edge);
      setWords((w) => (w.text === text && w.ok === ok ? w : { text, ok }));
      const { video } = tracker;
      const c = canvas.current;
      if (!c) return;
      if (video.videoWidth) c.parentElement.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
      drawHeadPicture(c, video, latest, last, now.current.home, now.current.turning ? head.turn(t) : null);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      cancelAnimationFrame(frame);
    };
  }, [tracker, head]);

  const { headTracking, headParallax, headSmoothing, headTurning, turnMultiplier, eyeSmoothing } = settings;
  const press = (change) => () => {
    playTick();
    onSetting(change);
  };
  // (a click outside the panel closes it: pressed and let go there, not a drag out of the panel)
  const pressedOutside = useRef(false);
  return (
    <div
      className="cam-layer"
      onPointerDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => e.target === e.currentTarget && pressedOutside.current && close()}
    >
      <aside className="hud cam-panel" style={size ? { '--hud-width': `${size.width}px`, '--hud-height': `${size.height}px` } : undefined}>
        <header>
          <button className="collapse" onClick={close} aria-label="Close" title="Close (Esc, the pad's B, or a click outside)">
            <Icon name="calibrate" />
          </button>
          <h1>Camera Tracking</h1>
        </header>
        <div className="hud-body">
          <Picture canvas={canvas} onSetHome={setHomeHere} />
          <p className={`cam-words${words.text ? (words.ok ? ' ok' : ' move') : ''}`}>
            {tracker.status === 'error' ? tracker.error : tracker.status !== 'on' ? 'Starting the camera…' : words.text ?? 'Looking for your face…'}
          </p>
          <div className="cam-fields">
            <ButtonField
              icon="calSeat"
              label={place ? `Set Home Position: ${Math.round(-place[2])} cm` : 'Set Home Position'}
              disabled={!words.text}
              onClick={setHomeHere}
              title="Sit as you'll play, look at the middle of the screen, and press: where you are and the way you face become home, for Head Tracking and Head Turning (or R3, or a right click on the picture). The distance is home's, from the camera"
            />
            <SliderField
              icon="calCamera"
              label={`Camera FoV: ${fov}°`}
              spec={CAMERA_FOV}
              value={fov}
              onChange={(v) => {
                setFov(v);
                saveFov(v);
                tracker.fov = v; // (the head's distance by it)
              }}
              title="Your camera's field of view, corner to corner (diagonal; 78° is usual). Press Set Home Position, then set this until the distance shown there matches your face's real distance from the camera as you pressed it"
            />
            <ButtonField
              icon={headTracking ? 'headOn' : 'headOff'}
              label={`Head Tracking: ${headTracking ? 'On' : 'Off'}`}
              onClick={press({ headTracking: !headTracking })}
              title="The in-game camera goes where your head goes: lean to look round things"
            />
            <SliderField
              icon="calParallax"
              label={`Motion Multiplier: ${percent(headParallax)}`}
              spec={HEAD_PARALLAX}
              value={headParallax}
              disabled={!headTracking}
              onChange={(v) => onSetting({ headParallax: v })}
              title="Head Tracking: how far the in-game camera moves for a move of your head (100%: as far)"
            />
            <SliderField
              icon="calSmooth"
              label={`Tracking Smoothing: ${percent(headSmoothing)}`}
              spec={HEAD_SMOOTHING}
              value={headSmoothing}
              disabled={!headTracking}
              onChange={(v) => onSetting({ headSmoothing: v })}
              title="Head Tracking: more, less jitter but slower to follow your head; less, quicker but shakier"
            />
            <ButtonField
              icon={headTurning ? 'eyeOn' : 'eyeOff'}
              label={`Head Turning: ${headTurning ? 'On' : 'Off'}`}
              onClick={press({ headTurning: !headTurning })}
              title="The view turns with your face, and back as you face home again. The blue ring shows how far"
            />
            <SliderField
              icon="calSpeed"
              label={`Turn Multiplier: ${percent(turnMultiplier)}`}
              spec={TURN_MULTIPLIER}
              value={turnMultiplier}
              disabled={!headTurning}
              onChange={(v) => onSetting({ turnMultiplier: v })}
              title="Head Turning: how far the view turns for a turn of your face (100%: as far)"
            />
            <SliderField
              icon="calSmooth"
              label={`Path Smoothing: ${percent(eyeSmoothing)}`}
              spec={EYE_SMOOTHING}
              value={eyeSmoothing}
              disabled={!headTurning}
              onChange={(v) => onSetting({ eyeSmoothing: v })}
              title="Head Turning: how steadily the view follows your face (more, steadier but slower to catch up; less, quicker but jittery)"
            />
          </div>
        </div>
        <Corner
          onResize={(s) => {
            setSize(s);
            write(SIZE_KEY, s);
          }}
        />
      </aside>
    </div>
  );
}
