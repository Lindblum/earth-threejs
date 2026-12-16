import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

// Display → Stats' frame figures, measured in the render loop itself (the
// headset's, in XR: the page's own animation frames don't keep its pace).
// Over the last second:
//   - frames drawn, and the display's refresh (the headset's, in XR)
//   - frame times: the mean and the worst (start to start)
//   - missed refreshes: frames that took longer than 1.5 refreshes (in XR,
//     each is a frame the headset filled in by warping the last)
//   - the CPU's share: from a frame's start until its drawing's been handed
//     to the GPU (JavaScript and draw calls, not the GPU's own time). Far
//     under a refresh while refreshes are missed: the GPU's the limit.
//   - draw calls and triangles, every render of the frame together (the
//     ground and buildings captures included), both eyes
//   - the resolution drawn at (an eye's, in XR)

const WINDOW_MS = 1000;

/** Measures frames while `active`; returns a ref whose `.current` is the last second's summary, or null. */
export function useFramePerf(gl, scene, session, active) {
  const summary = useRef(null);
  const s = useRef({ intervals: [], cpu: [], calls: 0, triangles: 0, frames: 0, start: 0, last: 0, frameStart: 0 }).current;

  // the CPU's share ends as the scene's been drawn (the main render, the last of the frame)
  useEffect(() => {
    if (!active) return;
    const before = gl.info.autoReset;
    gl.info.autoReset = false; // (every render of a frame counted together: reset at the frame's start)
    const prior = scene.onAfterRender;
    scene.onAfterRender = (...args) => {
      prior?.(...args);
      if (s.frameStart) s.cpuEnd = performance.now();
    };
    return () => {
      gl.info.autoReset = before;
      scene.onAfterRender = prior;
      summary.current = null;
      Object.assign(s, { intervals: [], cpu: [], calls: 0, triangles: 0, frames: 0, start: 0, last: 0, frameStart: 0 });
    };
  }, [gl, scene, active, s]);

  // (before every other frame callback)
  useFrame(() => {
    if (!active) return;
    const now = performance.now();
    // the frame before's
    if (s.frameStart) {
      s.intervals.push(now - s.last);
      if (s.cpuEnd > s.frameStart) s.cpu.push(s.cpuEnd - s.frameStart);
      s.calls += gl.info.render.calls;
      s.triangles += gl.info.render.triangles;
      s.frames++;
    } else s.start = now;
    gl.info.reset();
    s.last = s.frameStart = now;
    s.cpuEnd = 0;
    if (now - s.start < WINDOW_MS || !s.frames) return;

    const hz = session?.frameRate || null;
    const sorted = [...s.intervals].sort((a, b) => a - b);
    const period = hz ? 1000 / hz : Math.min(1000 / 60, sorted[Math.floor(sorted.length * 0.1)]); // (outside XR: the refresh, about the quickest frames', 60 Hz at least)
    const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
    const size = gl.getDrawingBufferSize(_size);
    summary.current = {
      fps: Math.round((s.frames * 1000) / (now - s.start)),
      hz: hz ? Math.round(hz) : null,
      meanMs: mean(s.intervals),
      worstMs: sorted[sorted.length - 1],
      missed: s.intervals.filter((t) => t > period * 1.5).length,
      cpuMs: mean(s.cpu),
      calls: Math.round(s.calls / s.frames),
      triangles: Math.round(s.triangles / s.frames),
      width: gl.xr.isPresenting ? Math.round(size.x / 2) : size.x,
      height: size.y,
      xr: gl.xr.isPresenting,
    };
    Object.assign(s, { intervals: [], cpu: [], calls: 0, triangles: 0, frames: 0, start: now });
  }, -1000);

  return summary;
}

const _size = new THREE.Vector2();

const ms = (t) => (t == null ? '–' : `${t < 10 ? t.toFixed(1) : Math.round(t)} ms`);
const count = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e4 ? `${Math.round(n / 1e3)} k` : String(n));

/** The stats well's rows for a summary (useFramePerf's): [label, value]. */
export function perfRows(p) {
  if (!p) return [['Frame rate', '–']];
  return [
    ['Frame rate', p.hz ? `${p.fps} fps of ${p.hz} Hz` : `${p.fps} fps`],
    ['Frame time', `${ms(p.meanMs)} · worst ${ms(p.worstMs)}`],
    ['Missed frames', `${p.missed} a second`],
    ['CPU', `${ms(p.cpuMs)} a frame`],
    ['Drawn', `${count(p.calls)} calls · ${count(p.triangles)} triangles`],
    ['Resolution', `${p.width} × ${p.height}${p.xr ? ' an eye' : ''}`],
  ];
}
