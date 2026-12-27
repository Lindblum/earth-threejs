import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { THEMES, applyTheme, getTheme, subscribeTheme } from './theme.js';

const load = (key) => {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return THEMES.includes(v) ? v : null;
  } catch {
    return null;
  }
};

/**
 * Display → Theme (threejs-ui README → Theme, theme.js) of a React app, by `app`'s name: the one chosen in this
 * browser, else the system's light or dark. → [the theme shown, setTheme(id)].
 */
export function useTheme(app) {
  const key = `${app}.theme`;
  const [choice, setChoice] = useState(() => load(key));
  useLayoutEffect(() => applyTheme(choice), [choice]);
  useEffect(() => {
    if (choice == null) return;
    try {
      localStorage.setItem(key, JSON.stringify(choice));
    } catch {
      // (storage blocked: it's forgotten)
    }
  }, [key, choice]);
  return [useSyncExternalStore(subscribeTheme, getTheme), setChoice];
}
