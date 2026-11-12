/** Keep canonical geometry separate from density quadrature. No runtime wiring. */
export function splitSolarOpticalDepth(source) {
  if (typeof source !== 'string') throw TypeError('WGSL source required');
  const signature = 'fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32 {';
  const boundary = '  let range = intersectGravityBodyShellRange(pos, sunDir, atmosphereRadius);';
  const start = source.indexOf(signature);
  if (start < 0 || source.indexOf(signature, start + 1) >= 0 ||
      source.includes('fn opticalDepthToSunWithBodyHit(')) {
    throw Error('Fresh canonical optical depth function required');
  }
  let depth = 0, end = -1;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) { end = i + 1; break; }
  }
  if (end < 0) throw Error('Unclosed optical depth function');
  const original = source.slice(start, end);
  const prefix = signature + '\n' +
    '  let up = normalize(pos - uBodyCenter());\n' +
    '  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);\n' +
    '  if (blocked > 0.0) {\n    return -1.0;\n  }\n';
  if (!original.startsWith(prefix + boundary)) {
    throw Error('Canonical geometry/optical depth boundary changed');
  }
  const helper = 'fn opticalDepthToSunWithBodyHit(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32, blocked: f32) -> f32 {\n' +
    '  if (blocked > 0.0) {\n    return -1.0;\n  }\n' + original.slice(prefix.length);
  const wrapper = signature + '\n' +
    '  let up = normalize(pos - uBodyCenter());\n' +
    '  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);\n' +
    '  return opticalDepthToSunWithBodyHit(pos, sunDir, atmosphereRadius, scaleHeight, blocked);\n}';
  return source.slice(0, start) + helper + '\n\n' + wrapper + source.slice(end);
}
