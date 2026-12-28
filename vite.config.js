import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { mediapipeWasm } from './src/eye/mediapipeWasm.js';

// The XR headset emulator is only used in dev; stub it out of production bundles so its ~6 MB of sample rooms aren't shipped.
const stubXrEmulator = {
  name: 'stub-xr-emulator',
  apply: 'build',
  enforce: 'pre',
  resolveId(source, importer) {
    if (source === './emulate.js' && /[\\/]@pmndrs[\\/]xr[\\/]/.test(importer ?? '')) {
      return '\0xr-emulator-stub';
    }
  },
  load(id) {
    if (id === '\0xr-emulator-stub') return 'export function emulate() {}';
  },
};

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const BASE = './';

// Options → About's Version (src/about.js): package.json's, the commit and the day it was built; in
// development no commit (the page is whatever the files are now).
function buildInfo(command) {
  const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
  let commit = null;
  if (command === 'build') {
    try {
      commit = execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      commit = 'no commit'; // (built outside git)
    }
  }
  return { version, commit, date: new Date().toISOString().slice(0, 10) };
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, ROOT, '');
  return {
    define: { __BUILD__: JSON.stringify(buildInfo(command)) },
    plugins: [react(), stubXrEmulator, mediapipeWasm, ...(mode === 'xr' ? [basicSsl()] : [])],
    base: BASE,
    resolve: { dedupe: ['three'] },
    server: {
      host: mode === 'xr' ? true : 'localhost', port: 5177, allowedHosts: env.NGROK_HOST ? [env.NGROK_HOST] : [],
    },
    preview: {
      host: mode === 'xr' ? true : 'localhost', port: 5277, allowedHosts: env.NGROK_HOST ? [env.NGROK_HOST] : [],
    },
  };
});
