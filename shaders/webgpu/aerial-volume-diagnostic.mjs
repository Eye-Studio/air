import { buildAerialVolumeDemand } from './aerial-volume-demand.mjs';

export const AERIAL_LOOKUP_REASONS = Object.freeze([
  'reused', 'domain', 'metricBracket', 'invalidNode', 'storedDepth',
  'nodeTransport', 'maskMismatch', 'mixedTransport', 'outsidePrimaryScope',
]);
function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Lookup diagnostic source changed: ${before}`);
  return source.replace(before, after);
}

function instrumentLookup(window, resolve) {
  const selector = window.EngineWgslModuleSelector;
  let code = once(resolve, 'struct AerialVolumeLookup { value: AtmosphereTransport, valid: bool, }',
    'struct AerialVolumeLookup { value: AtmosphereTransport, valid: bool, reason: u32, }');
  const original = selector.functionRange(code, 'aerialVolumeLookup');
  let lookup = original.text;
  lookup = once(lookup, `  if (!(distance >= 0.0 && distance <= AERIAL_VOLUME_FAR) || uGravityBodyRadius() <= 1.0) {
    return AerialVolumeLookup(identity, false);
  }`, `  if (!(distance >= 0.0 && distance <= AERIAL_VOLUME_FAR) || uGravityBodyRadius() <= 1.0) {
    return AerialVolumeLookup(identity, false, 1u);
  }`);
  lookup = once(lookup, 'if (!(distance >= nearDepth && distance <= farDepth)) { return AerialVolumeLookup(identity, false); }',
    'if (!(distance >= nearDepth && distance <= farDepth)) { return AerialVolumeLookup(identity, false, 2u); }');
  lookup = once(lookup, `    if (!(record.a >= 1.0 && record.a <= 4097.0) || transfer.w != aerialVolumeDepth(nodeCoord.z)
        || !aerialVolumeFinite(record.rgb, transfer.rgb)) {
      return AerialVolumeLookup(identity, false);
    }`, `    if (!(record.a >= 1.0 && record.a <= 4097.0)) { return AerialVolumeLookup(identity, false, 3u); }
    if (transfer.w != aerialVolumeDepth(nodeCoord.z)) { return AerialVolumeLookup(identity, false, 4u); }
    if (!aerialVolumeFinite(record.rgb, transfer.rgb)) { return AerialVolumeLookup(identity, false, 5u); }`);
  lookup = once(lookup, 'if (signature != 0.0 && record.a != signature) { return AerialVolumeLookup(identity, false); }',
    'if (signature != 0.0 && record.a != signature) { return AerialVolumeLookup(identity, false, 6u); }');
  lookup = once(lookup, '  return AerialVolumeLookup(AtmosphereTransport(scatter, transmission), aerialVolumeFinite(scatter, transmission));',
    `  let valid = aerialVolumeFinite(scatter, transmission);
  return AerialVolumeLookup(AtmosphereTransport(scatter, transmission), valid, select(7u, 0u, valid));`);
  code = code.slice(0, original.start) + lookup + code.slice(original.end);
  return { code, lookup, originalLookup: original.text };
}

/** Same real resolve, including fallback and color output; side output is diagnostic only. */
export function instrumentAerialVolumeResolve(window, resolve) {
  const result = instrumentLookup(window, resolve), selector = window.EngineWgslModuleSelector;
  let code = once(result.code, '@group(1) @binding(10) var aerialField: texture_storage_3d<rgba32float, read>;',
    '@group(1) @binding(10) var aerialField: texture_storage_3d<rgba32float, read>;\n'
      + '@group(1) @binding(11) var aerialReasons: texture_storage_2d<rgba16float, write>;');
  const entry = selector.functionRange(code, 'atmosphereMain');
  let observed = once(entry.text, '  var atmosphereLayer = AtmosphereTransport(vec3f(0.0), vec3f(1.0));',
    '  var lookupReason = 8u;\n  var atmosphereLayer = AtmosphereTransport(vec3f(0.0), vec3f(1.0));');
  observed = once(observed, '    let lookup = aerialVolumeLookup(gid.xy, hit.t);',
    '    let lookup = aerialVolumeLookup(gid.xy, hit.t);\n    lookupReason = lookup.reason;');
  observed = once(observed, '  textureStore(fxColor, pixel, vec4f(color, 1.0));',
    '  textureStore(fxColor, pixel, vec4f(color, 1.0));\n  textureStore(aerialReasons, pixel, vec4f(f32(lookupReason), 0.0, 0.0, 1.0));');
  code = code.slice(0, entry.start) + observed + code.slice(entry.end);
  return Object.freeze({ ...result, code, reasons: AERIAL_LOOKUP_REASONS });
}

/** Optional offline oracle only; unlike in-place capture this requires a proved dry fixture. */
export function buildAerialLookupDiagnostic(window, source, config, { dryFixture } = {}) {
  if (dryFixture !== true) throw Error('Captured disabled water header required');
  const graph = buildAerialVolumeDemand(window, source, config), selector = window.EngineWgslModuleSelector;
  const water = selector.functionRange(graph.resolve, 'waterEnabled').text;
  if (!water.includes('return waterSurface[0] == 1.0 && waterSurface[1] > 0.5;'))
    throw Error('Disabled water header predicate changed');
  const result = instrumentLookup(window, graph.resolve);
  let code = result.code;
  const entry = selector.functionRange(code, 'atmosphereMain');
  const replacement = `fn aerialLookupDiagnosticMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (any(vec2u(pixel) >= dims)) { return; }
  let distance = textureLoad(gbufHit0, pixel).w;
  let ring = unpackHitFlags(textureLoad(gbufHit2, pixel).b).z;
  var reason = 8u;
  if (distance > 0.0 && ring < 0.5 && u.atmosphereParams.z > 0.5) {
    reason = aerialVolumeLookup(gid.xy, distance).reason;
  }
  textureStore(fxColor, pixel, vec4f(f32(reason), 0.0, 0.0, 1.0));
}`;
  code = code.slice(0, entry.start) + replacement + code.slice(entry.end);
  return Object.freeze({ code: selector.selectStageModuleSource(code, 'aerialLookupDiagnosticMain'),
    lookup: result.lookup, originalLookup: result.originalLookup, reasons: AERIAL_LOOKUP_REASONS, config: graph.volumeConfig });
}
