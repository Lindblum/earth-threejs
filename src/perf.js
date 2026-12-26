// The Performance panel (threejs-ui README, Performance): what any three.js project can measure of itself, and the
// panel's template. The same file in every project, copied unchanged; no imports, no framework.
//
//   setPerf({ renderer })           once there's one (figures needing it read "–" till then)
//   setPerf({ vsync, maxHz })       Display → VSync; a cap the project paces itself to (null: none)
//   perfFrameStart(t), perfFrameEnd()   round all of a frame's work: before its first callback, after its last render
//                                   (React Three Fiber: addEffect / addAfterEffect; else the animation loop's two ends)
//   watchPerf(open)                 the panel opened or closed: the figures are taken only while it's open
//   subscribePerf, getPerf          for useSyncExternalStore: { heavy, stats }; stats once a second while open
//   performancePanel({ open, perf, rows })   the panel; `rows` ([name, value]): the project's own, after the common ones
//
// CPU Load is the page's own work, a frame's start to its end, against the time a frame has: the display's refresh
// (the headset's own, where it says; else the fastest it has kept up, 60 Hz at least, so a page that's always slow
// doesn't pass for a slow display), or 60 Hz with VSync off. Not in it: workers, and what runs between frames. GPU
// Load is the graphics card's time on the same frame, where the browser tells (EXT_disjoint_timer_query_webgl2).
//
// `heavy` is kept all the time, for projects that ease off by it (what they do is theirs): the CPU's work over
// HEAVY_IN of the budget, or frames late, for ENTER_S; light again under HEAVY_OUT, on time, for LEAVE_S.

export const PERFORMANCE_TOGGLE = 'performance:toggle';

const SMOOTH = 0.05; // each frame's share of the running averages (about the last 20 frames)
export const HEAVY_IN = 0.7;
const HEAVY_OUT = 0.5;
const LATE = 1.25; // frames this much longer than the budget, on average: late
const ENTER_S = 1;
const LEAVE_S = 3;
const WINDOW_MS = 1000; // the figures are over this long
const SAMPLES = 120; // intervals kept for the refresh's estimate...
const ENOUGH = 60; // ...and the fewest it's made from
const RATES = [60, 72, 75, 80, 90, 100, 120, 144, 165, 180, 240];
const DEFAULT_MS = 1000 / 60;

let renderer = null;
let vsync = true;
let maxHz = null;
let watched = false;

let cpuMs = 0; // running averages, for `heavy`
let frameMs = DEFAULT_MS;
let since = 0; // s the condition to flip `heavy` has held
let start = 0;
let last = 0;
let frames = 0;
let intervals = [];
let fastest = DEFAULT_MS; // the refresh (ms), as far as it's been seen
let seenOn = null; // the screen, and whether in XR, that was seen on

let win = null; // the figures being gathered: { start, intervals, cpu, gpu, calls, triangles, frames }
let snapshot = { heavy: false, stats: null };
const listeners = new Set();

export const getPerf = () => snapshot;
export function subscribePerf(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function publish(next) {
  snapshot = { ...snapshot, ...next };
  listeners.forEach((l) => l());
}

export function setPerf(options) {
  if ('renderer' in options && options.renderer !== renderer) {
    release();
    renderer = options.renderer;
    if (watched) take();
  }
  if ('vsync' in options && options.vsync !== vsync) {
    vsync = options.vsync;
    intervals = []; // (frames of the other kind say nothing of the display)
  }
  if ('maxHz' in options) maxHz = options.maxHz;
}

// What the site keeps on this device (its caches, databases: tiles, models, …), asked for as the panel opens and now
// and then after, being slower than the rest. The browser counts it by origin: projects published at one address share it.
const CACHE_EVERY_MS = 10000;
let cacheBytes = null;
let cacheTimer = null;
function askCache() {
  navigator.storage?.estimate?.().then(
    ({ usage }) => (cacheBytes = usage ?? null),
    () => {},
  );
}

export function watchPerf(on) {
  if (on === watched) return;
  watched = on;
  win = null;
  if (on) take();
  else release();
  clearInterval(cacheTimer);
  if (on) {
    askCache();
    cacheTimer = setInterval(askCache, CACHE_EVERY_MS);
  }
  publish({ stats: null });
}

// three resets its counts at every render: while the panel's open they're reset once a frame instead, so all of a frame's renders count
let autoReset = null;
function take() {
  if (!renderer) return;
  autoReset = renderer.info.autoReset;
  renderer.info.autoReset = false;
}
function release() {
  if (renderer && autoReset != null) renderer.info.autoReset = autoReset;
  autoReset = null;
  dropQueries();
}

// --- the GPU's time: a timer query round each frame, read a few frames later ---
let timer = null; // the extension; undefined-like null where there's none
let timerOf = null; // the context it was asked of
let running = null;
let pending = [];

function dropQueries() {
  if (timerOf) {
    if (running) timerOf.endQuery(timer.TIME_ELAPSED_EXT);
    for (const q of [...pending, ...(running ? [running] : [])]) timerOf.deleteQuery(q);
  }
  running = null;
  pending = [];
  timer = timerOf = null;
}
function gpuStart() {
  const gl = renderer.getContext?.();
  if (!gl?.createQuery || gl.isContextLost()) return;
  if (gl !== timerOf) {
    timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    timerOf = timer ? gl : null;
  }
  if (!timer || running || pending.length >= 4 || gl.getQuery(timer.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) return;
  running = gl.createQuery();
  gl.beginQuery(timer.TIME_ELAPSED_EXT, running);
}
function gpuEnd() {
  if (!timerOf) return;
  const gl = timerOf;
  if (running) {
    gl.endQuery(timer.TIME_ELAPSED_EXT);
    pending.push(running);
    running = null;
  }
  while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
    const q = pending.shift();
    // (disjoint: the card's clock changed meanwhile, the time's worth nothing)
    if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) win?.gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
    gl.deleteQuery(q);
  }
}

// --- the display ---
const presenting = () => Boolean(renderer?.xr?.isPresenting);

/** The display's frame time (ms): the headset's own word, else the fastest kept up on this screen. */
function refreshMs() {
  const told = presenting() && renderer.xr.getSession?.()?.frameRate;
  if (told) return 1000 / told;
  // (another screen, or in or out of XR: seen afresh)
  const s = window.screen;
  const on = [presenting(), s?.width, s?.height, s?.availLeft, s?.availTop].join();
  if (on !== seenOn) {
    seenOn = on;
    fastest = DEFAULT_MS;
    intervals = [];
  }
  if (intervals.length >= ENOUGH) {
    const seen = [...intervals].sort((a, b) => a - b)[Math.floor(intervals.length / 4)];
    const hz = 1000 / seen;
    const rate = RATES.find((r) => Math.abs(r - hz) < r * 0.03) ?? Math.min(hz, 240);
    fastest = Math.min(fastest, 1000 / rate);
  }
  return fastest;
}
/** Whether frames keep the display's pace (VSync off, outside XR, they come as fast as they're done). */
const paced = () => vsync || presenting();
let budgetMs = DEFAULT_MS;

if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    last = 0; // (a hidden tab's gap isn't a frame)
    win = null;
  });

/** A frame's work starts. `t`: the animation frame's own time, steadier than the clock's, where there is one. */
export function perfFrameStart(t = performance.now()) {
  start = performance.now();
  const dt = last ? t - last : 0;
  last = t;
  if (dt > 0) {
    frameMs += (Math.min(dt, 250) - frameMs) * SMOOTH;
    if (paced()) {
      intervals.push(dt);
      if (intervals.length > SAMPLES) intervals.shift();
    }
  }
  if (!watched || !renderer) return;
  if (win && dt > 0) win.intervals.push(dt);
  win ??= { start, intervals: [], cpu: 0, gpu: [], calls: 0, triangles: 0, frames: 0 };
  renderer.info.reset();
  gpuStart();
}

/** A frame's work is done, its last render sent. */
export function perfFrameEnd() {
  if (!start) return;
  const now = performance.now();
  const work = now - start;
  cpuMs += (work - cpuMs) * SMOOTH;
  if (++frames % 30 === 0) budgetMs = paced() ? Math.max(refreshMs(), maxHz ? 1000 / maxHz : 0) : DEFAULT_MS;
  const load = cpuMs / budgetMs;
  const late = frameMs > budgetMs * LATE;
  since = (snapshot.heavy ? load < HEAVY_OUT && !late : load > HEAVY_IN || late) ? since + Math.min(0.25, frameMs / 1000) : 0;
  if (since >= (snapshot.heavy ? LEAVE_S : ENTER_S)) {
    since = 0;
    publish({ heavy: !snapshot.heavy });
  }
  if (!watched || !renderer || !win) return;
  gpuEnd();
  win.cpu += work;
  win.calls += renderer.info.render.calls;
  win.triangles += renderer.info.render.triangles;
  win.frames++;
  if (now - win.start < WINDOW_MS || !win.intervals.length) return;
  const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
  const meanMs = mean(win.intervals);
  const cpu = win.cpu / win.frames;
  const gpu = mean(win.gpu);
  const eye = presenting() ? renderer.xr.getCamera().cameras[0]?.viewport : null;
  const canvas = renderer.domElement;
  const stats = {
    fps: 1000 / meanMs,
    hz: paced() ? Math.round(1000 / budgetMs) : null,
    budgetMs,
    cpuMs: cpu,
    gpuMs: gpu,
    gpuTold: Boolean(timer),
    calls: Math.round(win.calls / win.frames),
    triangles: Math.round(win.triangles / win.frames),
    cacheBytes,
    width: eye ? eye.z : canvas.width,
    height: eye ? eye.w : canvas.height,
    eye: Boolean(eye),
  };
  win = null;
  publish({ stats });
}

// --- the panel ---
const ms = (t) => (t == null ? '–' : `${t.toFixed(1)} ms`);
const bytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.round(n / 1e3)} kB`);
const count = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e4 ? `${Math.round(n / 1e3)} k` : String(n));

/** A row with a bar: `share` (0–1 and over) of it full, reddish while `bad`; null: `value` alone. */
const bar = (name, value, share, bad, title) => [name, value, { title, ...(share != null && { meter: Math.min(1, share) }), ...(bad && { warn: true }) }];
const percent = (share) => `${Math.min(999, Math.round(share * 100))}%`;

/** CPU Load or GPU Load: `t` ms of the time a frame has. */
function loadBar(name, t, s, missing, title) {
  const share = t == null ? null : t / s.budgetMs;
  return bar(name, share == null ? missing : percent(share), share, share > HEAVY_IN, share == null ? title : `${title}: ${ms(t)} of the ${ms(s.budgetMs)} a frame has`);
}

/** The Performance panel, of the menu template. It never pauses, dims or takes the controls' focus. */
export function performancePanel({ open, perf, rows = [] }) {
  const s = perf.stats;
  const untold = s && !s.gpuTold;
  const rate = s?.hz ? s.fps / s.hz : null;
  const common = [
    ['Resolution', s ? `${s.width} × ${s.height}${s.eye ? ' an eye' : ''}` : '–'],
    ['Draws/Frame', s ? count(s.calls) : '–'],
    ['Triangles', s ? count(s.triangles) : '–'],
    ['Cache', s?.cacheBytes != null ? bytes(s.cacheBytes) : '–', { title: 'What the site keeps on this device' }],
    bar('Frame Rate', !s ? '–' : s.hz ? `${Math.round(s.fps)}/${s.hz} Hz` : `${Math.round(s.fps)} fps`, rate, rate != null && rate < 1 / LATE, "Frames drawn a second, of the display's refreshes (VSync off: as many as get done)"),
    loadBar('CPU Load', s?.cpuMs, s, '–', "The page's own work each frame"),
    loadBar('GPU Load', s?.gpuMs, s, untold ? 'Not Reported' : '–', untold ? "This browser doesn't tell the graphics card's time" : "The graphics card's work each frame"),
  ];
  return {
    id: 'performance',
    toggle: { id: PERFORMANCE_TOGGLE, icon: 'load', label: open ? 'Hide performance' : 'Show performance' },
    title: 'Performance',
    open,
    items: [{ id: 'performance:well', well: [...common, ...rows] }], // (rows: [name, value, { meter (a bar, 0–1), warn, title }?])
    // (the widest rows, to size the panel by)
    labels: ['Frame Rate: 240/240 Hz', 'CPU Load: 999%', 'GPU Load: 999%'],
    sliderNames: ['Frame Rate', 'CPU Load', 'GPU Load'],
    halfNames: [],
  };
}
