// Display → Theme (threejs-ui README → Theme): the menus' colours, in one place for both renderers. The page takes
// them as CSS variables on :root (styles.css names no colour of its own for the menus); the XR panels, the Header
// Label's plaque and Controls' drawing take them from `ui`, as canvases can't read variables. Only the menus and
// labels change, not the scene. No framework; copied into `src/` unchanged.
//
//   applyTheme(choice)   the saved choice, or null: the system's light or dark, followed as it changes
//   getTheme(), subscribeTheme(fn)   the theme shown (for useSyncExternalStore: draw again as it changes)
//   themeOptions()       the dropdown's choices: [{ value, label, icon }]
//   ui                   the shown theme's colours: ui.text, ui.ink(0.1)…

// `ink`: what fields and outlines are tinted with, over the panel; `accent`: hover, selected, lit, sliders;
// `panel` windowed (blurred behind), `panelXR` in XR (nothing blurs there), `label` the Header Label's.
const PALETTES = {
  light: {
    scheme: 'light', text: '#1b2333', strong: '#111827', muted: '#566077', ink: '20 32 64', accent: '37 110 230',
    panel: 'rgba(246, 248, 252, 0.95)', panelXR: 'rgba(246, 248, 252, 0.95)', label: 'rgba(246, 248, 252, 0.95)',
    border: 'rgba(20, 32, 64, 0.22)', well: 'rgba(20, 32, 64, 0.07)', wellBorder: 'rgba(20, 32, 64, 0.2)',
    link: '#1557c0', warn: '#c02626', warnBar: '#e03c3c', good: '#0b7a55', caution: '#8a5a00', slab: '#c9d0de', slabEdge: '#8f9bb5',
  },
  dark: {
    scheme: 'dark', text: '#e8ecf6', strong: '#ffffff', muted: '#9aa3b8', ink: '255 255 255', accent: '90 160 255',
    panel: 'rgba(10, 14, 28, 0.72)', panelXR: 'rgba(12, 16, 28, 0.9)', label: 'rgba(10, 14, 28, 0.85)',
    border: 'rgba(255, 255, 255, 0.14)', well: 'rgba(0, 0, 0, 0.22)', wellBorder: 'rgba(255, 255, 255, 0.16)',
    link: '#8fbcff', warn: '#ff8a8a', warnBar: '#ff5a5a', good: '#4fd8a8', caution: '#ffc85a', slab: '#1c2230', slabEdge: '#5a6782',
  },
  green: {
    scheme: 'dark', text: '#e4f6ea', strong: '#f4fff7', muted: '#98bfa8', ink: '205 255 222', accent: '62 200 122',
    panel: 'rgba(7, 32, 20, 0.78)', panelXR: 'rgba(8, 34, 21, 0.92)', label: 'rgba(7, 32, 20, 0.88)',
    border: 'rgba(190, 255, 214, 0.18)', well: 'rgba(0, 0, 0, 0.24)', wellBorder: 'rgba(190, 255, 214, 0.18)',
    link: '#86e8ae', warn: '#ff9a8a', warnBar: '#ff6a5a', good: '#6ff0b4', caution: '#ffd36a', slab: '#12382a', slabEdge: '#4d8a68',
  },
  pink: {
    scheme: 'light', text: '#541236', strong: '#430b2a', muted: '#8c3f68', ink: '150 20 90', accent: '236 56 140',
    panel: 'rgba(255, 228, 241, 0.95)', panelXR: 'rgba(255, 228, 241, 0.95)', label: 'rgba(255, 228, 241, 0.95)',
    border: 'rgba(190, 30, 110, 0.28)', well: 'rgba(190, 30, 110, 0.08)', wellBorder: 'rgba(190, 30, 110, 0.24)',
    link: '#a80f60', warn: '#b3201c', warnBar: '#d93a34', good: '#0b7050', caution: '#865200', slab: '#f3b6d3', slabEdge: '#d96aa0',
  },
};
const LABELS = { light: 'Light', dark: 'Dark', green: 'Green', pink: 'Pink' };
const ICONS = { light: 'themeLight', dark: 'themeDark', green: 'themeGreen', pink: 'themePink' };
export const THEMES = Object.keys(PALETTES);
export const themeLabel = (id) => LABELS[id];
export const themeOptions = () => THEMES.map((value) => ({ value, label: LABELS[value], icon: ICONS[value] }));

const lightQuery = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: light)') : null;
const systemTheme = () => (lightQuery?.matches ? 'light' : 'dark');
/** The theme shown for the saved `choice`: itself, or (none, or one that's gone) the system's. */
export const themeOf = (choice) => (Object.hasOwn(PALETTES, choice ?? '') ? choice : systemTheme());

/** The theme shown's colours, read as they're drawn with. `ink`, `accent` take an opacity. */
export const ui = {
  ...PALETTES.dark,
  id: 'dark',
  ink: (a = 1) => `rgb(${PALETTES[ui.id].ink} / ${a})`,
  accent: (a = 1) => `rgb(${PALETTES[ui.id].accent} / ${a})`,
};

const VARS = {
  text: '--text', muted: '--muted', panel: '--panel', panelXR: '--ui-panel-xr', border: '--border', ink: '--ui-ink', accent: '--ui-accent', label: '--ui-label-bg',
  well: '--ui-well-bg', wellBorder: '--ui-well-border', link: '--ui-link', warn: '--ui-warn', warnBar: '--ui-warn-bar', good: '--ui-good', caution: '--ui-caution',
};
const listeners = new Set();
let chosen = null;
let shown = null;

function show() {
  const id = themeOf(chosen);
  if (id === shown) return;
  shown = id;
  const { ink, accent, ...rest } = PALETTES[id];
  Object.assign(ui, rest, { id });
  if (typeof document !== 'undefined') {
    const { style, dataset } = document.documentElement;
    for (const [key, name] of Object.entries(VARS)) style.setProperty(name, PALETTES[id][key]);
    style.colorScheme = rest.scheme;
    dataset.theme = id;
  }
  for (const fn of [...listeners]) fn();
}

export function applyTheme(choice) {
  chosen = choice ?? null;
  show();
}
export const getTheme = () => shown;
export function subscribeTheme(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
lightQuery?.addEventListener?.('change', show);
show(); // (the system's from the page's start, till the saved choice is read)
