// Historical source reconstruction only, never a runtime rendering policy.
const radiometry = `
const STAR_REFERENCE_SOLID_ANGLE: f32 = 0.3 * 3.141592653589793
  * (0.72 * 0.105 * 0.105 + 1.95 * 0.205 * 0.205) / (54.0 * 108.0);
const STAR_ZERO_POINT_IRRADIANCE: f32 = (36.0 * SOLAR_IRRADIANCE_PER_UNIT) * (2.518021002e-8 / 1361.0);
const STAR_RADIANCE_SCALE: f32 = STAR_ZERO_POINT_IRRADIANCE / STAR_REFERENCE_SOLID_ANGLE;
`;

export function restoreIllustrativeStellarSource(source) {
  return source.replaceAll(radiometry, '')
    .replaceAll('return stars * STAR_RADIANCE_SCALE;', 'return stars;')
    .replaceAll('(1.0 - smoothstep(0.0, 0.105, length(d)))', 'smoothstep(0.105, 0.0, length(d))')
    .replaceAll('(1.0 - smoothstep(0.0, 0.205, length(d)))', 'smoothstep(0.205, 0.0, length(d))')
    .replaceAll('  let stars = getStarField(rotateY(rd, uSkyRotation())) * skyVisible;',
      '  let cameraSunFade = 1.0 - sunVisible * 0.55;\n'
      + '  let stars = getStarField(rotateY(rd, uSkyRotation())) * skyVisible * cameraSunFade;');
}
