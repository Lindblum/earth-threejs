// The colours of the air's temperature: the wind's streaks (windShared.js) and the clouds' tops (cloudShared.js).
// How much of them shows: Layers → Temperature Saturation.

/** 0 (none: the wind grey, the clouds white) to 1 (the full colours). One uniform, shared by them all. */
export const temperatureSaturation = { value: 0.45 };

export function setTemperatureSaturation(share) {
  temperatureSaturation.value = share;
}

/**
 * - temperatureColor(c): the colour (linear) of c °C: light blue cold, grey mild, orange warm
 * (guarded: a shader may take it in twice, with the wind's and the clouds')
 */
export const TEMPERATURE_GLSL = /* glsl */ `
#ifndef TEMPERATURE_COLOURS
#define TEMPERATURE_COLOURS
uniform float temperatureSaturation;
vec3 temperatureRamp(float c) {
  if (c < -20.0) return vec3(0.42, 0.68, 1.0);
  if (c < 4.0) return mix(vec3(0.42, 0.68, 1.0), vec3(0.66, 0.83, 1.0), (c + 20.0) / 24.0);
  if (c < 11.0) return mix(vec3(0.66, 0.83, 1.0), vec3(0.8, 0.8, 0.82), (c - 4.0) / 7.0);
  if (c < 16.0) return vec3(0.8, 0.8, 0.82);
  if (c < 24.0) return mix(vec3(0.8, 0.8, 0.82), vec3(1.0, 0.62, 0.3), (c - 16.0) / 8.0);
  return mix(vec3(1.0, 0.62, 0.3), vec3(1.0, 0.42, 0.12), clamp((c - 24.0) / 10.0, 0.0, 1.0));
}
vec3 temperatureColor(float c) { return pow(temperatureRamp(c), vec3(2.2)); }
#endif
`;
