import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// MediaPipe's face landmarker (tracker.js) loads its WebAssembly at run time from a
// folder: served here as mediapipe/, from the package itself, in development and in the build,
// so the files are never copied by hand and always match the installed version.
const WASM_DIR = fileURLToPath(new URL('../../node_modules/@mediapipe/tasks-vision/wasm/', import.meta.url));
// For vite.config.js: `plugins: [react(), mediapipeWasm]`.
export const mediapipeWasm = {
  name: 'mediapipe-wasm',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const m = req.url?.match(/\/mediapipe\/([\w.-]+)$/);
      if (!m) return next();
      try {
        const body = readFileSync(WASM_DIR + m[1]);
        res.setHeader('Content-Type', m[1].endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
        res.end(body);
      } catch {
        next();
      }
    });
  },
  generateBundle() {
    for (const file of readdirSync(WASM_DIR)) {
      this.emitFile({ type: 'asset', fileName: `mediapipe/${file}`, source: readFileSync(WASM_DIR + file) });
    }
  },
};
