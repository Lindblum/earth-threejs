// What the camera tracking keeps in this browser (localStorage), under the app's own name: `<app>.<key>`.

let app = 'app';
/** The app's name (useCameraTracking's `app`), set before anything's read. */
export const nameApp = (name) => (app = name);

export function read(key) {
  try {
    return JSON.parse(localStorage.getItem(`${app}.${key}`));
  } catch {
    return null;
  }
}

/** Keeps `value`, or forgets the key (null). */
export function write(key, value) {
  try {
    if (value == null) localStorage.removeItem(`${app}.${key}`);
    else localStorage.setItem(`${app}.${key}`, JSON.stringify(value));
  } catch {
    // (storage blocked: it's forgotten)
  }
}
