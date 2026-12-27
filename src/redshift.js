// Layers → Redshift: how strongly the stars (starCloud.js), the galaxies near us (galaxyCloud.js), the cosmic web (cosmicWeb.js) and the quasars (quasars.js) are coloured
// by how fast they're measured to go away from us (red) or come toward us (blue), as the shift of their light tells. Always as seen from the Sun, wherever you are.
//
// The colours are a scale, not what an eye would see: a star's own shift, a ten-thousandth, is far too small to see. The scale's logarithmic, for
// one to serve both the stars (tens of km/s) and the furthest galaxies (60,000 km/s, a fifth of light's speed).

/** 0 (none: their own colours) to 1 (only these). One uniform, shared by them all. */
export const redshift = { value: 0 };

export function setRedshift(share) {
  redshift.value = share;
}

export const UNMEASURED = -128;
/** A speed (km/s, away from us; null: not measured) as the data files' int8 has it. */
export const speedCode = (kms) => (kms == null ? UNMEASURED : Math.round(Math.sign(kms) * 12 * Math.log1p(Math.abs(kms) / 5)));

/** The furthest things' (quasars.js), by redshift: past the speeds, on from 113, 127 at a redshift of 8. */
export const redshiftCode = (z) => (z < 0.2 ? speedCode(299792 * z) : Math.min(127, 113 + (14 * Math.log(z / 0.2)) / Math.log(40)));

/** redshifted(own, speed): the colour (as shown, not linear) of something of colour `own` at that speed (as speedCode's); not measured: a dim grey. */
export const REDSHIFT_GLSL = /* glsl */ `
uniform float redshift;
vec3 redshiftRamp(float s) {
  float t = abs(s) / 113.0;
  if (s < 0.0) {
    if (t < 0.2) return mix(vec3(1.0), vec3(0.34, 0.58, 1.0), t / 0.2);
    return mix(vec3(0.34, 0.58, 1.0), vec3(0.16, 0.34, 1.0), min(1.0, (t - 0.2) / 0.2));
  }
  if (t < 0.2) return mix(vec3(1.0), vec3(1.0, 0.64, 0.32), t / 0.2);
  if (t < 0.45) return mix(vec3(1.0, 0.64, 0.32), vec3(1.0, 0.56, 0.24), (t - 0.2) / 0.25);
  if (t < 0.7) return mix(vec3(1.0, 0.56, 0.24), vec3(1.0, 0.36, 0.2), (t - 0.45) / 0.25);
  if (t < 0.87) return mix(vec3(1.0, 0.36, 0.2), vec3(0.95, 0.13, 0.2), (t - 0.7) / 0.17);
  if (t < 1.0) return mix(vec3(0.95, 0.13, 0.2), vec3(0.6, 0.03, 0.32), (t - 0.87) / 0.13);
  return mix(vec3(0.6, 0.03, 0.32), vec3(0.36, 0.0, 0.05), min(1.0, (t - 1.0) / 0.124)); // (redshifts past 0.2: the quasars')
}
vec3 redshifted(vec3 own, float speed) {
  if (redshift <= 0.0) return own;
  return mix(own, speed < -127.5 ? vec3(0.3) : redshiftRamp(speed), redshift);
}
`;
