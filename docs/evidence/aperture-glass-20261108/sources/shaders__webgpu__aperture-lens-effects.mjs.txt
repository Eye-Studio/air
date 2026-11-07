const once = (source, from, to) => {
  if (source.split(from).length !== 2) throw Error('Lens-state effect source anchor changed');
  return source.replace(from, to);
};

/** Optional raw effects only. The host owns matching optical primary generation,
 * immutable camera uniforms and exclusion of late raster; lens bounds prove none
 * of those ownership properties. No ordinary registration or history policy. */
export function createLensStateEffect({ h, source, entryPoint, group = 2, params } = {}) {
  if (!['indirectMain', 'specularMain'].includes(entryPoint) || group !== 2)
    throw Error('Only raw indirectMain/specularMain group2 effects are supported');
  if (params?.primaryWater !== false || params?.primarySkyDeferred !== false)
    throw Error('Lens-state effects require explicit dry, non-deferred parameters');
  if (typeof source !== 'string' || /apertureState|@group\s*\(\s*2\s*\)/.test(source))
    throw Error('Lens-state effect namespace/group collision');
  const id = entryPoint === 'indirectMain' ? 'indirect' : 'specular';
  if (source !== h.manifest.buildRayPassWGSL(h.ray, id, params))
    throw Error('Canonical raw effect source drift');
  const range = h.window.EngineDirectTransportBuilder.functionRange;
  const selector = h.window.EngineWgslModuleSelector;
  const reachable = selector.selectStageModuleSource(source, entryPoint);
  const common = h.ray.createRayProGBufferCommonWGSL();
  const cameraRay = range(common, 'proCameraRay').text;
  if (range(source, 'proCameraRay').text !== cameraRay) throw Error('Canonical camera ray changed');
  const origin = range(common, 'proCameraPos').text.replace('fn proCameraPos(', 'fn apertureStateOrigin(');
  const legs = new Set(['integrateAtmosphereSegment', 'sunVisibilityFromCamera', 'sunVisibilityFromScene',
    'getSkyColorInternal', 'getPrimarySkyColorFromProMiss']);
  const anchors = new Set(['uCamPos', 'proCameraRay', 'intersectGravityBodyShellRange', 'heightAboveGravityBody',
    'orbitalLocalPoint', 'globalReliefRadialAltitude', 'globalReliefDirection', entryPoint]);
  for (const match of selector.maskStageComments(reachable).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    const fn = range(source, match[1]).text;
    if (!fn.includes('uCamPos()')) continue;
    if (match[1] === 'intersectGlobalReliefDistance') {
      // Reconstructs the planet-centred origin from the nominal camera's
      // separately stored altitude, then adds the physical ray offset.
      const anchor = 'normalize(uCamPos() - uBodyCenter()) * (R + uCameraHeight()) + ro - uCamPos()';
      if (fn.split(anchor).length !== 2 || fn.replace(anchor, '').includes('uCamPos()'))
        throw Error('Unaudited relief origin reconstruction');
      continue;
    }
    if (match[1] === 'labSurfaceDifferentials') {
      if (typeof h.ray.createRayBoxMaterialsWGSL !== 'function'
          || fn !== range(h.ray.createRayBoxMaterialsWGSL(), 'labSurfaceDifferentials').text)
        throw Error('Canonical labSurfaceDifferentials changed');
      source = once(source, fn, once(fn, 'let cameraRay = pos - uCamPos();',
        'let cameraRay = pos - apertureStateCameraPos();'));
    }
    else if (legs.has(match[1])) source = once(source, fn, fn.replaceAll('uCamPos()', 'apertureStateCameraPos()'));
    else if (!anchors.has(match[1])) throw Error(`Unaudited camera-origin consumer: ${match[1]}`);
  }
  const entry = range(source, entryPoint).text;
  const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
  let updated = once(entry, bounds, bounds + `
  if (!aperturePixelSequenceValid(apertureStateSequence) || gid.z != 0u ||
      gid.x >= u32(uResolution().x) || gid.y >= u32(uResolution().y)) { return; }
  let maskSize = textureDimensions(apertureStateDemand);
  let expectedMask = (vec2u(uResolution()) + vec2u(7u)) / 8u;
  if (any(maskSize != expectedMask)) { return; }
  if ((textureLoad(apertureStateDemand, vec2i(gid.xy / 8u), 0).r & 1u) == 0u) { return; }
  if (any(vec2u(pixel) >= textureDimensions(gbufHit3))) { return; }
  let storedLens = textureLoad(gbufHit3, pixel).zw;
  if (!all(storedLens >= vec2f(-1.0)) || !all(storedLens <= vec2f(1.0)) ||
      dot(storedLens, storedLens) > 1.0) { return; }
  apertureStateLens = storedLens;`);
  updated = once(updated, 'let camPos = uCamPos();', 'let camPos = apertureStateCameraPos();');
  updated = once(updated, 'proCameraRay(baseUv, vec2f(0.0), 0.0)',
    'proCameraRay(baseUv, apertureStateLens, apertureStateOpticalOn())');
  const helpers = `
@group(2) @binding(0) var<uniform> apertureStateSequence: vec4u;
@group(2) @binding(1) var apertureStateDemand: texture_2d<u32>;
var<private> apertureStateLens: vec2f;
fn apertureStateOpticalOn() -> f32 {
  return select(0.0, 1.0, any(apertureStateLens != vec2f(0.0)));
}
${origin}
fn apertureStateCameraPos() -> vec3f {
  return apertureStateOrigin(vec2f(0.0), apertureStateLens, apertureStateOpticalOn());
}
`;
  return selector.selectStageModuleSource(h.ray.createRayAperturePixelSamplingWGSL()
    + helpers + source.replace(entry, updated), entryPoint);
}
