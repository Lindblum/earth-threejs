import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HeadWatch } from './headWatch.js';
import { homePlace, loadHome } from './position.js';
import { nameApp } from './store.js';
import { EyeTracker, allowCameras, cameraError, listCameras, turnedDown } from './tracker.js';

/**
 * The camera tracking's state (threejs-ui CAMERA.md). `app`: what it keeps is under this name;
 * `settings`: the app's, with CAMERA_DEFAULTS' (options.js); `inXR`: the camera's let go.
 *   open, setOpen(bool)   the Camera Tracking panel
 *   tracker               the camera's (tracker.js): `latest`, its last frame, for HeadTracker's read()
 *   home                  { place, forward } for HeadTracker's setHome(), or null (none set)
 *   headTracking, headTurning   whether each is at work now (its setting on, the camera running, not in XR)
 *   cameras, cameraError  the menu's `env` (cameraItems)
 *   allow()               the Camera dropdown's ALLOW_CAMERAS chosen
 *   guide()               what HeadGuide.jsx draws now
 *   error                 why the camera isn't working, or null (null too if the user turned it down: that's an answer, not an error)
 */
export function useCameraTracking({ app, settings, inXR = false, startOpen = false }) {
  const tracker = useMemo(() => {
    nameApp(app);
    return new EyeTracker();
  }, [app]);
  const [open, setOpen] = useState(startOpen);
  const [cameras, setCameras] = useState([]);
  const [problem, setProblem] = useState(null);
  const [status, setStatus] = useState('off');
  const { camera } = settings;
  const usable = Boolean(camera) && !inXR;
  const wanted = usable && Boolean(settings.headTracking || settings.headTurning);
  const running = usable && status === 'on';
  const headTracking = running && Boolean(settings.headTracking);
  const headTurning = running && Boolean(settings.headTurning);

  // the cameras (their names come once one has been allowed)
  const list = useCallback(() => listCameras().then(setCameras).catch(() => {}), []);
  useEffect(() => {
    list();
    navigator.mediaDevices?.addEventListener?.('devicechange', list);
    const off = tracker.subscribe((what) => {
      if (what !== 'status') return;
      setStatus(tracker.status);
      if (tracker.status === 'on' || tracker.status === 'error') list(); // (turned down, they're hidden again)
    });
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', list);
      off();
    };
  }, [tracker, list]);
  const use = useRef(null); // the camera to be on now, or null
  const allow = useCallback(() => {
    setProblem(null);
    allowCameras()
      .then(() => use.current && tracker.start(use.current)) // (turned down before, and wanted: now it can)
      .catch((e) => !turnedDown(e) && setProblem(cameraError(e)))
      .then(list);
  }, [tracker, list]);

  // the camera's on while the panel's open, or either feature is wanted
  const on = usable && (open || wanted);
  use.current = on ? camera : null;
  useEffect(() => {
    if (on) tracker.start(camera);
    else tracker.stop();
  }, [on, camera, tracker]);
  useEffect(() => () => tracker.stop(), [tracker]);

  // home as the panel leaves it
  const home = useMemo(() => {
    const kept = loadHome(camera);
    return kept && { ...kept, place: homePlace(kept, tracker.fov) };
  }, [camera, open, tracker]);

  // the head near the edge of the camera's picture, or out of it (the panel shows it itself)
  const watch = useRef(null);
  const watching = on && !open;
  useEffect(() => {
    watch.current = watching ? new HeadWatch() : null;
  }, [watching, camera]);
  const guide = useCallback(() => {
    const { videoWidth: w, videoHeight: h } = tracker.video;
    return watch.current && tracker.status === 'on' && w && h ? watch.current.update(tracker.latest, performance.now(), w, h) : null;
  }, [tracker]);

  return { open, setOpen, tracker, home, headTracking, headTurning, cameras, cameraError: problem, allow, guide, error: on && status === 'error' && !tracker.turnedDown ? tracker.error : null };
}
