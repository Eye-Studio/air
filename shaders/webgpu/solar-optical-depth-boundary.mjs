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

/** Inputs must come from this frame's exact canonical rays, not a sky LUT. */
export function appendResolvedAtmosphereSegment(source) {
  if (typeof source !== 'string') throw TypeError('WGSL source required');
  const signature = 'fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool) -> vec4f {';
  const start = source.indexOf(signature);
  const end = source.indexOf('\nfn integrateAtmosphere(', start);
  const bodyQuery = '    let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);';
  const sunQuery = '    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);';
  if (start < 0 || end < 0 || source.includes('fn integrateAtmosphereSegmentResolved(')) {
    throw Error('Fresh canonical atmosphere segment required');
  }
  const core = source.slice(start, end);
  for (const site of [bodyQuery, sunQuery]) {
    if (core.split(site).length !== 2) throw Error('Canonical atmosphere query boundary changed');
  }
  if (!core.includes('for (var i = 0; i < 12; i = i + 1)')) {
    throw Error('Canonical atmosphere sample count changed');
  }
  const resolved = core.replace(signature,
    'fn integrateAtmosphereSegmentResolved(rd: vec3f, maxDist: f32, traceBody: bool, resolvedBodyHit: f32, resolvedSunDepths: array<f32, 12>) -> vec4f {')
    .replace(bodyQuery, '    let bodyHit = resolvedBodyHit;')
    .replace(sunQuery, '    let odSun = resolvedSunDepths[u32(i)];');
  return source + '\n' + resolved;
}
