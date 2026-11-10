(function () {
  const transportType = `
// Spectral Beer transmission remains local to a ray, never a scalar opacity.
struct AtmosphereTransport {
  scatter: vec3f,
  transmission: vec3f,
}
`;
  const identity = 'AtmosphereTransport(vec3f(0.0), vec3f(1.0))';
  const alphaTail = '  let alpha = 1.0 - clamp(dot(transView, vec3f(0.299, 0.587, 0.114)), 0.0, 1.0);\n  return vec4f(scatter, alpha);';

  function replaceOnce(source, before, after) {
    if (source.split(before).length !== 2) throw Error('Atmosphere RGB contract changed: ' + before);
    return source.replace(before, after);
  }

  function transform(source) {
    if (typeof source !== 'string') throw TypeError('Atmosphere WGSL source required');
    const range = window.EngineWgslModuleSelector.functionRange;
    const edits = []; let definesTransport = false;
    for (const match of source.matchAll(/\bfn\s+([A-Za-z_]\w*)\s*\(/g)) {
      const name = match[1], part = range(source, name); let body = part.text;
      if (/^integrateAtmosphere(?:Segment(?:At)?|ToResolvedSurface)?$/.test(name)
          && !body.slice(0, body.indexOf('{')).includes('-> AtmosphereTransport')) {
        body = replaceOnce(body, '-> vec4f', '-> AtmosphereTransport');
        body = body.replaceAll('return vec4f(0.0);', 'return ' + identity + ';');
        if (/^integrateAtmosphereSegment(?:At)?$/.test(name)) {
          body = replaceOnce(body, alphaTail, '  return AtmosphereTransport(scatter, transView);');
          definesTransport = true;
        }
      }
      if (name === 'atmosphereVolumeToSurface' && body.includes('-> vec4f'))
        body = replaceOnce(body, '-> vec4f', '-> AtmosphereTransport');
      // All consumers are in the same compiled module as the quadrature. There
      // is no extra integration, RGB texture, or change to final HDR targets.
      body = body.replaceAll('stars * (1.0 - atmosphere.a) + atmosphere.rgb',
        'stars * atmosphere.transmission + atmosphere.scatter')
        .replaceAll('return atmosphere.rgb;', 'return atmosphere.scatter;')
        .replaceAll('integrateAtmosphereSegmentAt(origin, rd, -1.0, true).rgb',
          'integrateAtmosphereSegmentAt(origin, rd, -1.0, true).scatter')
        .replaceAll('var atmosphereLayer: vec4f;', 'var atmosphereLayer: AtmosphereTransport;')
        .replaceAll('color * (1.0 - atmosphereLayer.a) + atmosphereLayer.rgb',
          'color * atmosphereLayer.transmission + atmosphereLayer.scatter')
        .replaceAll('sceneCol * (1.0 - atm.a) + atm.rgb', 'sceneCol * atm.transmission + atm.scatter');
      if (body.includes('atmosphere: vec4f') && body.includes('atmosphere.transmission'))
        body = replaceOnce(body, 'atmosphere: vec4f', 'atmosphere: AtmosphereTransport');
      if (['applyCooperativeAtmosphereEffects', 'atmosphereCooperativeStoreResult'].includes(name)
          && body.includes('atmosphereLayer: vec4f'))
        body = replaceOnce(body, 'atmosphereLayer: vec4f', 'atmosphereLayer: AtmosphereTransport');
      if (body.includes('atmosphereSamples') && body.includes('atmosphereCooperativeStoreResult(index, color)')
          && body.includes('var color = vec4f(0.0);')) {
        body = replaceOnce(body, 'var color = vec4f(0.0);', 'var color = ' + identity + ';');
        body = replaceOnce(body, '      let alpha = 1.0 - clamp(dot(transView, vec3f(0.299, 0.587, 0.114)), 0.0, 1.0);\n      color = vec4f(scatter, alpha);',
          '      color = AtmosphereTransport(scatter, transView);');
        definesTransport = true;
      }
      if (body !== part.text) edits.push({...part, text: body});
    }
    let result = source;
    for (const edit of edits.sort((a, b) => b.start - a.start))
      result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
    return definesTransport && !result.includes('struct AtmosphereTransport {') ? transportType + result : result;
  }

  function createProvider(ray) {
    if (!ray || typeof ray.createRayAtmosphereWGSL !== 'function') throw TypeError('Atmosphere source provider required');
    if (ray.atmosphereTransmissionRevision) throw Error('Atmosphere RGB policy already applied');
    const provider = {...ray, atmosphereTransmissionRevision: 'rgb-v1'};
    for (const name of ['createRayAtmosphereWGSL', 'createRaySkyWGSL', 'createRayProEffectsAtmosWGSL',
      'createRayShadingWGSL', 'createRayRenderWGSL', 'createAtmosphereResolvedSkyWGSL',
      'createAtmosphereCooperativeCompositePassWGSL']) {
      if (typeof ray[name] === 'function') provider[name] = (...args) => transform(ray[name](...args));
    }
    return provider;
  }

  window.EngineAtmosphereTransport = Object.freeze({transform, createProvider});
})();
