/** Extinction survives a disabled solar source; shared by all source hosts. */
export function useSunlessAtmosphere(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function') {
    throw TypeError('Atmosphere source and function selector required');
  }
  const edits = [];
  for (const name of ['integrateAtmosphereSegment', 'integrateAtmosphereSegmentAt']) {
    if (!new RegExp(`\\bfn ${name}\\(`).test(source)) continue;
    const part = functionRange(source, name);
    const parameters = name.endsWith('At') ? 'origin: vec3f, ' : '';
    const signature = `fn ${name}(${parameters}rd: vec3f, maxDist: f32, traceBody: bool) -> `;
    if (![signature + 'vec4f {', signature + 'AtmosphereTransport {'].some(prefix => part.text.startsWith(prefix))) {
      throw Error('Unsupported atmosphere result contract');
    }
    const call = '    let odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);';
    if (part.text.split(call).length !== 2 || (part.text.match(/\bopticalDepthToSun\s*\(/g) ?? []).length !== 1) {
      throw Error('Atmosphere solar query contract changed');
    }
    edits.push({ ...part, text: part.text.replace(call, `    var odSun = -1.0;
    // A zero source cannot scatter; the ordered view-extinction loop still runs.
    if (solarIrradiance(u.sunDirIntensity.w) > 0.0) {
      odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
    }`) });
  }
  if (!edits.length) throw Error('Canonical scalar atmosphere integral required');
  let result = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}

export function registerSunlessAtmosphere(scope) {
  if (!scope || typeof scope !== 'object') throw TypeError('Atmosphere policy host required');
  if (scope.EngineSunlessAtmosphere) throw Error('Sunless atmosphere policy already registered');
  scope.EngineSunlessAtmosphere = Object.freeze({
    createProvider(ray) {
      if (typeof ray?.createRayAtmosphereWGSL !== 'function') throw TypeError('Atmosphere source provider required');
      if (ray.atmosphereSourceDemandRevision) throw Error('Sunless atmosphere policy already applied');
      const range = scope.EngineWgslModuleSelector?.functionRange;
      if (typeof range !== 'function') throw Error('Atmosphere function selector missing');
      return { ...ray, atmosphereSourceDemandRevision: 'zero-source-v1',
        createRayAtmosphereWGSL: (...args) => useSunlessAtmosphere(ray.createRayAtmosphereWGSL(...args), range) };
    },
  });
}
