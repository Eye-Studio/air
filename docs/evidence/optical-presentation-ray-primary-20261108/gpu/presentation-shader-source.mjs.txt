import { withRayPrimaryGBuffer } from './ray-primary-gbuffer.mjs';

/** Present already integrated aperture radiance. No second DOF/temporal gather;
 * ray material channels are never interpreted as raster motion. */
export function createOpticalPresentationWGSL({ h, params } = {}) {
  if (params?.worldGeometry !== false || params?.primaryWater !== false
      || params?.cloudTransport !== false || params?.primarySkyDeferred !== false
      || typeof params?.lineLighting !== 'boolean') throw Error('Explicit dry optical presentation profile required');
  if (!h.rayPrimaryData) h = withRayPrimaryGBuffer(h);
  let source = h.manifest.buildRayPassWGSL(h.ray, 'outputResolved', params);
  const range = h.builder.functionRange;
  if (/opticalPresent|@group\s*\(\s*2\s*\)/.test(source)) throw Error('Optical presentation namespace collision');
  const focus = range(source, 'proStoreFocus').text;
  if (focus !== range(h.ray.createRayFocusMetadataWGSL(), 'proStoreFocus').text)
    throw Error('Canonical presentation focus boundary changed');
  source = source.replace(focus, `fn proStoreFocus(pixel: vec2i, hit: Hit, radius: f32) {
  let opticalPresentVector = textureLoad(opticalPresentMotion, pixel, 0);
  let valid = all(abs(opticalPresentVector) <= vec4f(65504.0)) && opticalPresentVector.z > 0.5 && opticalPresentVector.w <= 0.5;
  let velocity = select(vec2f(0.0), opticalPresentVector.xy, valid);
  let depth = select(1.0e6, hit.t, hit.t > 0.0);
  // Aperture integration already happened: zero prevents post DOF blur.
  textureStore(focusOut, pixel, vec4f(0.0, log2(min(depth, 1.0e12) + 1.0), velocity));
}`);
  source = source.replace(range(source, 'proHistoryEligibility').text,
    `fn proHistoryEligibility(pixel: vec2i, hit: Hit) -> f32 {
  // Optical history already owns accumulation; never accumulate it again.
  return 0.0;
}`);
  const entry = range(source, 'outputMain').text;
  const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
  if (entry.split(bounds).length !== 2) throw Error('Canonical presentation bounds changed');
  source = source.replace(entry, entry.replace(bounds, bounds + `
  if (uEyeOffsetX() != 0.0 || any(vec2u(uResolution()) != dims) ||
      any(textureDimensions(opticalPresentMotion) != dims) ||
      any(textureDimensions(sceneOut) != dims) || any(textureDimensions(focusOut) != dims)) { return; }`));
  return h.window.EngineWgslModuleSelector.selectStageModuleSource(`
@group(2) @binding(0) var opticalPresentMotion: texture_2d<f32>;
` + source, 'outputMain');
}
