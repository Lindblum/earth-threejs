// Layers → Lighting: Sun, each world lit by the Sun from where it is now (day, night, phases), or Overhead,
// every place lit from straight above it (toward its world's centre), so it's midday all over.

export const LIGHTINGS = ['sun', 'overhead'];

/** 1: Overhead. One uniform shared by everything lit: the Earth's shaders (atmosphere.js), the other worlds', their rings, the minimap. */
export const overhead = { value: 0 };

export function setLighting(lighting) {
  overhead.value = lighting === 'overhead' ? 1 : 0;
}
