const ORIGINAL = 'fn uCharacterPrimaryVisible() -> f32 { return u.cameraUp.w; }';
const BACKGROUND = 'fn uCharacterPrimaryVisible() -> f32 { return 0.0; }';

/** Optional visibility-only character peel. Shade builders, full character
 * geometry, shadow queries and immutable uniform bytes remain unchanged. */
export function withCharacterBackgroundPrimary(h) {
  if (h?.characterVisibility?.fullBvh !== true || !h.opticalLensStateABI
    || h.characterBackgroundPrimary || typeof h.manifest?.buildRayPassWGSL !== 'function')
    throw Error('Fresh full-BVH stored-lens context required');
  const range = h.builder.functionRange;
  if (range(h.ray.createRayHeaderWGSL(32, false), 'uCharacterPrimaryVisible').text !== ORIGINAL)
    throw Error('Canonical character visibility header drift');
  const original = h.manifest;
  const manifest = Object.freeze({ ...original, buildRayPassWGSL(ray, pass, params) {
    if (pass !== 'apertureVisibility') return original.buildRayPassWGSL(ray, pass, params);
    if (params?.worldGeometry !== false || params?.primaryWater !== false || params?.cloudTransport !== false
      || params?.primarySkyDeferred !== false || typeof params?.lineLighting !== 'boolean')
      throw Error('Explicit dry Lab background primary parameters required');
    const source = original.buildRayPassWGSL(ray, pass, params);
    if (source.split(ORIGINAL).length !== 2 || range(source, 'uCharacterPrimaryVisible').text !== ORIGINAL)
      throw Error('Canonical selected character visibility getter drift');
    return source.replace(ORIGINAL, BACKGROUND);
  } });
  return { ...h, manifest, window: { ...h.window, EngineRayPassManifest: manifest },
    characterBackgroundPrimary: Object.freeze({ visibilityOnly: true, ordinaryAccepted: false, qualityAccepted: false }) };
}
