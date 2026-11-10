// Source-only consumer: the caller owns root declarations, readiness and dispatch.
export function buildResolvedSkySource(baseSource, selector) {
  if (typeof baseSource !== 'string' || typeof selector?.functionRange !== 'function') {
    throw TypeError('Resolved sky requires source and functionRange selector');
  }
  const names = ['bodyQueryOpticalDepthToSun', 'bodyQueryIntegrateAtmosphereSegment', 'bodyQuerySkyColor'];
  if (names.some(name => new RegExp(`\\b${name}\\b`).test(baseSource))) {
    throw Error('Resolved sky namespace collision');
  }
  const once = (source, before, after) => {
    const index = source.indexOf(before);
    if (index < 0 || source.indexOf(before, index + 1) >= 0) {
      throw Error(`Resolved sky source contract changed: ${before}`);
    }
    return source.slice(0, index) + after + source.slice(index + before.length);
  };
  const clone = (original, edits) => {
    let source = selector.functionRange(baseSource, original).text;
    if (/\b(?:recordIndex|skyFirstRoots|skyVolumeRoots)\b/.test(source)) {
      throw Error(`Resolved sky namespace collision: ${original}`);
    }
    for (const [before, after] of edits) source = once(source, before, after);
    if (/\b(?:intersectGravityBody|opticalDepthToSun|integrateAtmosphereSegment)\s*\(/.test(source)) {
      throw Error(`Resolved sky source contract changed: unresolved call in ${original}`);
    }
    return source;
  };
  const optical = clone('opticalDepthToSun', [
    ['fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32) -> f32 {',
      'fn bodyQueryOpticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32, blocked: f32) -> f32 {'],
    ['  let up = normalize(pos - uBodyCenter());\n', ''],
    ['  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);\n', ''],
  ]);
  if (/\bup\b/.test(optical)) throw Error('Resolved sky source contract changed: optical up usage');
  const integral = selector.functionRange(baseSource, 'integrateAtmosphereSegment').text;
  const resultType = integral.includes('-> AtmosphereTransport {') ? 'AtmosphereTransport' : 'vec4f';
  const integration = clone('integrateAtmosphereSegment', [
    [`fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool) -> ${resultType} {`,
      `fn bodyQueryIntegrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool, recordIndex: u32) -> ${resultType} {`],
    ['intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)', 'skyFirstRoots[recordIndex * 2u]'],
    ['opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)',
      'bodyQueryOpticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight, skyVolumeRoots[recordIndex * 12u + u32(i)])'],
  ]);
  const sky = clone('getSkyColorInternal', [
    ['fn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {',
      'fn bodyQuerySkyColor(rd: vec3f, allowClouds: f32, recordIndex: u32) -> vec3f {'],
    ['intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd)', 'skyFirstRoots[recordIndex * 2u]'],
    ['opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)',
      'bodyQueryOpticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun, skyFirstRoots[recordIndex * 2u + 1u])'],
    ['integrateAtmosphereSegment(rd, bodyBlockRay, false)',
      'bodyQueryIntegrateAtmosphereSegment(rd, bodyBlockRay, false, recordIndex)'],
  ]);
  return `${baseSource}\n${optical}\n${integration}\n${sky}\n`;
}
